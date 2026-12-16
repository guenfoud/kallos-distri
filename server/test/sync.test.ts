import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  API,
  api,
  closeServer,
  createMarket,
  createOrder,
  createProduct,
  createUser,
  orderInStatus,
  uniq,
  type TestUser,
} from './helpers';

let employee: TestUser;
let other: TestUser;
let stocker: TestUser;
let productId: string;

beforeAll(async () => {
  [employee, other, stocker] = await Promise.all([createUser('employee'), createUser('employee'), createUser('stocker')]);
  productId = (await createProduct({ price: 4_000, stock: 1_000 })).id;
});
afterAll(closeServer);

const op = (type: string, payload: unknown, clientOpId: string = crypto.randomUUID()) => ({
  clientOpId,
  type,
  payload,
  clientTs: new Date().toISOString(),
});
const push = (u: TestUser, ops: unknown[]) => api().post(`${API}/sync/push`).set(u.auth).send({ ops });

describe('sync push', () => {
  it('applies a dependent batch in order and is idempotent on replay', async () => {
    const marketUuid = crypto.randomUUID();
    const visitUuid = crypto.randomUUID();
    const orderUuid = crypto.randomUUID();
    const marketOp = op('market.create', { name: uniq('offline-market'), clientUuid: marketUuid, phone: '0662' + String(Date.now()).slice(-6) });
    const first = await push(employee, [marketOp]);
    expect(first.status).toBe(200);
    expect(first.body.results[0].status).toBe('applied');
    const marketId = first.body.results[0].serverId;

    const ops = [
      op('visit.checkin', { marketId, clientUuid: visitUuid }),
      op('order.create', { marketId, paymentMethod: 'credit', items: [{ productId, qty: 2 }], clientUuid: orderUuid }),
      op('market_note.create', { marketId, content: 'Owner wants new catalogue', clientUuid: crypto.randomUUID() }),
    ];
    const res = await push(employee, ops);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(['applied', 'applied', 'applied']);
    expect(res.body.results[1].serverId).toBe(orderUuid);

    const replay = await push(employee, [marketOp, ...ops]);
    expect(replay.body.results.map((r: { status: string }) => r.status)).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate']);
    expect(replay.body.results[0].serverId).toBe(marketId);
    expect(await prisma.market.count({ where: { clientUuid: marketUuid } })).toBe(1);
    expect(await prisma.visit.count({ where: { clientUuid: visitUuid } })).toBe(1);
    expect(await prisma.order.count({ where: { clientUuid: orderUuid } })).toBe(1);
  });

  it('offline-created records keep their client id, so one batch can chain them', async () => {
    const marketUuid = crypto.randomUUID();
    const visitUuid = crypto.randomUUID();
    const noteUuid = crypto.randomUUID();
    const orderUuid = crypto.randomUUID();
    const fresh = await createUser('employee'); // no open visit from earlier tests
    // Everything below was queued while offline: later ops reference ids that do not exist yet.
    const res = await push(fresh, [
      op('market.create', { name: uniq('chain-market'), clientUuid: marketUuid, lat: 36.75, lng: 3.06 }),
      op('visit.checkin', { marketId: marketUuid, clientUuid: visitUuid }),
      op('market_note.create', { marketId: marketUuid, content: 'Opened last month', clientUuid: noteUuid }),
      op('order.create', { marketId: marketUuid, paymentMethod: 'credit', items: [{ productId, qty: 1 }], clientUuid: orderUuid }),
      op('visit.checkout', { id: visitUuid, result: 'order_placed' }),
    ]);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(['applied', 'applied', 'applied', 'applied', 'applied']);
    expect(res.body.results.map((r: { serverId: string }) => r.serverId)).toEqual([marketUuid, visitUuid, noteUuid, orderUuid, visitUuid]);
    expect((await prisma.visit.findUniqueOrThrow({ where: { id: visitUuid } })).status).toBe('completed');

    // Payment ids follow the same rule.
    const order = await orderInStatus(fresh, stocker, marketUuid, [{ productId, qty: 1 }], 'approved');
    const paymentUuid = crypto.randomUUID();
    const pay = await push(fresh, [op('payment.create', { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash', clientUuid: paymentUuid })]);
    expect(pay.body.results[0]).toMatchObject({ status: 'applied', serverId: paymentUuid });
  });

  it('refuses a clientUuid that is already the id of another record', async () => {
    const existing = await createMarket(employee.id); // created without clientUuid
    const res = await api()
      .post(`${API}/markets`)
      .set(employee.auth)
      .send({ name: uniq('id-squat'), clientUuid: existing.id });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(await prisma.market.count({ where: { id: existing.id } })).toBe(1);
  });

  it('rejects reuse of an op id with different content', async () => {
    const id = crypto.randomUUID();
    const market = await createMarket(employee.id);
    await push(employee, [op('market_note.create', { marketId: market.id, content: 'a' }, id)]);
    const reused = await push(employee, [op('market_note.create', { marketId: market.id, content: 'b' }, id)]);
    expect(reused.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'OP_ID_REUSED' } });
    const foreign = await push(other, [op('market_note.create', { marketId: market.id, content: 'a' }, id)]);
    expect(foreign.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
  });

  it('records rejections (replays return the same rejection, never applied)', async () => {
    const opRow = op('visit.checkout', { id: crypto.randomUUID(), result: 'no_order' });
    const r1 = await push(employee, [opRow]);
    expect(r1.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'NOT_FOUND' } });
    const r2 = await push(employee, [opRow]);
    expect(r2.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'NOT_FOUND' } });
    const unknown = await push(employee, [op('order.teleport', {})]);
    expect(unknown.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'UNKNOWN_OP_TYPE' } });
  });

  it('order.update requires expectedVersion and reports stale versions as conflict', async () => {
    const market = await createMarket(employee.id);
    const created = await createOrder(employee, market.id, [{ productId, qty: 1 }]);
    const id = created.body.order.id;
    const noVersion = await push(employee, [op('order.update', { id, items: [{ productId, qty: 2 }] })]);
    expect(noVersion.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'VALIDATION' } });
    const ok = await push(employee, [op('order.update', { id, expectedVersion: 1, items: [{ productId, qty: 2 }] })]);
    expect(ok.body.results[0].status).toBe('applied');
    const stale = await push(employee, [op('order.update', { id, expectedVersion: 1, items: [{ productId, qty: 5 }] })]);
    expect(stale.body.results[0]).toMatchObject({ status: 'conflict', error: { code: 'VERSION_CONFLICT' } });
    const final = await prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect(final.items[0].qty).toBe(2);
    expect(final.version).toBe(2);
  });

  it('uses the same authorisation as REST', async () => {
    const market = await createMarket(employee.id, { responsibleEmployeeId: employee.id });
    const order = await orderInStatus(employee, stocker, market.id, [{ productId, qty: 1 }], 'approved');
    const steal = await push(other, [op('payment.create', { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash' })]);
    expect(steal.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
    const stockerOrder = await push(stocker, [op('order.create', { marketId: market.id, paymentMethod: 'credit', items: [{ productId, qty: 1 }] })]);
    expect(stockerOrder.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'FORBIDDEN' } });
    const payOk = await push(employee, [op('payment.create', { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash', clientUuid: crypto.randomUUID() })]);
    expect(payOk.body.results[0].status).toBe('applied');
    const over = await push(employee, [op('payment.create', { invoiceId: order.invoice!.id, amountCentimes: 999_999, method: 'cash' })]);
    expect(over.body.results[0]).toMatchObject({ status: 'rejected', error: { code: 'OVERPAYMENT' } });
  });

  it('validates the envelope', async () => {
    expect((await push(employee, [])).status).toBe(400);
    expect((await push(employee, [{ clientOpId: 'not-a-uuid', type: 'x', payload: {} }])).status).toBe(400);
  });
});

describe('sync pull', () => {
  it('returns deltas scoped by role, never stock for employees, with keyset cursors', async () => {
    const market = await createMarket(employee.id);
    await createOrder(employee, market.id, [{ productId, qty: 1 }]);
    await createOrder(other, market.id, [{ productId, qty: 1 }]);

    const res = await api().get(`${API}/sync/pull?entities=products,orders,markets,invoices,payments`).set(employee.auth);
    expect(res.status).toBe(200);
    expect(res.body.serverTime).toEqual(expect.any(String));
    const products = res.body.entities.products.rows as Record<string, unknown>[];
    expect(products.length).toBeGreaterThan(0);
    expect(products.every((p) => !('stock' in p))).toBe(true);
    const orders = res.body.entities.orders.rows as { employeeId: string; items: unknown[] }[];
    expect(orders.length).toBeGreaterThan(0);
    expect(orders.every((o) => o.employeeId === employee.id)).toBe(true);
    expect(orders[0].items.length).toBeGreaterThan(0);

    const stockView = await api().get(`${API}/sync/pull?entities=products`).set(stocker.auth);
    expect((stockView.body.entities.products.rows as Record<string, unknown>[]).every((p) => 'stock' in p)).toBe(true);

    // Page through markets one row at a time.
    const p1 = await api().get(`${API}/sync/pull?entities=markets&limit=1`).set(employee.auth);
    expect(p1.body.entities.markets.rows).toHaveLength(1);
    expect(p1.body.hasMore).toBe(true);
    const p2 = await api().get(`${API}/sync/pull?entities=markets&limit=1&cursors=${p1.body.cursors}`).set(employee.auth);
    expect(p2.body.entities.markets.rows).toHaveLength(1);
    expect(p2.body.entities.markets.rows[0].id).not.toBe(p1.body.entities.markets.rows[0].id);

    // Delta since now: only things changed afterwards (plus the look-back window).
    const since = new Date(Date.now() + 120_000).toISOString();
    const empty = await api().get(`${API}/sync/pull?entities=markets&since=${encodeURIComponent(since)}`).set(employee.auth);
    expect(empty.body.entities.markets.rows).toHaveLength(0);
  });

  it('sends archived markets to employees as tombstones', async () => {
    const market = await createMarket(employee.id);
    await prisma.market.update({ where: { id: market.id }, data: { isActive: false } });
    const res = await api().get(`${API}/sync/pull?entities=markets&limit=1000`).set(employee.auth);
    const row = res.body.entities.markets.rows.find((m: { id: string }) => m.id === market.id);
    expect(row).toMatchObject({ id: market.id, isActive: false, deleted: true });
    expect(row.name).toBeUndefined();
  });

  it('GET /sync/status reports recent problems', async () => {
    const res = await api().get(`${API}/sync/status`).set(employee.auth);
    expect(res.status).toBe(200);
    expect(res.body.opTypes).toContain('order.create');
    expect(res.body.recentProblems.length).toBeGreaterThan(0);
  });
});
