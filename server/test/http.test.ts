import express from 'express';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { HttpError } from '../src/lib/errors';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { API, api, closeLocal, createUser, listenLocal, type TestUser } from './helpers';

const ALLOWED = 'http://localhost:5173';
let ceo: TestUser;

beforeAll(async () => {
  ceo = await createUser('ceo');
});

describe('health', () => {
  it('reports the database without authentication', async () => {
    const r = await api().get('/api/health');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, db: 'up' });
  });
});

describe('error contract', () => {
  it('malformed JSON → 400 INVALID_JSON', async () => {
    const r = await api().post(`${API}/auth/login`).set('Content-Type', 'application/json').send('{"login": ');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: { code: 'INVALID_JSON', message: expect.any(String) } });
  });

  it('JSON bodies over the limit → 413 PAYLOAD_TOO_LARGE', async () => {
    const r = await api()
      .post(`${API}/markets`)
      .set(ceo.auth)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'x'.repeat(1_200_000) }));
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('unknown routes → 404 NOT_FOUND as JSON', async () => {
    for (const r of [await api().get(`${API}/does-not-exist`).set(ceo.auth), await api().get('/nothing-here')]) {
      expect(r.status).toBe(404);
      expect(r.headers['content-type']).toMatch(/^application\/json/);
      expect(r.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('validation errors carry field paths', async () => {
    const r = await api().post(`${API}/markets`).set(ceo.auth).send({ name: 'x', lat: 200, lng: 3 });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION');
    const paths = (r.body.error.details as { path: string }[]).map((d) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['name', 'lat']));
  });

  it('unique violations and unexpected errors expose no internals', async () => {
    const app = express();
    app.get('/p2002', () => {
      throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`username`)', {
        code: 'P2002',
        clientVersion: Prisma.prismaVersion.client,
        meta: { target: ['username'] },
      });
    });
    app.get('/boom', () => {
      throw new Error('secret detail at C:\\srv\\app\\node_modules\\x.js:1:1');
    });
    app.get('/teapot', () => {
      throw new HttpError(418, 'TEAPOT', 'Short and stout', { spout: true });
    });
    app.use(notFoundHandler);
    app.use(errorHandler);
    const s = await listenLocal(app);
    try {
      const conflict = await request(s).get('/p2002');
      expect(conflict.status).toBe(409);
      expect(conflict.body).toEqual({ error: { code: 'CONFLICT', message: expect.any(String) } });
      expect(conflict.text).not.toMatch(/username|Unique constraint|P2002/);

      const boom = await request(s).get('/boom');
      expect(boom.status).toBe(500);
      expect(boom.body).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error' } });
      expect(boom.text).not.toMatch(/secret|node_modules|stack/i);

      const teapot = await request(s).get('/teapot');
      expect(teapot.status).toBe(418);
      expect(teapot.body).toEqual({ error: { code: 'TEAPOT', message: 'Short and stout', details: { spout: true } } });
    } finally {
      await closeLocal(s);
    }
  });
});

describe('CORS', () => {
  it('allows listed origins only, never a wildcard', async () => {
    const ok = await api().get(`${API}/legal/terms`).set('Origin', ALLOWED);
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe(ALLOWED);

    const evil = await api().get(`${API}/legal/terms`).set('Origin', 'https://evil.example');
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('CORS_ORIGIN_DENIED');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers preflight requests for allowed origins only', async () => {
    const pre = await api()
      .options(`${API}/orders/x`)
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(pre.headers['access-control-allow-methods']).toContain('PATCH');
    expect(pre.headers['access-control-allow-headers']).toMatch(/Authorization/i);

    const bad = await api()
      .options(`${API}/orders`)
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(bad.status).toBe(403);
  });

  it('requests without an Origin header (the Android app) are not CORS requests', async () => {
    const r = await api().get(`${API}/legal/terms`);
    expect(r.status).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('security headers', () => {
  it('are set on every response; Express is not advertised', async () => {
    for (const r of [await api().get(`${API}/legal/terms`), await api().get(`${API}/orders`)]) {
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['x-frame-options']).toBe('DENY');
      expect(r.headers['content-security-policy']).toContain("default-src 'none'");
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(r.headers['x-powered-by']).toBeUndefined();
      expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

describe('HTTPS enforcement (deployed configuration)', () => {
  it('refuses plain HTTP, accepts HTTPS forwarded by the trusted proxy, keeps /api/health open', async () => {
    const saved = { requireHttps: config.requireHttps, trustProxy: config.trustProxy };
    config.requireHttps = true;
    config.trustProxy = '1';
    const s = await listenLocal(createApp());
    try {
      const plain = await request(s).get(`${API}/legal/terms`);
      expect(plain.status).toBe(400);
      expect(plain.body.error.code).toBe('HTTPS_REQUIRED');
      const proxied = await request(s).get(`${API}/legal/terms`).set('X-Forwarded-Proto', 'https');
      expect(proxied.status).toBe(200);
      expect((await request(s).get('/api/health')).status).toBe(200);
    } finally {
      Object.assign(config, saved);
      await closeLocal(s);
    }
  });
});
