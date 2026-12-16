import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  API,
  api,
  binaryParser,
  createProduct,
  createUser,
  JPEG_HEADER,
  PNG_1PX,
  uploadPng,
  WEBP_HEADER,
  type TestUser,
} from './helpers';

let employee: TestUser;
let other: TestUser;
let stocker: TestUser;

beforeAll(async () => {
  [employee, other, stocker] = await Promise.all([createUser('employee'), createUser('employee'), createUser('stocker')]);
});

const upload = (u: TestUser) => api().post(`${API}/uploads/image`).set(u.auth);

describe('image upload validation', () => {
  it('accepts JPEG, PNG and WebP by their bytes, whatever the client claims', async () => {
    const cases = [
      { buf: JPEG_HEADER, ext: 'jpg', type: 'image/jpeg' },
      { buf: PNG_1PX, ext: 'png', type: 'image/png' },
      { buf: WEBP_HEADER, ext: 'webp', type: 'image/webp' },
    ];
    for (const c of cases) {
      const r = await upload(employee).attach('file', c.buf, { filename: 'notes.txt', contentType: 'text/plain' });
      expect(r.status).toBe(201);
      expect(r.body.path).toMatch(new RegExp(`^/uploads/files/[0-9a-f-]{36}\\.${c.ext}$`));
      expect(r.body.contentType).toBe(c.type);
      expect(r.body.size).toBe(c.buf.length);
    }
  });

  it('refuses other content even when named and typed as an image', async () => {
    const bodies = [
      Buffer.from('<?php system($_GET["c"]); ?>'),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      Buffer.from('GIF89a\u0001\u0000\u0001\u0000'),
      Buffer.from('%PDF-1.7\n'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]), // truncated PNG signature
    ];
    for (const b of bodies) {
      const r = await upload(employee).attach('file', b, { filename: 'photo.png', contentType: 'image/png' });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    }
  });

  it('refuses empty, missing, misnamed and oversized files', async () => {
    const empty = await upload(employee).attach('file', Buffer.alloc(0), 'empty.png');
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('EMPTY_FILE');

    const missing = await upload(employee).field('note', 'no file here');
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('FILE_REQUIRED');

    const wrongField = await upload(employee).attach('photo', PNG_1PX, 'a.png');
    expect(wrongField.status).toBe(400);
    expect(wrongField.body.error.code).toBe('UNEXPECTED_FILE');

    const big = Buffer.concat([PNG_1PX, Buffer.alloc(5 * 1024 * 1024)]);
    const tooBig = await upload(employee).attach('file', big, 'big.png');
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('requires authentication', async () => {
    const r = await api().post(`${API}/uploads/image`).attach('file', PNG_1PX, 'a.png');
    expect(r.status).toBe(401);
  });
});

describe('serving uploads', () => {
  it('requires a valid token: Bearer header or access_token query', async () => {
    const path = await uploadPng(employee);
    expect((await api().get(path)).status).toBe(401);
    expect((await api().get(`${path}?access_token=not-a-jwt`)).status).toBe(401);

    const responses = [
      await api().get(path).set(other.auth).buffer(true).parse(binaryParser),
      await api().get(`${API}${path}`).set(other.auth).buffer(true).parse(binaryParser),
      await api().get(`${path}?access_token=${employee.token}`).buffer(true).parse(binaryParser),
    ];
    for (const r of responses) {
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toBe('image/png');
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(r.body as Buffer, PNG_1PX)).toBe(0);
    }
  });

  it('serves only well-formed stored names (no traversal, no guessing other types)', async () => {
    for (const name of [`${crypto.randomUUID()}.png`, '..%2F..%2Fpackage.json', 'x.png', `${crypto.randomUUID()}.svg`]) {
      const r = await api().get(`/uploads/files/${name}`).set(employee.auth);
      expect(r.status).toBe(404);
    }
  });

  it('stops working for deactivated accounts', async () => {
    const u = await createUser('employee');
    const path = await uploadPng(u);
    await prisma.user.update({ where: { id: u.id }, data: { isActive: false } });
    expect((await api().get(path).set(u.auth)).status).toBe(401);
  });
});

describe('product photos', () => {
  it('stocker (or CEO) only; refused before the body is stored', async () => {
    const p = await createProduct();
    const before = await prisma.uploadBlob.count();
    const denied = await api().post(`${API}/products/${p.id}/photo`).set(employee.auth).attach('file', PNG_1PX, 'p.png');
    expect(denied.status).toBe(403);
    expect(await prisma.uploadBlob.count()).toBe(before);

    const ok = await api().post(`${API}/products/${p.id}/photo`).set(stocker.auth).attach('file', PNG_1PX, 'p.png');
    expect(ok.status).toBe(200);
    expect(ok.body.imagePath).toMatch(/^\/uploads\/files\/[0-9a-f-]{36}\.png$/);

    const unknown = await api()
      .post(`${API}/products/${crypto.randomUUID()}/photo`)
      .set(stocker.auth)
      .attach('file', PNG_1PX, 'p.png');
    expect(unknown.status).toBe(404);
  });
});
