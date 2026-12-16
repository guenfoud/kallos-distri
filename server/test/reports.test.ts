import { beforeAll, describe, expect, it } from 'vitest';
import {
  API,
  api,
  binaryParser,
  createMarket,
  createOrder,
  createProduct,
  createUser,
  orderInStatus,
  type TestUser,
} from './helpers';

let ceo: TestUser;
let sup: TestUser;
let stocker: TestUser;
let emp: TestUser;
let marketId: string;
let productId: string;

beforeAll(async () => {
  [ceo, sup, stocker, emp] = await Promise.all([
    createUser('ceo'),
    createUser('superviser'),
    createUser('stocker'),
    createUser('employee'),
  ]);
  marketId = (await createMarket(emp.id, { responsibleEmployeeId: emp.id })).id;
  productId = (await createProduct({ price: 10_000, stock: 1_000 })).id;
});

const report = (u: TestUser, query: Record<string, string>) => api().get(`${API}/reports/financial`).query(query).set(u.auth);
type Row = Record<string, string | number | null>;

describe('financial reports', () => {
  it('are CEO-only; unknown types and bad periods are refused', async () => {
    for (const u of [sup, stocker, emp]) expect((await report(u, { type: 'sales' })).status).toBe(403);
    const unknown = await report(ceo, { type: 'margins' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('INVALID_REPORT_TYPE');
    expect((await report(ceo, {})).body.error.code).toBe('INVALID_REPORT_TYPE');
    const noRange = await report(ceo, { type: 'sales', period: 'custom' });
    expect(noRange.status).toBe(400);
    expect(noRange.body.error.code).toBe('INVALID_PERIOD');
    expect((await report(ceo, { type: 'sales', period: 'custom', from: '2026-12-10', to: '2026-12-01' })).status).toBe(400);
    expect((await report(ceo, { type: 'sales', period: 'fortnight' })).status).toBe(400);
  });

  it('sales count confirmed orders only (approved, prepared, delivered)', async () => {
    const before = await report(ceo, { type: 'sales', period: 'today' });
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ type: 'sales', period: 'today', timezone: 'Africa/Algiers' });
    expect(before.body.columns.map((c: { key: string }) => c.key)).toEqual([
      'date',
      'orders',
      'subtotalCentimes',
      'discountCentimes',
      'totalCentimes',
    ]);

    await orderInStatus(emp, stocker, marketId, [{ productId, qty: 2 }], 'approved'); // 20 000
    await orderInStatus(emp, stocker, marketId, [{ productId, qty: 1 }], 'delivered'); // 10 000
    expect((await createOrder(emp, marketId, [{ productId, qty: 5 }])).status).toBe(201); // submitted: not a sale

    const after = await report(ceo, { type: 'sales', period: 'today' });
    expect(after.body.totals.orders - before.body.totals.orders).toBe(2);
    expect(after.body.totals.totalCentimes - before.body.totals.totalCentimes).toBe(30_000);

    const byEmployee = await report(ceo, { type: 'sales_employee', period: 'today' });
    expect(byEmployee.body.rows.find((r: Row) => r.name === emp.displayName)).toMatchObject({ orders: 2, totalCentimes: 30_000 });
    const custom = await report(ceo, { type: 'sales', period: 'custom', from: '2000-01-01', to: '2000-01-31' });
    expect(custom.body.rows).toEqual([]);
    expect(custom.body.totals.totalCentimes).toBe(0);
  });

  it('payments and debt reports follow payments and delivered balances', async () => {
    const market2 = await createMarket(emp.id, { responsibleEmployeeId: emp.id });
    const delivered = await orderInStatus(emp, stocker, market2.id, [{ productId, qty: 3 }], 'delivered'); // 30 000
    const invoiceNumber = delivered.invoice!.invoiceNumber;
    const pay = await api()
      .post(`${API}/payments`)
      .set(emp.auth)
      .send({ invoiceId: delivered.invoice!.id, amountCentimes: 12_000, method: 'partial' });
    expect(pay.status).toBe(201);

    const payments = await report(ceo, { type: 'payments', period: 'today' });
    expect(payments.body.rows.find((r: Row) => r.invoiceNumber === invoiceNumber)).toMatchObject({
      amountCentimes: 12_000,
      market: market2.name,
      method: 'partial',
    });

    const partial = await report(ceo, { type: 'partial' });
    expect(partial.body.period).toBe('all');
    expect(partial.body.rows.find((r: Row) => r.invoiceNumber === invoiceNumber)).toMatchObject({
      totalCentimes: 30_000,
      paidCentimes: 12_000,
      balanceCentimes: 18_000,
    });
    expect((await report(ceo, { type: 'unpaid' })).body.rows.find((r: Row) => r.invoiceNumber === invoiceNumber)).toBeUndefined();
    expect((await report(ceo, { type: 'paid' })).body.rows.find((r: Row) => r.invoiceNumber === invoiceNumber)).toBeUndefined();

    const debts = await report(ceo, { type: 'debts' });
    expect(debts.body.rows.find((r: Row) => r.market === market2.name)).toMatchObject({
      invoices: 1,
      totalCentimes: 30_000,
      paidCentimes: 12_000,
      balanceCentimes: 18_000,
    });
    const total = await report(ceo, { type: 'debt_total' });
    expect(total.body.rows[0].balanceCentimes).toBeGreaterThanOrEqual(18_000);
  });

  it('exports PDF, XLSX and CSV, and refuses other formats', async () => {
    const get = (query: Record<string, string>) =>
      api().get(`${API}/reports/financial/export`).query(query).set(ceo.auth).buffer(true).parse(binaryParser);

    const pdf = await get({ type: 'sales', period: 'month', format: 'pdf' });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/^attachment; filename="[^"]+\.pdf"$/);
    expect(pdf.headers['cache-control']).toBe('no-store');
    expect((pdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const pdfFr = await get({ type: 'debts', format: 'pdf', lang: 'fr' });
    expect(pdfFr.status).toBe(200);

    const xlsx = await get({ type: 'debts', format: 'xlsx', lang: 'ar' });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect((xlsx.body as Buffer).subarray(0, 2).toString('latin1')).toBe('PK');

    const csv = await get({ type: 'sales', period: 'month', format: 'csv', lang: 'fr' });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    const text = (csv.body as Buffer).toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1).split(/\r?\n/)[0]).toBe('Date,Commandes,Sous-total,Remise,Total');

    const bad = await api().get(`${API}/reports/financial/export`).query({ type: 'sales', format: 'docx' }).set(ceo.auth);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_FORMAT');
    expect((await api().get(`${API}/reports/financial/export`).query({ type: 'sales', format: 'csv' }).set(sup.auth)).status).toBe(403);
  });
});

describe('dashboards', () => {
  it('give each role its own figures; supervisers and stockers see no money', async () => {
    const get = async (u: TestUser) => {
      const r = await api().get(`${API}/reports/dashboard`).set(u.auth);
      expect(r.status).toBe(200);
      return r.body as Record<string, unknown>;
    };
    expect(await get(ceo)).toMatchObject({
      role: 'ceo',
      salesTodayCentimes: expect.any(Number),
      paymentsTodayCentimes: expect.any(Number),
      debtTotalCentimes: expect.any(Number),
      lowStockCount: expect.any(Number),
    });
    expect(Object.keys(await get(sup)).sort()).toEqual([
      'activeEmployees',
      'activeMarkets',
      'liveLocations',
      'openVisits',
      'ordersToday',
      'role',
      'visitsToday',
    ]);
    const st = await get(stocker);
    expect(st).toMatchObject({ role: 'stocker', ordersSubmitted: expect.any(Number), expiringSoonCount: expect.any(Number) });
    expect(Object.keys(st).some((k) => /centimes/i.test(k))).toBe(false);
    expect(await get(emp)).toMatchObject({ role: 'employee', myMarkets: 2, collectedTodayCentimes: 12_000, ordersToday: 4 });
  });
});
