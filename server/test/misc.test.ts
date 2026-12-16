import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  API,
  api,
  createMarket,
  createOrder,
  createProduct,
  createUser,
  orderInStatus,
  uniq,
  type TestUser,
} from './helpers';

let ceo: TestUser;
let sup: TestUser;
let stocker: TestUser;
let emp: TestUser;
let emp2: TestUser;

beforeAll(async () => {
  [ceo, sup, stocker, emp, emp2] = await Promise.all([
    createUser('ceo'),
    createUser('superviser'),
    createUser('stocker'),
    createUser('employee'),
    createUser('employee'),
  ]);
});

/** Pretends the last location update happened `ms` ago (the server throttles updates). */
const age = (userId: string, ms: number) =>
  prisma.employeeLocation.update({ where: { userId }, data: { updatedAt: new Date(Date.now() - ms) } });

describe('live location sharing', () => {
  it('start → throttled updates → stop deletes the row (no history kept)', async () => {
    const start = await api().post(`${API}/locations/start`).set(emp.auth).send({ lat: 36.75, lng: 3.06, accuracy: 12 });
    expect(start.status).toBe(200);
    const sessionId = start.body.sessionId as string;
    expect(start.body.location).toMatchObject({ status: 'live', lat: 36.75, lng: 3.06, stale: false });

    const tooSoon = await api().post(`${API}/locations/update`).set(emp.auth).send({ sessionId, lat: 36.76, lng: 3.07 });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe('LOCATION_THROTTLED');
    expect(tooSoon.body.error.details.retryAfterSec).toBeGreaterThan(0);

    await age(emp.id, 60_000);
    const stranger = await api()
      .post(`${API}/locations/update`)
      .set(emp.auth)
      .send({ sessionId: crypto.randomUUID(), lat: 1, lng: 1 });
    expect(stranger.status).toBe(409);
    expect(stranger.body.error.code).toBe('LOCATION_SESSION_MISMATCH');

    const moved = await api().post(`${API}/locations/update`).set(emp.auth).send({ sessionId, lat: 36.76, lng: 3.07 });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ status: 'live', lat: 36.76, lng: 3.07 });

    await age(emp.id, 60_000);
    const lost = await api().post(`${API}/locations/update`).set(emp.auth).send({ sessionId, status: 'unavailable' });
    expect(lost.status).toBe(200);
    expect(lost.body.status).toBe('unavailable');
    expect(lost.body).not.toHaveProperty('lat');

    const managers = await api().get(`${API}/locations`).set(sup.auth);
    const row = managers.body.items.find((l: { userId: string }) => l.userId === emp.id);
    expect(row).toMatchObject({ status: 'unavailable', user: expect.objectContaining({ id: emp.id }) });
    expect(row).not.toHaveProperty('lat');

    expect((await api().get(`${API}/locations/mine`).set(emp.auth)).body.location.status).toBe('unavailable');
    expect((await api().post(`${API}/locations/stop`).set(emp.auth).send({ sessionId })).status).toBe(204);
    expect(await prisma.employeeLocation.count({ where: { userId: emp.id } })).toBe(0);
    expect((await api().get(`${API}/locations/mine`).set(emp.auth)).body.location).toBeNull();
  });

  it('only employees share; only the CEO and supervisers watch; old fixes are flagged stale', async () => {
    expect((await api().post(`${API}/locations/start`).set(ceo.auth).send({})).status).toBe(403);
    expect((await api().get(`${API}/locations`).set(emp.auth)).status).toBe(403);
    expect((await api().get(`${API}/locations`).set(stocker.auth)).status).toBe(403);

    expect((await api().post(`${API}/locations/start`).set(emp2.auth).send({ lat: 35.7, lng: -0.6 })).status).toBe(200);
    await age(emp2.id, 3 * 60_000);
    const list = await api().get(`${API}/locations`).set(ceo.auth);
    expect(list.body.items.find((l: { userId: string }) => l.userId === emp2.id)).toMatchObject({ status: 'live', stale: true });
    expect((await api().post(`${API}/locations/update`).set(emp2.auth).send({ sessionId: 'nope', lat: 1, lng: 1 })).status).toBe(400);
  });
});

describe('settings', () => {
  it('per-user preferences are validated and kept', async () => {
    const r = await api()
      .patch(`${API}/settings/me`)
      .set(emp.auth)
      .send({ language: 'ar', theme: 'dark', navOrder: ['orders', 'markets'], favorites: ['orders'] });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ language: 'ar', theme: 'dark', navOrder: ['orders', 'markets'], favorites: ['orders'] });
    expect((await api().patch(`${API}/settings/me`).set(emp.auth).send({ language: 'de' })).status).toBe(400);
    expect((await api().get(`${API}/settings/me`).set(emp.auth)).body.language).toBe('ar');
    expect((await api().get(`${API}/settings/me`).set(emp2.auth)).body).toEqual({
      language: 'fr',
      theme: 'system',
      navOrder: [],
      favorites: [],
    });
  });

  it('company settings: everyone reads, only the CEO writes, IANA zones only', async () => {
    const current = await api().get(`${API}/settings/company`).set(emp.auth);
    expect(current.status).toBe(200);
    expect(current.body.timezone).toBe('Africa/Algiers');
    expect((await api().patch(`${API}/settings/company`).set(sup.auth).send({ name: 'X' })).status).toBe(403);
    expect((await api().patch(`${API}/settings/company`).set(ceo.auth).send({ timezone: 'Mars/Olympus_Mons' })).status).toBe(400);
    const ok = await api().patch(`${API}/settings/company`).set(ceo.auth).send({ name: 'Kallos Distri', timezone: 'Africa/Algiers' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ name: 'Kallos Distri', timezone: 'Africa/Algiers' });
  });
});

describe('global search', () => {
  it('needs two characters and only returns what the role may see', async () => {
    expect((await api().get(`${API}/search?q=a`).set(emp.auth)).status).toBe(400);
    const term = uniq('zq');
    const market = await createMarket(emp.id, { name: `${term} market` });
    const archived = await createMarket(emp.id, { name: `${term} closed`, isActive: false });
    const product = await createProduct({ name: `${term} lotion`, stock: 50 });
    const mine = await createOrder(emp, market.id, [{ productId: product.id, qty: 1 }]);
    const theirs = await createOrder(emp2, market.id, [{ productId: product.id, qty: 1 }]);
    expect([mine.status, theirs.status]).toEqual([201, 201]);

    const asEmployee = (await api().get(`${API}/search`).query({ q: term }).set(emp.auth)).body;
    expect(asEmployee.markets.map((m: { id: string }) => m.id)).toEqual([market.id]);
    expect(asEmployee.products.map((p: { id: string }) => p.id)).toEqual([product.id]);
    expect(asEmployee.orders.map((o: { id: string }) => o.id)).toEqual([mine.body.order.id]);
    expect(asEmployee.users).toEqual([]);

    const asSuperviser = (await api().get(`${API}/search`).query({ q: term }).set(sup.auth)).body;
    expect(asSuperviser.markets.map((m: { id: string }) => m.id).sort()).toEqual([market.id, archived.id].sort());
    expect(asSuperviser.orders).toHaveLength(2);

    const byRole = (await api().get(`${API}/search`).query({ q: 'test' }).set(sup.auth)).body;
    expect(byRole.users.every((u: { role: string }) => u.role === 'employee')).toBe(true);
  });
});

describe('activity feed', () => {
  it('supervisers see non-financial activity only; employees and stockers see none', async () => {
    const market = await createMarket(emp.id, { responsibleEmployeeId: emp.id });
    const product = await createProduct({ price: 1_000, stock: 10 });
    const order = await orderInStatus(emp, stocker, market.id, [{ productId: product.id, qty: 1 }], 'approved');
    const pay = await api().post(`${API}/payments`).set(emp.auth).send({ invoiceId: order.invoice!.id, amountCentimes: 500, method: 'cash' });
    expect(pay.status).toBe(201);
    await api().patch(`${API}/markets/${market.id}`).set(emp.auth).send({ ownerName: 'Owner' });

    const ceoPayments = await api().get(`${API}/activity`).query({ entityType: 'payment', pageSize: 500 }).set(ceo.auth);
    expect(ceoPayments.body.items.some((e: { entityId: string }) => e.entityId === pay.body.payment.id)).toBe(true);

    const supPayments = await api().get(`${API}/activity`).query({ entityType: 'payment' }).set(sup.auth);
    expect(supPayments.body.items).toEqual([]);
    const supAll = await api().get(`${API}/activity`).query({ pageSize: 500 }).set(sup.auth);
    expect(supAll.body.items.length).toBeGreaterThan(0);
    expect(
      supAll.body.items.every((e: { entityType: string }) => ['user', 'market', 'market_note', 'visit'].includes(e.entityType)),
    ).toBe(true);
    expect(supAll.body.items.some((e: { entityId: string }) => e.entityId === market.id)).toBe(true);

    for (const u of [emp, stocker]) expect((await api().get(`${API}/activity`).set(u.auth)).status).toBe(403);
  });
});
