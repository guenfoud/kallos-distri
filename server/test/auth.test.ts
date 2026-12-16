import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { sha256 } from '../src/lib/password';
import { resetRateLimiters } from '../src/middleware/http';
import { API, api, closeServer, createUser } from './helpers';

afterAll(closeServer);
beforeEach(() => resetRateLimiters());

const login = (body: Record<string, unknown>) => api().post(`${API}/auth/login`).send(body);

describe('login', () => {
  it('accepts username or phone; returns tokens, user (no hash) and flags', async () => {
    const u = await createUser('employee', { phone: '0551 23 45 67' });
    const byName = await login({ login: u.username.toUpperCase(), password: u.password });
    expect(byName.status).toBe(200);
    expect(byName.body.accessToken).toEqual(expect.any(String));
    expect(byName.body.refreshToken).toEqual(expect.any(String));
    expect(byName.body.expiresIn).toBe(900);
    expect(byName.body.user.id).toBe(u.id);
    expect(byName.body.user.passwordHash).toBeUndefined();
    expect(byName.body.mustChangePassword).toBe(false);
    expect(byName.body.legal.accepted).toBe(true);
    expect((await login({ phone: '+213 551 23 45 67', password: u.password })).status).toBe(200);
    expect((await login({ login: '0551234567', password: u.password })).status).toBe(200);
  });

  it('uses one generic error for wrong password, unknown user and inactive user', async () => {
    const u = await createUser('employee');
    const inactive = await createUser('employee', { isActive: false });
    const wrong = await login({ login: u.username, password: 'wrong-password1' });
    const unknown = await login({ login: 'nobody-here', password: 'wrong-password1' });
    const disabled = await login({ login: inactive.username, password: inactive.password });
    for (const r of [wrong, unknown, disabled]) {
      expect(r.status).toBe(401);
      expect(r.body).toEqual({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid login or password' } });
    }
  });

  it('rate-limits login per IP + login (~10/min → 429)', async () => {
    const u = await createUser('employee');
    for (let i = 0; i < 10; i++) {
      expect((await login({ login: u.username, password: 'bad-password-1' })).status).toBe(401);
    }
    const blocked = await login({ login: u.username, password: u.password });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.headers['retry-after']).toBeDefined();
    // Another login from the same IP is not blocked by this key.
    const v = await createUser('employee');
    expect((await login({ login: v.username, password: v.password })).status).toBe(200);
  });
});

describe('access tokens', () => {
  it('rejects missing, malformed and revoked tokens', async () => {
    expect((await api().get(`${API}/markets`)).body.error.code).toBe('UNAUTHENTICATED');
    const bad = await api().get(`${API}/markets`).set('Authorization', 'Bearer not.a.jwt');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_TOKEN');
    const u = await createUser('employee');
    await prisma.user.update({ where: { id: u.id }, data: { tokenVersion: { increment: 1 } } });
    const revoked = await api().get(`${API}/markets`).set(u.auth);
    expect(revoked.status).toBe(401);
    expect(revoked.body.error.code).toBe('TOKEN_REVOKED');
  });
});

describe('mustChangePassword gate', () => {
  it('blocks everything except /auth/* until the password is changed', async () => {
    const u = await createUser('employee', { mustChangePassword: true });
    const session = await login({ login: u.username, password: u.password });
    expect(session.body.mustChangePassword).toBe(true);
    const auth = { Authorization: `Bearer ${session.body.accessToken}` };

    const blocked = await api().get(`${API}/markets`).set(auth);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('MUST_CHANGE_PASSWORD');
    expect((await api().post(`${API}/legal/accept`).set(auth).send({ document: 'terms', version: 'x' })).status).toBe(403);
    expect((await api().get(`${API}/auth/me`).set(auth)).status).toBe(200);

    const weak = await api().post(`${API}/auth/change-password`).set(auth).send({ currentPassword: u.password, newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('WEAK_PASSWORD');
    const wrongCurrent = await api().post(`${API}/auth/change-password`).set(auth).send({ currentPassword: 'nope', newPassword: 'NewPassw0rd!' });
    expect(wrongCurrent.status).toBe(400);
    const changed = await api().post(`${API}/auth/change-password`).set(auth).send({ currentPassword: u.password, newPassword: 'NewPassw0rd!' });
    expect(changed.status).toBe(200);
    expect(changed.body.mustChangePassword).toBe(false);

    // Old access + refresh tokens are revoked by the password change.
    expect((await api().get(`${API}/markets`).set(auth)).status).toBe(401);
    expect((await api().post(`${API}/auth/refresh`).send({ refreshToken: session.body.refreshToken })).status).toBe(401);
    const fresh = { Authorization: `Bearer ${changed.body.accessToken}` };
    expect((await api().get(`${API}/markets`).set(fresh)).status).toBe(200);
    expect((await login({ login: u.username, password: 'NewPassw0rd!' })).status).toBe(200);
  });
});

describe('legal acceptance gate', () => {
  it('requires the current Terms and Privacy versions before app use', async () => {
    const u = await createUser('employee', { acceptLegal: false });
    const blocked = await api().get(`${API}/markets`).set(u.auth);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('LEGAL_ACCEPTANCE_REQUIRED');
    const terms = await api().get(`${API}/legal/terms?lang=ar`);
    expect(terms.status).toBe(200);
    expect(terms.body.language).toBe('ar');
    const privacy = await api().get(`${API}/legal/privacy`);
    const old = await api().post(`${API}/legal/accept`).set(u.auth).send({ document: 'terms', version: '1999-01-01' });
    expect(old.status).toBe(409);
    expect((await api().post(`${API}/legal/accept`).set(u.auth).send({ document: 'terms', version: terms.body.version })).status).toBe(200);
    expect((await api().get(`${API}/markets`).set(u.auth)).status).toBe(403);
    const done = await api().post(`${API}/legal/accept`).set(u.auth).send({ document: 'privacy', version: privacy.body.version });
    expect(done.body.accepted).toBe(true);
    expect((await api().get(`${API}/markets`).set(u.auth)).status).toBe(200);
  });
});

describe('refresh tokens', () => {
  it('rotate on every use; a stolen (re-used) token revokes the whole family', async () => {
    const u = await createUser('employee');
    const s = await login({ login: u.username, password: u.password });
    const r1 = s.body.refreshToken as string;
    const step1 = await api().post(`${API}/auth/refresh`).send({ refreshToken: r1 });
    expect(step1.status).toBe(200);
    const r2 = step1.body.refreshToken as string;
    expect(r2).not.toBe(r1);
    // Immediate re-use (e.g. two tabs racing): refused without killing the session.
    const race = await api().post(`${API}/auth/refresh`).send({ refreshToken: r1 });
    expect(race.status).toBe(401);
    expect(race.body.error.code).toBe('REFRESH_RACE');
    const step2 = await api().post(`${API}/auth/refresh`).send({ refreshToken: r2 });
    expect(step2.status).toBe(200);
    const r3 = step2.body.refreshToken as string;
    // Re-use long after rotation = theft: the family is revoked.
    await prisma.refreshToken.update({ where: { tokenHash: sha256(r1) }, data: { revokedAt: new Date(Date.now() - 3_600_000) } });
    const theft = await api().post(`${API}/auth/refresh`).send({ refreshToken: r1 });
    expect(theft.status).toBe(401);
    expect(theft.body.error.code).toBe('INVALID_REFRESH_TOKEN');
    expect((await api().post(`${API}/auth/refresh`).send({ refreshToken: r3 })).status).toBe(401);
  });

  it('logout revokes the session and stops live location sharing', async () => {
    const u = await createUser('employee');
    const s = await login({ login: u.username, password: u.password });
    const auth = { Authorization: `Bearer ${s.body.accessToken}` };
    expect((await api().post(`${API}/locations/start`).set(auth).send({ lat: 36.7, lng: 3.1 })).status).toBe(200);
    expect(await prisma.employeeLocation.count({ where: { userId: u.id } })).toBe(1);
    const out = await api().post(`${API}/auth/logout`).set(auth).send({ refreshToken: s.body.refreshToken });
    expect(out.status).toBe(204);
    expect(await prisma.employeeLocation.count({ where: { userId: u.id } })).toBe(0);
    expect((await api().post(`${API}/auth/refresh`).send({ refreshToken: s.body.refreshToken })).status).toBe(401);
  });
});
