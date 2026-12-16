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
  uploadPng,
  type TestUser,
} from './helpers';

let ceo: TestUser;
let superviser: TestUser;
let stocker: TestUser;
let employee: TestUser;
let other: TestUser;
let marketId: string;
let p1: string; // 100.00 DA, plenty of stock
let p2: string; // 25.00 DA, little stock

beforeAll(async () => {
  [ceo, superviser, stocker, employee, other] = await Promise.all([
    createUser('ceo'),
    createUser('superviser'),
    createUser('stocker'),
    createUser('employee'),
    createUser('employee'),
  ]);
  marketId = (await createMarket(employee.id, { responsibleEmployeeId: employee.id })).id;
  p1 = (await createProduct({ price: 10_000, stock: 1_000 })).id;
  p2 = (await createProduct({ price: 2_500, stock: 5 })).id;
});

afterAll(closeServer);

describe('order creation', () => {
  it('creates order + items + invoice atomically with ORD/INV numbers and server-side totals', async () => {
    const res = await createOrder(employee, marketId, [
      { productId: p1, qty: 2 },
      { productId: p2, qty: 4 },
    ]);
    expect(res.status).toBe(201);
    const o = res.body.order;
    expect(o.orderNumber).toMatch(/^ORD-\d{6}-\d{5}$/);
    expect(o.invoice.invoiceNumber).toMatch(/^INV-\d{6}-\d{5}$/);
    expect(o.status).toBe('submitted');
    expect(o.version).toBe(1);
    expect(o.subtotalCentimes).toBe(30_000);
    expect(o.discountCentimes).toBe(0);
    expect(o.totalCentimes).toBe(30_000);
    expect(o.items).toHaveLength(2);
    expect(o.statusEvents).toHaveLength(1);
    expect(o.statusEvents[0].toStatus).toBe('submitted');
    const inv = await api().get(`${API}/orders/${o.id}/invoice`).set(employee.auth);
    expect(inv.status).toBe(200);
    expect(inv.body.invoice.snapshot.totalCentimes).toBe(30_000);
    expect(inv.body.invoice.snapshot.items).toHaveLength(2);
    expect(inv.body.balanceCentimes).toBe(30_000);
  });

  it('resolves prices: explicit > market adjustment > base', async () => {
    const set = await api().put(`${API}/markets/${marketId}/prices/${p1}`).set(ceo.auth).send({ priceCentimes: 9_000 });
    expect(set.status).toBe(200);
    const res = await createOrder(employee, marketId, [
      { productId: p1, qty: 1 },
      { productId: p2, qty: 1, unitPriceCentimes: 2_000 },
    ]);
    expect(res.status).toBe(201);
    const items = res.body.order.items as { productId: string; unitPriceCentimes: number; priceSource: string }[];
    const i1 = items.find((i) => i.productId === p1)!;
    const i2 = items.find((i) => i.productId === p2)!;
    expect(i1).toMatchObject({ unitPriceCentimes: 9_000, priceSource: 'market' });
    expect(i2).toMatchObject({ unitPriceCentimes: 2_000, priceSource: 'explicit' });
    const otherMarket = await createMarket(employee.id);
    const base = await createOrder(employee, otherMarket.id, [{ productId: p1, qty: 1 }]);
    expect(base.body.order.items[0]).toMatchObject({ unitPriceCentimes: 10_000, priceSource: 'base' });
    await api().delete(`${API}/markets/${marketId}/prices/${p1}`).set(ceo.auth);
  });

  it('applies discounts in centimes (percent = basis points, half-up)', async () => {
    const pct = await createOrder(employee, marketId, [{ productId: p2, qty: 3 }], { discountType: 'percent', discountValue: 1_250 });
    expect(pct.status).toBe(201);
    // 7 500 × 12.5 % = 937.5 → 938
    expect(pct.body.order.discountCentimes).toBe(938);
    expect(pct.body.order.totalCentimes).toBe(6_562);
    const fixed = await createOrder(employee, marketId, [{ productId: p2, qty: 1 }], { discountType: 'fixed', discountValue: 500 });
    expect(fixed.body.order.totalCentimes).toBe(2_000);
    const tooMuch = await createOrder(employee, marketId, [{ productId: p2, qty: 1 }], { discountType: 'fixed', discountValue: 5_000 });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error.code).toBe('DISCOUNT_EXCEEDS_SUBTOTAL');
    const over100 = await createOrder(employee, marketId, [{ productId: p2, qty: 1 }], { discountType: 'percent', discountValue: 10_001 });
    expect(over100.status).toBe(400);
  });

  it('validates input', async () => {
    const empty = await createOrder(employee, marketId, []);
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION');
    const dup = await createOrder(employee, marketId, [
      { productId: p1, qty: 1 },
      { productId: p1, qty: 2 },
    ]);
    expect(dup.status).toBe(400);
    const badProduct = await createOrder(employee, marketId, [{ productId: 'nope', qty: 1 }]);
    expect(badProduct.status).toBe(400);
    expect(badProduct.body.error.code).toBe('PRODUCT_NOT_FOUND');
    const archived = await createMarket(employee.id, { isActive: false });
    const onArchived = await createOrder(employee, archived.id, [{ productId: p1, qty: 1 }]);
    expect(onArchived.status).toBe(409);
    expect(onArchived.body.error.code).toBe('MARKET_ARCHIVED');
  });

  it('only employees and the CEO create orders', async () => {
    for (const u of [stocker, superviser]) {
      const r = await createOrder(u, marketId, [{ productId: p1, qty: 1 }]);
      expect(r.status).toBe(403);
    }
    expect((await createOrder(ceo, marketId, [{ productId: p1, qty: 1 }])).status).toBe(201);
  });
});

describe('editing rules', () => {
  it('items: owner-employee or CEO only; stocker/superviser get 403 CANNOT_EDIT_ITEMS but may change other fields', async () => {
    const id = (await createOrder(employee, marketId, [{ productId: p1, qty: 1 }])).body.order.id;
    for (const u of [stocker, superviser]) {
      const r = await api().patch(`${API}/orders/${id}`).set(u.auth).send({ items: [{ productId: p1, qty: 5 }] });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('CANNOT_EDIT_ITEMS');
    }
    const disc = await api().patch(`${API}/orders/${id}`).set(stocker.auth).send({ discountType: 'fixed', discountValue: 1_000 });
    expect(disc.status).toBe(200);
    expect(disc.body.totalCentimes).toBe(9_000);
    const foreign = await api().patch(`${API}/orders/${id}`).set(other.auth).send({ paymentMethod: 'credit' });
    expect(foreign.status).toBe(403);
    const byCeo = await api().patch(`${API}/orders/${id}`).set(ceo.auth).send({ items: [{ productId: p1, qty: 2 }] });
    expect(byCeo.status).toBe(200);
    const byOwner = await api().patch(`${API}/orders/${id}`).set(employee.auth).send({ items: [{ productId: p1, qty: 3 }, { productId: p2, qty: 1 }] });
    expect(byOwner.status).toBe(200);
    expect(byOwner.body.version).toBe(4);
    expect(byOwner.body.subtotalCentimes).toBe(32_500);
    expect(byOwner.body.totalCentimes).toBe(31_500);
    // Invoice snapshot follows the edit while the order is editable.
    const inv = await api().get(`${API}/orders/${id}/invoice`).set(employee.auth);
    expect(inv.body.invoice.snapshot.totalCentimes).toBe(31_500);
    expect(inv.body.invoice.snapshot.items).toHaveLength(2);
  });

  it('snapshotted prices are kept when quantities change', async () => {
    const id = (await createOrder(employee, marketId, [{ productId: p2, qty: 1 }])).body.order.id;
    await prisma.product.update({ where: { id: p2 }, data: { basePriceCentimes: 9_999 } });
    const r = await api().patch(`${API}/orders/${id}`).set(employee.auth).send({ items: [{ productId: p2, qty: 2 }] });
    expect(r.status).toBe(200);
    expect(r.body.items[0].unitPriceCentimes).toBe(2_500);
    await prisma.product.update({ where: { id: p2 }, data: { basePriceCentimes: 2_500 } });
  });
});

describe('lifecycle submitted → approved → prepared → delivered', () => {
  it('runs the state machine with audit events, stock check and delivery proof', async () => {
    const id = (await createOrder(employee, marketId, [{ productId: p2, qty: 10 }])).body.order.id; // stock is 5

    expect((await api().post(`${API}/orders/${id}/approve`).set(ceo.auth).send({})).status).toBe(403);
    expect((await api().post(`${API}/orders/${id}/approve`).set(employee.auth).send({})).status).toBe(403);
    const approved = await api().post(`${API}/orders/${id}/approve`).set(stocker.auth).send({});
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');

    const edit = await api().patch(`${API}/orders/${id}`).set(employee.auth).send({ paymentMethod: 'credit' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('ORDER_NOT_EDITABLE');
    const again = await api().post(`${API}/orders/${id}/approve`).set(stocker.auth).send({});
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    const skip = await api().post(`${API}/orders/${id}/deliver`).set(stocker.auth).send({ deliveryPhotoPath: await uploadPng(stocker) });
    expect(skip.status).toBe(409);

    const noStock = await api().post(`${API}/orders/${id}/prepare`).set(stocker.auth).send({});
    expect(noStock.status).toBe(409);
    expect(noStock.body.error.code).toBe('INSUFFICIENT_STOCK');
    const mv = await api()
      .post(`${API}/inventory/movements`)
      .set(stocker.auth)
      .send({ productId: p2, qty: 20, type: 'in_manual' });
    expect(mv.status).toBe(201);
    const prepared = await api().post(`${API}/orders/${id}/prepare`).set(stocker.auth).send({});
    expect(prepared.status).toBe(200);
    expect(prepared.body.status).toBe('prepared');

    const noPhoto = await api().post(`${API}/orders/${id}/deliver`).set(stocker.auth).send({});
    expect(noPhoto.status).toBe(400);
    const fakePhoto = await api()
      .post(`${API}/orders/${id}/deliver`)
      .set(stocker.auth)
      .send({ deliveryPhotoPath: '/uploads/files/00000000-0000-0000-0000-000000000000.png' });
    expect(fakePhoto.status).toBe(400);
    expect(fakePhoto.body.error.code).toBe('UPLOAD_NOT_FOUND');

    const stockBefore = await prisma.stockLevel.findFirstOrThrow({ where: { productId: p2, batchId: null } });
    const photo = await uploadPng(stocker);
    const delivered = await api().post(`${API}/orders/${id}/deliver`).set(stocker.auth).send({ deliveryPhotoPath: photo });
    expect(delivered.status).toBe(200);
    expect(delivered.body.status).toBe('delivered');
    expect(delivered.body.deliveryPhotoPath).toBe(photo);
    expect(delivered.body.deliveredAt).toBeTruthy();
    const stockAfter = await prisma.stockLevel.findFirstOrThrow({ where: { productId: p2, batchId: null } });
    expect(stockAfter.qtyOnHand).toBe(stockBefore.qtyOnHand); // delivery never deducts stock

    const events = await prisma.orderStatusEvent.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' } });
    expect(events.map((e) => e.toStatus)).toEqual(['submitted', 'approved', 'prepared', 'delivered']);
    expect(events.every((e) => e.actorId)).toBe(true);
    const final = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(final.version).toBe(4);
  });

  it('reject (note required) → edit → resubmit; cancel rules', async () => {
    const id = (await createOrder(employee, marketId, [{ productId: p1, qty: 1 }])).body.order.id;
    const noNote = await api().post(`${API}/orders/${id}/reject`).set(stocker.auth).send({});
    expect(noNote.status).toBe(400);
    const rejected = await api().post(`${API}/orders/${id}/reject`).set(stocker.auth).send({ note: 'Wrong quantity' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.status).toBe('rejected');
    expect(rejected.body.rejectionNote).toBe('Wrong quantity');
    const edited = await api().patch(`${API}/orders/${id}`).set(employee.auth).send({ items: [{ productId: p1, qty: 4 }] });
    expect(edited.status).toBe(200);
    expect((await api().post(`${API}/orders/${id}/submit`).set(other.auth).send({})).status).toBe(403);
    const resubmitted = await api().post(`${API}/orders/${id}/submit`).set(employee.auth).send({});
    expect(resubmitted.status).toBe(200);
    expect(resubmitted.body.status).toBe('submitted');
    expect(resubmitted.body.rejectionNote).toBeNull();

    expect((await api().post(`${API}/orders/${id}/cancel`).set(superviser.auth).send({})).status).toBe(403);
    expect((await api().post(`${API}/orders/${id}/cancel`).set(other.auth).send({})).status).toBe(403);
    const cancelled = await api().post(`${API}/orders/${id}/cancel`).set(employee.auth).send({ reason: 'Client changed mind' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect((await api().post(`${API}/orders/${id}/cancel`).set(employee.auth).send({})).status).toBe(409);

    const id2 = (await createOrder(employee, marketId, [{ productId: p1, qty: 1 }])).body.order.id;
    const byCeo = await api().post(`${API}/orders/${id2}/cancel`).set(ceo.auth).send({});
    expect(byCeo.status).toBe(200);
    const id3 = (await createOrder(employee, marketId, [{ productId: p1, qty: 1 }])).body.order.id;
    await api().post(`${API}/orders/${id3}/approve`).set(stocker.auth).send({});
    const lateCancel = await api().post(`${API}/orders/${id3}/cancel`).set(ceo.auth).send({});
    expect(lateCancel.status).toBe(409);
  });
});

describe('visibility', () => {
  it('employees only see their own orders (403 cross-account)', async () => {
    const id = (await createOrder(employee, marketId, [{ productId: p1, qty: 1 }])).body.order.id;
    const peek = await api().get(`${API}/orders/${id}`).set(other.auth);
    expect(peek.status).toBe(403);
    const inv = await api().get(`${API}/orders/${id}/invoice`).set(other.auth);
    expect(inv.status).toBe(403);
    const list = await api().get(`${API}/orders`).set(other.auth);
    expect(list.status).toBe(200);
    expect(list.body.items.every((o: { employee: { id: string } }) => o.employee.id === other.id)).toBe(true);
    for (const u of [stocker, superviser, ceo]) {
      expect((await api().get(`${API}/orders/${id}`).set(u.auth)).status).toBe(200);
    }
  });

  it('filters by status', async () => {
    const r = await api().get(`${API}/orders?status=submitted,rejected`).set(ceo.auth);
    expect(r.status).toBe(200);
    expect(r.body.items.every((o: { status: string }) => ['submitted', 'rejected'].includes(o.status))).toBe(true);
    const bad = await api().get(`${API}/orders?status=bogus`).set(ceo.auth);
    expect(bad.status).toBe(400);
  });
});
