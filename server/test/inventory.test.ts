import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { API, api, createMarket, createProduct, createUser, uniq, type TestUser } from './helpers';

let ceo: TestUser;
let stocker: TestUser;
let emp: TestUser;
let sup: TestUser;

beforeAll(async () => {
  [ceo, stocker, emp, sup] = await Promise.all([
    createUser('ceo'),
    createUser('stocker'),
    createUser('employee'),
    createUser('superviser'),
  ]);
});

const move = (u: TestUser, body: Record<string, unknown>) => api().post(`${API}/inventory/movements`).set(u.auth).send(body);
const onHand = async (productId: string) =>
  (await prisma.stockLevel.findMany({ where: { productId } })).reduce((s, l) => s + l.qtyOnHand, 0);

describe('stock movements', () => {
  it('the ledger and the stock level change together, never below zero', async () => {
    const p = await createProduct();
    const a = await move(stocker, { productId: p.id, qty: 50, type: 'in_manual' });
    expect(a.status).toBe(201);
    expect(a.body.movement).toMatchObject({ qty: 50, balanceAfter: 50, type: 'in_manual', userId: stocker.id });
    const b = await move(stocker, { productId: p.id, qty: -20, type: 'damaged', reason: 'Broken bottles' });
    expect(b.status).toBe(201);
    expect(b.body.movement.balanceAfter).toBe(30);

    const c = await move(ceo, { productId: p.id, qty: -31, type: 'missing', reason: 'Count' });
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await onHand(p.id)).toBe(30);
    expect(await prisma.stockMovement.count({ where: { productId: p.id } })).toBe(2);

    const list = await api().get(`${API}/inventory/movements?productId=${p.id}`).set(stocker.auth);
    expect(list.body.total).toBe(2);
    expect((await api().get(`${API}/products/${p.id}`).set(stocker.auth)).body.stock.qtyOnHand).toBe(30);
    const summary = await api().get(`${API}/inventory`).set(ceo.auth);
    expect(summary.body.items.find((r: { productId: string }) => r.productId === p.id).qtyOnHand).toBe(30);
  });

  it('enforces the sign of each movement type and a reason for deductions and adjustments', async () => {
    const p = await createProduct({ stock: 100 });
    const cases: [Record<string, unknown>, string][] = [
      [{ qty: -5, type: 'in_manual' }, 'INVALID_MOVEMENT_SIGN'],
      [{ qty: 5, type: 'damaged', reason: 'x' }, 'INVALID_MOVEMENT_SIGN'],
      [{ qty: -5, type: 'deduction' }, 'REASON_REQUIRED'],
      [{ qty: -5, type: 'deduction', reason: '   ' }, 'REASON_REQUIRED'],
      [{ qty: 5, type: 'correction' }, 'REASON_REQUIRED'],
      [{ qty: 5, type: 'return_adjustment' }, 'REASON_REQUIRED'],
      [{ qty: 0, type: 'in_manual' }, 'VALIDATION'],
      [{ qty: 1.5, type: 'in_manual' }, 'VALIDATION'],
      [{ qty: 5, type: 'gift' }, 'VALIDATION'],
    ];
    for (const [body, code] of cases) {
      const r = await move(stocker, { productId: p.id, ...body });
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error.code, JSON.stringify(body)).toBe(code);
    }
    expect((await move(stocker, { productId: p.id, qty: -3, type: 'correction', reason: 'Recount' })).status).toBe(201);
    expect((await move(stocker, { productId: p.id, qty: 2, type: 'return_adjustment', reason: 'Returned' })).status).toBe(201);
    expect(await onHand(p.id)).toBe(99);
  });

  it('a retried movement (same clientUuid) is applied once', async () => {
    const p = await createProduct();
    const clientUuid = crypto.randomUUID();
    const body = { productId: p.id, qty: 7, type: 'in_production', clientUuid };
    const [a, b] = await Promise.all([move(stocker, body), move(stocker, body)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.movement.id).toBe(b.body.movement.id);
    expect(await onHand(p.id)).toBe(7);
    expect((await move(ceo, body)).status).toBe(403);
  });

  it('employees and supervisers have no inventory access', async () => {
    const p = await createProduct();
    for (const u of [emp, sup]) {
      expect((await move(u, { productId: p.id, qty: 1, type: 'in_manual' })).status).toBe(403);
      expect((await api().get(`${API}/inventory`).set(u.auth)).status).toBe(403);
      expect((await api().get(`${API}/inventory/movements`).set(u.auth)).status).toBe(403);
    }
  });
});

describe('batches and expiry', () => {
  it('tracks stock per batch, lists batches about to expire, checks batch ownership', async () => {
    const p = await createProduct();
    const other = await createProduct();
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const batch = await api().post(`${API}/products/${p.id}/batches`).set(stocker.auth).send({ expiryDate: soon, code: 'LOT-A' });
    expect(batch.status).toBe(201);
    const batchId = batch.body.id as string;

    expect((await move(stocker, { productId: p.id, batchId, qty: 12, type: 'in_manual' })).status).toBe(201);
    expect((await move(stocker, { productId: p.id, qty: 5, type: 'in_manual' })).status).toBe(201);
    const wrong = await move(stocker, { productId: other.id, batchId, qty: 1, type: 'in_manual' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('INVALID_BATCH');

    const batches = await api().get(`${API}/products/${p.id}/batches`).set(stocker.auth);
    expect(batches.body.items).toEqual([expect.objectContaining({ id: batchId, code: 'LOT-A', qtyOnHand: 12 })]);

    const within30 = await api().get(`${API}/inventory/expiring?days=30`).set(stocker.auth);
    expect(within30.body.items.find((b: { id: string }) => b.id === batchId)).toMatchObject({ qtyOnHand: 12, expired: false });
    const within5 = await api().get(`${API}/inventory/expiring?days=5`).set(stocker.auth);
    expect(within5.body.items.find((b: { id: string }) => b.id === batchId)).toBeUndefined();

    const product = await api().get(`${API}/products/${p.id}`).set(stocker.auth);
    expect(product.body.stock.qtyOnHand).toBe(17);
    expect(product.body.stock.batches).toEqual([expect.objectContaining({ id: batchId, qtyOnHand: 12 })]);
  });

  it('the database keeps one stock level per (product, batch), the no-batch level included', async () => {
    const p = await createProduct({ stock: 1 }); // the (product, no batch) level
    await expect(prisma.stockLevel.create({ data: { productId: p.id, batchId: null, qtyOnHand: 1 } })).rejects.toMatchObject({
      code: 'P2002',
    });
    const b1 = await prisma.productBatch.create({ data: { productId: p.id, expiryDate: new Date('2027-06-01') } });
    await prisma.stockLevel.create({ data: { productId: p.id, batchId: b1.id, qtyOnHand: 1 } });
    await expect(prisma.stockLevel.create({ data: { productId: p.id, batchId: b1.id, qtyOnHand: 1 } })).rejects.toMatchObject({
      code: 'P2002',
    });
  });
});

describe('products and prices', () => {
  it('records every price change; a market price wins over the base price', async () => {
    const created = await api()
      .post(`${API}/products`)
      .set(stocker.auth)
      .send({ name: uniq('Serum'), basePriceCentimes: 15_000, lowStockThreshold: 5 });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(created.body.stock).toMatchObject({ qtyOnHand: 0, lowStock: true });

    expect((await api().patch(`${API}/products/${id}/price`).set(stocker.auth).send({ basePriceCentimes: 16_000 })).status).toBe(200);
    expect((await api().patch(`${API}/products/${id}/price`).set(stocker.auth).send({ basePriceCentimes: 16_000 })).status).toBe(200);

    const market = await createMarket(emp.id);
    expect((await api().put(`${API}/markets/${market.id}/prices/${id}`).set(ceo.auth).send({ priceCentimes: 14_000 })).status).toBe(200);
    const list = await api().get(`${API}/products`).query({ marketId: market.id, search: created.body.name }).set(emp.auth);
    expect(list.body.items).toEqual([
      expect.objectContaining({ id, basePriceCentimes: 16_000, effectivePriceCentimes: 14_000, priceSource: 'market' }),
    ]);
    expect(list.body.items[0].stock).toBeUndefined();
    expect(list.body.items[0].lowStockThreshold).toBeUndefined();

    // ids= (used to price an earlier order's lines again): only those products, still market-priced.
    const other = await createProduct({ price: 999 });
    const byIds = await api().get(`${API}/products`).query({ marketId: market.id, ids: `${id},${other.id}` }).set(emp.auth);
    expect(byIds.status).toBe(200);
    expect(byIds.body.items.map((p: { id: string }) => p.id).sort()).toEqual([id, other.id].sort());
    expect(byIds.body.items.find((p: { id: string }) => p.id === id)).toMatchObject({ effectivePriceCentimes: 14_000 });
    expect((await api().get(`${API}/products`).query({ ids: 'not-an-id' }).set(emp.auth)).status).toBe(400);

    expect((await api().delete(`${API}/markets/${market.id}/prices/${id}`).set(stocker.auth)).status).toBe(204);
    const after = await api().get(`${API}/products`).query({ marketId: market.id, search: created.body.name }).set(emp.auth);
    expect(after.body.items[0]).toMatchObject({ effectivePriceCentimes: 16_000, priceSource: 'base' });

    const history = await api().get(`${API}/products/${id}/price-history`).set(stocker.auth);
    expect(history.status).toBe(200);
    const rows = history.body.items as { marketId: string | null; oldPriceCentimes: number | null; newPriceCentimes: number | null }[];
    expect(rows).toHaveLength(4); // the unchanged second update adds nothing
    const pairs = (marketId: string | null) =>
      rows.filter((r) => r.marketId === marketId).map((r) => [r.oldPriceCentimes, r.newPriceCentimes]);
    expect(pairs(null)).toEqual(expect.arrayContaining([[null, 15_000], [15_000, 16_000]]));
    expect(pairs(market.id)).toEqual(expect.arrayContaining([[null, 14_000], [14_000, null]]));

    expect((await api().get(`${API}/products/${id}/price-history`).set(emp.auth)).status).toBe(403);
    for (const u of [emp, sup]) {
      expect((await api().put(`${API}/markets/${market.id}/prices/${id}`).set(u.auth).send({ priceCentimes: 1 })).status).toBe(403);
    }
  });

  it('products with history cannot be deleted (deactivate them instead); fresh ones can', async () => {
    const fresh = await api().post(`${API}/products`).set(stocker.auth).send({ name: uniq('Tmp'), basePriceCentimes: 100 });
    expect((await api().delete(`${API}/products/${fresh.body.id}`).set(stocker.auth)).status).toBe(204);

    const moved = await createProduct();
    expect((await move(stocker, { productId: moved.id, qty: 1, type: 'in_manual' })).status).toBe(201);
    const r = await api().delete(`${API}/products/${moved.id}`).set(stocker.auth);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('PRODUCT_HAS_HISTORY');

    const priced = await api().post(`${API}/products`).set(stocker.auth).send({ name: uniq('Priced'), basePriceCentimes: 100 });
    const market = await createMarket(emp.id);
    await api().put(`${API}/markets/${market.id}/prices/${priced.body.id}`).set(stocker.auth).send({ priceCentimes: 90 });
    expect((await api().delete(`${API}/products/${priced.body.id}`).set(stocker.auth)).status).toBe(409);

    expect((await api().patch(`${API}/products/${moved.id}`).set(stocker.auth).send({ isActive: false })).status).toBe(200);
    expect((await api().get(`${API}/products/${moved.id}`).set(emp.auth)).status).toBe(404);
    expect((await api().get(`${API}/products/${moved.id}`).set(stocker.auth)).status).toBe(200);
  });

  it('category names are unique; categories in use cannot be deleted', async () => {
    const name = uniq('Soins');
    const c = await api().post(`${API}/categories`).set(ceo.auth).send({ name });
    expect(c.status).toBe(201);
    const dup = await api().post(`${API}/categories`).set(stocker.auth).send({ name });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CATEGORY_EXISTS');

    const p = await api().post(`${API}/products`).set(stocker.auth).send({ name: uniq('Cream'), basePriceCentimes: 500, categoryId: c.body.id });
    expect(p.status).toBe(201);
    expect(p.body.category).toMatchObject({ id: c.body.id, name });
    const del = await api().delete(`${API}/categories/${c.body.id}`).set(ceo.auth);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('CATEGORY_IN_USE');

    const badCategory = await api()
      .post(`${API}/products`)
      .set(stocker.auth)
      .send({ name: uniq('X'), basePriceCentimes: 1, categoryId: crypto.randomUUID() });
    expect(badCategory.status).toBe(400);
    expect((await api().post(`${API}/categories`).set(emp.auth).send({ name: uniq('n') })).status).toBe(403);
  });
});
