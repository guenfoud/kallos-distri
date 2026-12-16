import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { resetRateLimiters } from '../src/middleware/http';
import { API, api, closeServer, createUser, uniq, type TestUser } from './helpers';

let ceo: TestUser;
let superviser: TestUser;
let stocker: TestUser;
let employee: TestUser;

beforeAll(async () => {
  [ceo, superviser, stocker, employee] = await Promise.all([
    createUser('ceo'),
    createUser('superviser'),
    createUser('stocker'),
    createUser('employee'),
  ]);
});
afterAll(closeServer);

const newUser = (role: string, username = uniq('nu')) => ({ username, displayName: 'New Person', role });

describe('user creation policy', () => {
  it('superviser creates an employee → 201 with a one-time temporary password', async () => {
    const r = await api().post(`${API}/users`).set(superviser.auth).send(newUser('employee'));
    expect(r.status).toBe(201);
    expect(r.body.temporaryPassword).toMatch(/^[A-Za-z2-9]{12}$/);
    expect(r.body.user.mustChangePassword).toBe(true);
    expect(r.body.user.passwordHash).toBeUndefined();
    resetRateLimiters();
    const login = await api().post(`${API}/auth/login`).send({ login: r.body.user.username, password: r.body.temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.mustChangePassword).toBe(true);
    const again = await api().get(`${API}/users/${r.body.user.id}`).set(superviser.auth);
    expect(again.body.temporaryPassword).toBeUndefined();
  });

  it('superviser cannot create stockers, supervisers or CEOs', async () => {
    for (const role of ['stocker', 'superviser', 'ceo']) {
      const r = await api().post(`${API}/users`).set(superviser.auth).send(newUser(role));
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('FORBIDDEN_ROLE');
    }
  });

  it('stocker and employee cannot create users', async () => {
    for (const u of [stocker, employee]) {
      expect((await api().post(`${API}/users`).set(u.auth).send(newUser('employee'))).status).toBe(403);
    }
  });

  it('CEO creates any role', async () => {
    for (const role of ['ceo', 'superviser', 'stocker', 'employee']) {
      expect((await api().post(`${API}/users`).set(ceo.auth).send(newUser(role))).status).toBe(201);
    }
  });

  it('duplicate username → 409 USERNAME_TAKEN (no internals leaked)', async () => {
    const username = uniq('dup');
    expect((await api().post(`${API}/users`).set(ceo.auth).send(newUser('employee', username))).status).toBe(201);
    const dup = await api().post(`${API}/users`).set(superviser.auth).send(newUser('employee', username.toUpperCase()));
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({ error: { code: 'USERNAME_TAKEN', message: expect.any(String) } });
    expect(JSON.stringify(dup.body)).not.toMatch(/prisma|P2002|constraint/i);
  });

  it('duplicate phone → 409 PHONE_TAKEN', async () => {
    const a = await api().post(`${API}/users`).set(ceo.auth).send({ ...newUser('employee'), phone: '0770 11 22 33' });
    expect(a.status).toBe(201);
    const b = await api().post(`${API}/users`).set(ceo.auth).send({ ...newUser('employee'), phone: '+213770112233' });
    expect(b.status).toBe(409);
    expect(b.body.error.code).toBe('PHONE_TAKEN');
  });

  it('invalid role / username → 400 VALIDATION', async () => {
    const r = await api().post(`${API}/users`).set(ceo.auth).send(newUser('admin'));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION');
    const bad = await api().post(`${API}/users`).set(ceo.auth).send(newUser('employee', 'a b'));
    expect(bad.status).toBe(400);
  });
});

describe('user management', () => {
  it('superviser sees and edits employees only, cannot change roles', async () => {
    const list = await api().get(`${API}/users`).set(superviser.auth);
    expect(list.status).toBe(200);
    expect(list.body.items.every((x: { role: string }) => x.role === 'employee')).toBe(true);
    expect((await api().get(`${API}/users/${stocker.id}`).set(superviser.auth)).status).toBe(403);
    expect((await api().patch(`${API}/users/${stocker.id}`).set(superviser.auth).send({ displayName: 'X' })).status).toBe(403);
    const target = await createUser('employee');
    const rename = await api().patch(`${API}/users/${target.id}`).set(superviser.auth).send({ displayName: 'Renamed' });
    expect(rename.status).toBe(200);
    expect(rename.body.displayName).toBe('Renamed');
    const promote = await api().patch(`${API}/users/${target.id}`).set(superviser.auth).send({ role: 'stocker' });
    expect(promote.status).toBe(403);
    expect(promote.body.error.code).toBe('CANNOT_MANAGE_ROLES');
  });

  it('reset-password returns a new temporary password and revokes sessions', async () => {
    const target = await createUser('employee');
    const r = await api().post(`${API}/users/${target.id}/reset-password`).set(superviser.auth).send({});
    expect(r.status).toBe(200);
    expect(r.body.temporaryPassword).toEqual(expect.any(String));
    expect((await api().get(`${API}/markets`).set(target.auth)).status).toBe(401);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(row.mustChangePassword).toBe(true);
    expect((await api().post(`${API}/users/${ceo.id}/reset-password`).set(superviser.auth).send({})).status).toBe(403);
  });

  it('deactivation revokes access; CEO cannot deactivate the last CEO or themself', async () => {
    const target = await createUser('employee');
    const off = await api().patch(`${API}/users/${target.id}`).set(ceo.auth).send({ isActive: false });
    expect(off.status).toBe(200);
    expect((await api().get(`${API}/markets`).set(target.auth)).status).toBe(401);
    const self = await api().patch(`${API}/users/${ceo.id}`).set(ceo.auth).send({ isActive: false });
    expect(self.status).toBe(409);
  });

  it('PATCH /users/me/profile updates own profile', async () => {
    const r = await api().patch(`${API}/users/me/profile`).set(employee.auth).send({ displayName: 'Me Myself' });
    expect(r.status).toBe(200);
    expect(r.body.displayName).toBe('Me Myself');
    const badPhoto = await api().patch(`${API}/users/me/profile`).set(employee.auth).send({ profileImagePath: '/etc/passwd' });
    expect(badPhoto.status).toBe(400);
  });
});
