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
  type TestUser,
} from './helpers';

let ceo: TestUser;
let stocker: TestUser;
let employee: TestUser;
let colleague: TestUser;
let stranger: TestUser;
let marketId: string;
let productId: string;

beforeAll(async () => {
  [ceo, stocker, employee, colleague, stranger] = await Promise.all([
    createUser('ceo'),
    createUser('stocker'),
    createUser('employee'),
    createUser('employee'),
    createUser('employee'),
  ]);
  // colleague is responsible for the market; employee places the orders.
  marketId = (await createMarket(employee.id, { responsibleEmployeeId: colleague.id })).id;
  productId = (await createProduct({ price: 10_000, stock: 10_000 })).id;
});
afterAll(closeServer);

const pay = (u: TestUser, body: Record<string, unknown>) => api().post(`${API}/payments`).set(u.auth).send(body);

describe('recording payments', () => {
  it('refuses payments before approval', async () => {
    const r = await createOrder(employee, marketId, [{ productId, qty: 1 }]);
    const invoiceId = r.body.order.invoice.id;
    const p = await pay(employee, { invoiceId, amountCentimes: 100, method: 'cash' });
    expect(p.status).toBe(409);
    expect(p.body.error.code).toBe('ORDER_NOT_PAYABLE');
  });

  it('overpay → 409 OVERPAYMENT; fully paid → 409 INVOICE_ALREADY_PAID', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 2 }], 'delivered'); // 20 000
    const invoiceId = order.invoice!.id;
    const over = await pay(employee, { invoiceId, amountCentimes: 20_001, method: 'cash' });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('OVERPAYMENT');
    expect(over.body.error.details.balanceCentimes).toBe(20_000);
    expect((await pay(employee, { invoiceId, amountCentimes: 5_000, method: 'partial' })).status).toBe(201);
    expect((await pay(colleague, { invoiceId, amountCentimes: 15_000, method: 'cash' })).status).toBe(201);
    const paid = await pay(employee, { invoiceId, amountCentimes: 1, method: 'cash' });
    expect(paid.status).toBe(409);
    expect(paid.body.error.code).toBe('INVOICE_ALREADY_PAID');
    const inv = await api().get(`${API}/orders/${order.id}/invoice`).set(employee.auth);
    expect(inv.body.paidCentimes).toBe(20_000);
    expect(inv.body.balanceCentimes).toBe(0);
    expect(inv.body.payments).toHaveLength(2);
  });

  it('rejects zero / negative amounts and unknown methods', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 1 }], 'approved');
    for (const body of [
      { amountCentimes: 0, method: 'cash' },
      { amountCentimes: -5, method: 'cash' },
      { amountCentimes: 10.5, method: 'cash' },
      { amountCentimes: 100, method: 'bitcoin' },
    ]) {
      const r = await pay(employee, { invoiceId: order.invoice!.id, ...body });
      expect(r.status).toBe(400);
    }
  });

  it('same clientUuid → a single payment (idempotent retry)', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 1 }], 'approved');
    const clientUuid = crypto.randomUUID();
    const a = await pay(employee, { invoiceId: order.invoice!.id, amountCentimes: 1_000, method: 'cash', clientUuid });
    const b = await pay(employee, { invoiceId: order.invoice!.id, amountCentimes: 1_000, method: 'cash', clientUuid });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.payment.id).toBe(a.body.payment.id);
    expect(await prisma.payment.count({ where: { invoiceId: order.invoice!.id } })).toBe(1);
    const theft = await pay(colleague, { invoiceId: order.invoice!.id, amountCentimes: 1_000, method: 'cash', clientUuid });
    expect(theft.status).toBe(403);
  });

  it('employees collect only for their own orders or markets they are responsible for', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 1 }], 'approved');
    const r = await pay(stranger, { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash' });
    expect(r.status).toBe(403);
    expect((await pay(colleague, { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash' })).status).toBe(201);
    expect((await pay(ceo, { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash' })).status).toBe(201);
    expect((await pay(stocker, { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash' })).status).toBe(403);
  });
});

describe('reading one payment', () => {
  it('follows the same scope as the list', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 1 }], 'approved');
    const created = await pay(employee, { invoiceId: order.invoice!.id, amountCentimes: 100, method: 'cash' });
    const id = created.body.payment.id as string;
    expect((await api().get(`${API}/payments/${id}`).set(employee.auth)).body).toMatchObject({ id, amountCentimes: 100 });
    expect((await api().get(`${API}/payments/${id}`).set(colleague.auth)).status).toBe(200); // responsible for the market
    expect((await api().get(`${API}/payments/${id}`).set(ceo.auth)).status).toBe(200);
    expect((await api().get(`${API}/payments/${id}`).set(stranger.auth)).status).toBe(404);
    expect((await api().get(`${API}/payments/${id}`).set(stocker.auth)).status).toBe(403);
  });
});

describe('payment corrections', () => {
  it('owner, same company-local day, audited, never overpaying', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 1 }], 'approved'); // 10 000
    const created = await pay(employee, { invoiceId: order.invoice!.id, amountCentimes: 4_000, method: 'cash' });
    const id = created.body.payment.id;
    expect((await api().patch(`${API}/payments/${id}`).set(colleague.auth).send({ amountCentimes: 3_000 })).status).toBe(403);
    const fixed = await api().patch(`${API}/payments/${id}`).set(employee.auth).send({ amountCentimes: 3_000, method: 'partial' });
    expect(fixed.status).toBe(200);
    expect(fixed.body.amountCentimes).toBe(3_000);
    const over = await api().patch(`${API}/payments/${id}`).set(employee.auth).send({ amountCentimes: 10_001 });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('OVERPAYMENT');
    const audits = await prisma.paymentAudit.findMany({ where: { paymentId: id }, orderBy: { createdAt: 'asc' } });
    expect(audits.map((a) => a.action)).toEqual(['create', 'correct']);
    expect(JSON.parse(audits[1].before!).amountCentimes).toBe(4_000);
    expect(JSON.parse(audits[1].after!).amountCentimes).toBe(3_000);
    const auditApi = await api().get(`${API}/payments/${id}/audit`).set(employee.auth);
    expect(auditApi.body.items).toHaveLength(2);

    await prisma.payment.update({ where: { id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    const late = await api().patch(`${API}/payments/${id}`).set(employee.auth).send({ amountCentimes: 2_000 });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('PAYMENT_EDIT_WINDOW_CLOSED');
  });
});

describe('debts', () => {
  it('debt = unpaid balance of delivered orders, scoped for employees', async () => {
    const market = await createMarket(employee.id, { responsibleEmployeeId: employee.id });
    const order = await orderInStatus(employee, stocker, market.id, [{ productId, qty: 3 }], 'delivered'); // 30 000
    await pay(employee, { invoiceId: order.invoice!.id, amountCentimes: 10_000, method: 'partial' });
    const ceoView = await api().get(`${API}/debts`).set(ceo.auth);
    expect(ceoView.status).toBe(200);
    const row = ceoView.body.items.find((r: { marketId: string }) => r.marketId === market.id);
    expect(row).toMatchObject({ invoiceCount: 1, totalCentimes: 30_000, paidCentimes: 10_000, balanceCentimes: 20_000 });
    const mine = await api().get(`${API}/markets/${market.id}/debt`).set(employee.auth);
    expect(mine.body.balanceCentimes).toBe(20_000);
    const theirs = await api().get(`${API}/markets/${market.id}/debt`).set(stranger.auth);
    expect(theirs.body.balanceCentimes).toBe(0);
    const strangerList = await api().get(`${API}/debts`).set(stranger.auth);
    expect(strangerList.body.items.find((r: { marketId: string }) => r.marketId === market.id)).toBeUndefined();
  });
});

describe('payment receipts', () => {
  it('balance before / after each payment, same scope as reading the payment', async () => {
    const order = await orderInStatus(employee, stocker, marketId, [{ productId, qty: 5 }], 'delivered'); // 50 000
    const first = (await pay(employee, { invoiceId: order.invoice!.id, amountCentimes: 20_000, method: 'partial' })).body.payment.id;
    const second = (await pay(colleague, { invoiceId: order.invoice!.id, amountCentimes: 10_000, method: 'cash' })).body.payment.id;

    const r1 = await api().get(`${API}/payments/${first}/receipt`).set(employee.auth);
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({
      payment: { id: first, amountCentimes: 20_000, method: 'partial' },
      invoice: { invoiceNumber: order.invoice!.invoiceNumber },
      order: { orderNumber: order.orderNumber, totalCentimes: 50_000 },
      market: { id: marketId },
      balanceBeforeCentimes: 50_000,
      balanceAfterCentimes: 30_000,
      corrected: false,
    });
    expect(r1.body.company.name).toBeTruthy();
    const r2 = await api().get(`${API}/payments/${second}/receipt`).set(colleague.auth);
    expect(r2.body).toMatchObject({ balanceBeforeCentimes: 30_000, balanceAfterCentimes: 20_000 });

    // A same-day correction is reflected and flagged.
    expect((await api().patch(`${API}/payments/${first}`).set(employee.auth).send({ amountCentimes: 15_000 })).status).toBe(200);
    const fixed = await api().get(`${API}/payments/${first}/receipt`).set(ceo.auth);
    expect(fixed.body).toMatchObject({ balanceBeforeCentimes: 50_000, balanceAfterCentimes: 35_000, corrected: true });
    expect((await api().get(`${API}/payments/${second}/receipt`).set(ceo.auth)).body.balanceAfterCentimes).toBe(25_000);

    expect((await api().get(`${API}/payments/${first}/receipt`).set(stranger.auth)).status).toBe(404);
    expect((await api().get(`${API}/payments/${first}/receipt`).set(stocker.auth)).status).toBe(403);
  });
});

describe('market account statement', () => {
  it('delivered invoices and their payments, running balance = debt; advances apart', async () => {
    const market = await createMarket(employee.id, { responsibleEmployeeId: colleague.id });
    const a = await orderInStatus(employee, stocker, market.id, [{ productId, qty: 3 }], 'delivered'); // 30 000
    const b = await orderInStatus(employee, stocker, market.id, [{ productId, qty: 1 }], 'delivered'); // 10 000
    const c = await orderInStatus(employee, stocker, market.id, [{ productId, qty: 2 }], 'approved'); // 20 000, not debt yet
    await pay(employee, { invoiceId: a.invoice!.id, amountCentimes: 10_000, method: 'partial' });
    await pay(colleague, { invoiceId: b.invoice!.id, amountCentimes: 10_000, method: 'cash' });
    await pay(employee, { invoiceId: c.invoice!.id, amountCentimes: 5_000, method: 'partial' });

    const s = await api().get(`${API}/markets/${market.id}/statement`).set(ceo.auth);
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({
      market: { id: market.id },
      openingBalanceCentimes: 0,
      totalDebitCentimes: 40_000,
      totalCreditCentimes: 20_000,
      closingBalanceCentimes: 20_000,
      advancesTotalCentimes: 5_000,
    });
    expect(s.body.lines.map((l: { kind: string }) => l.kind).sort()).toEqual(['invoice', 'invoice', 'payment', 'payment']);
    expect(s.body.lines.at(-1).balanceCentimes).toBe(20_000);
    expect(s.body.advances).toEqual([expect.objectContaining({ orderNumber: c.orderNumber, paidCentimes: 5_000, status: 'approved' })]);
    const debt = await api().get(`${API}/markets/${market.id}/debt`).set(ceo.auth);
    expect(s.body.closingBalanceCentimes).toBe(debt.body.balanceCentimes);

    // Period bounds: everything before "from" folds into the opening balance; nothing after "to".
    const later = await api().get(`${API}/markets/${market.id}/statement`).query({ from: '2099-01-01' }).set(ceo.auth);
    expect(later.body).toMatchObject({ openingBalanceCentimes: 20_000, closingBalanceCentimes: 20_000, lines: [] });
    const earlier = await api().get(`${API}/markets/${market.id}/statement`).query({ from: '2000-01-01', to: '2000-01-31' }).set(ceo.auth);
    expect(earlier.body).toMatchObject({ openingBalanceCentimes: 0, closingBalanceCentimes: 0, lines: [] });
    const bad = await api().get(`${API}/markets/${market.id}/statement`).query({ from: '2026-02-10', to: '2026-02-01' }).set(ceo.auth);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_PERIOD');

    // Same scope as debts: the responsible employee sees it all, a stranger sees nothing, a stocker is refused.
    expect((await api().get(`${API}/markets/${market.id}/statement`).set(colleague.auth)).body.closingBalanceCentimes).toBe(20_000);
    const theirs = await api().get(`${API}/markets/${market.id}/statement`).set(stranger.auth);
    expect(theirs.body).toMatchObject({ closingBalanceCentimes: 0, lines: [], advances: [] });
    expect((await api().get(`${API}/markets/${market.id}/statement`).set(stocker.auth)).status).toBe(403);
  });
});
