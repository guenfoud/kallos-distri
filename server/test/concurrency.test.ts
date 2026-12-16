/**
 * REGRESSION TESTS for concurrency rules. Each of these fails on a naive
 * implementation (check-then-update on version, missing clientUuid race handling,
 * unlocked balance checks, non-transactional visit check-in).
 */
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { yyyymm } from '../src/lib/time';
import { companyTimezone } from '../src/services/companyService';
import {
  API,
  api,
  closeServer,
  createMarket,
  createOrder,
  createProduct,
  createUser,
  orderInStatus,
  type TestUser,
} from './helpers';

let employee: TestUser;
let other: TestUser;
let stocker: TestUser;
let marketId: string;
let productId: string;

beforeAll(async () => {
  employee = await createUser('employee');
  other = await createUser('employee');
  stocker = await createUser('stocker');
  marketId = (await createMarket(employee.id, { responsibleEmployeeId: employee.id })).id;
  productId = (await createProduct({ price: 10_000, stock: 10_000 })).id;
});

afterAll(closeServer);

describe('optimistic concurrency on PATCH /orders/:id', () => {
  it('two concurrent PATCHes with the same expectedVersion → exactly one 200 and one 409 VERSION_CONFLICT', async () => {
    const created = await createOrder(employee, marketId, [{ productId, qty: 1 }]);
    expect(created.status).toBe(201);
    const id = created.body.order.id;
    expect(created.body.order.version).toBe(1);

    const [a, b] = await Promise.all([
      api().patch(`${API}/orders/${id}`).set(employee.auth).send({ expectedVersion: 1, items: [{ productId, qty: 2 }] }),
      api().patch(`${API}/orders/${id}`).set(employee.auth).send({ expectedVersion: 1, items: [{ productId, qty: 3 }] }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.error.code).toBe('VERSION_CONFLICT');

    const final = await prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect(final.version).toBe(2); // incremented exactly once
    const winnerQty = (a.status === 200 ? 2 : 3);
    expect(final.items).toHaveLength(1);
    expect(final.items[0].qty).toBe(winnerQty);
    expect(final.totalCentimes).toBe(winnerQty * 10_000);
  });

  it('a stale expectedVersion is rejected and nothing changes', async () => {
    const created = await createOrder(employee, marketId, [{ productId, qty: 1 }]);
    const id = created.body.order.id;
    const ok = await api().patch(`${API}/orders/${id}`).set(employee.auth).send({ expectedVersion: 1, discountType: 'fixed', discountValue: 100 });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(2);
    const stale = await api().patch(`${API}/orders/${id}`).set(employee.auth).send({ expectedVersion: 1, paymentMethod: 'credit' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const final = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(final.paymentMethod).toBe('cash_on_delivery');
    expect(final.version).toBe(2);
  });
});

describe('clientUuid de-duplication on POST /orders', () => {
  it('8 concurrent POSTs with the same clientUuid → all 2xx, exactly 1 order and 1 invoice, no 500', async () => {
    const clientUuid = crypto.randomUUID();
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => createOrder(employee, marketId, [{ productId, qty: 2 }], { clientUuid })),
    );
    for (const r of responses) {
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.order.id).toBe(clientUuid);
    }
    expect(await prisma.order.count({ where: { clientUuid } })).toBe(1);
    expect(await prisma.invoice.count({ where: { orderId: clientUuid } })).toBe(1);
    const numbers = new Set(responses.map((r) => r.body.order.orderNumber));
    expect(numbers.size).toBe(1);
  });

  it('different clientUuids → separate orders with distinct sequential numbers', async () => {
    const uuids = Array.from({ length: 6 }, () => crypto.randomUUID());
    const responses = await Promise.all(uuids.map((clientUuid) => createOrder(employee, marketId, [{ productId, qty: 1 }], { clientUuid })));
    for (const r of responses) expect(r.status).toBe(201);
    const orders = await prisma.order.findMany({ where: { id: { in: uuids } }, include: { invoice: true } });
    expect(orders).toHaveLength(6);
    expect(new Set(orders.map((o) => o.orderNumber)).size).toBe(6);
    expect(new Set(orders.map((o) => o.invoice!.invoiceNumber)).size).toBe(6);
  });

  it('the same clientUuid from another account → 403 (never returns someone else’s order)', async () => {
    const clientUuid = crypto.randomUUID();
    const mine = await createOrder(employee, marketId, [{ productId, qty: 1 }], { clientUuid });
    expect(mine.status).toBe(201);
    const theirs = await createOrder(other, marketId, [{ productId, qty: 1 }], { clientUuid });
    expect(theirs.status).toBe(403);
    expect(theirs.body.order).toBeUndefined();
    expect(await prisma.order.count({ where: { clientUuid } })).toBe(1);
  });

  it('concurrent cross-account race on one clientUuid → one 201, the other 403, one order', async () => {
    const clientUuid = crypto.randomUUID();
    const [a, b] = await Promise.all([
      createOrder(employee, marketId, [{ productId, qty: 1 }], { clientUuid }),
      createOrder(other, marketId, [{ productId, qty: 1 }], { clientUuid }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 403]);
    expect(await prisma.order.count({ where: { clientUuid } })).toBe(1);
  });

  it('an unrelated unique violation (document number) is never mistaken for a retry', async () => {
    const first = await createOrder(employee, marketId, [{ productId, qty: 1 }], { clientUuid: crypto.randomUUID() });
    expect(first.status).toBe(201);
    const key = `ORD-${yyyymm(new Date(), await companyTimezone())}`;
    // Rewind the order counter so the next order number collides with the order just created.
    await prisma.documentSequence.update({ where: { id: key }, data: { value: { decrement: 1 } } });
    try {
      const clientUuid = crypto.randomUUID();
      const second = await createOrder(employee, marketId, [{ productId, qty: 1 }], { clientUuid });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('CONFLICT');
      expect(second.body.order).toBeUndefined();
      expect(await prisma.order.count({ where: { clientUuid } })).toBe(0);
    } finally {
      await prisma.documentSequence.update({ where: { id: key }, data: { value: { increment: 1 } } });
    }
  });
});

describe('visits: one open visit per employee', () => {
  it('concurrent check-ins → exactly one open visit', async () => {
    const walker = await createUser('employee');
    const markets = await Promise.all(Array.from({ length: 5 }, () => createMarket(walker.id)));
    const responses = await Promise.all(
      markets.map((m) => api().post(`${API}/visits/checkin`).set(walker.auth).send({ marketId: m.id })),
    );
    const created = responses.filter((r) => r.status === 201);
    const rejected = responses.filter((r) => r.status === 409);
    expect(created).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    for (const r of rejected) expect(r.body.error.code).toBe('VISIT_ALREADY_OPEN');
    expect(responses.some((r) => r.status >= 500)).toBe(false);
    expect(await prisma.visit.count({ where: { employeeId: walker.id, status: 'open' } })).toBe(1);
  });

  it('the partial unique index rejects a second open visit even outside the service', async () => {
    const walker = await createUser('employee');
    const m = await createMarket(walker.id);
    await prisma.visit.create({ data: { employeeId: walker.id, marketId: m.id, status: 'open' } });
    await expect(prisma.visit.create({ data: { employeeId: walker.id, marketId: m.id, status: 'open' } })).rejects.toThrow();
  });
});

describe('payments under concurrency', () => {
  it('same clientUuid sent concurrently → a single payment', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 3 }], 'approved');
    const clientUuid = crypto.randomUUID();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        api()
          .post(`${API}/payments`)
          .set(employee.auth)
          .send({ invoiceId: order.invoice!.id, amountCentimes: 1_000, method: 'cash', clientUuid }),
      ),
    );
    for (const r of responses) expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(new Set(responses.map((r) => r.body.payment.id)).size).toBe(1);
    expect(await prisma.payment.count({ where: { clientUuid } })).toBe(1);
  });

  it('concurrent payments can never overpay an invoice', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 3 }], 'approved'); // 30 000
    const responses = await Promise.all(
      Array.from({ length: 3 }, () =>
        api()
          .post(`${API}/payments`)
          .set(employee.auth)
          .send({ invoiceId: order.invoice!.id, amountCentimes: 15_000, method: 'partial' }),
      ),
    );
    const ok = responses.filter((r) => r.status === 201);
    const refused = responses.filter((r) => r.status === 409);
    expect(ok).toHaveLength(2);
    expect(refused).toHaveLength(1);
    expect(['OVERPAYMENT', 'INVOICE_ALREADY_PAID']).toContain(refused[0].body.error.code);
    const agg = await prisma.payment.aggregate({ where: { invoiceId: order.invoice!.id }, _sum: { amountCentimes: true } });
    expect(agg._sum.amountCentimes).toBe(30_000);
  });
});
