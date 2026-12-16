import { Router } from 'express';
import { HttpError } from '../lib/errors';
import { actorOf } from '../middleware/auth';
import * as debts from '../services/debtService';
import { reportFilename, toCsv, toPdf, toXlsx, type ExportLang } from '../services/exportService';
import * as orders from '../services/orderService';
import * as payments from '../services/paymentService';
import * as reports from '../services/reportService';

// ── orders & invoices ────────────────────────────────────────────────────────
export const ordersRouter = Router();

ordersRouter.post('/', async (req, res) => {
  // Same 201 contract for a new order and for a de-duplicated retry (clientUuid).
  res.status(201).json(await orders.createOrder(actorOf(req), req.body));
});
ordersRouter.get('/', async (req, res) => {
  res.json(await orders.listOrders(actorOf(req), req.query));
});
ordersRouter.get('/:id', async (req, res) => {
  res.json(await orders.getOrder(actorOf(req), req.params.id));
});
ordersRouter.patch('/:id', async (req, res) => {
  res.json(await orders.updateOrder(actorOf(req), req.params.id, req.body));
});
ordersRouter.post('/:id/submit', async (req, res) => {
  res.json(await orders.submitOrder(actorOf(req), req.params.id, req.body));
});
ordersRouter.post('/:id/cancel', async (req, res) => {
  res.json(await orders.cancelOrder(actorOf(req), req.params.id, req.body));
});
ordersRouter.post('/:id/approve', async (req, res) => {
  res.json(await orders.approveOrder(actorOf(req), req.params.id, req.body));
});
ordersRouter.post('/:id/reject', async (req, res) => {
  res.json(await orders.rejectOrder(actorOf(req), req.params.id, req.body));
});
ordersRouter.post('/:id/prepare', async (req, res) => {
  res.json(await orders.prepareOrder(actorOf(req), req.params.id, req.body));
});
ordersRouter.post('/:id/deliver', async (req, res) => {
  res.json(await orders.deliverOrder(actorOf(req), req.params.id, req.body));
});
ordersRouter.get('/:id/invoice', async (req, res) => {
  res.json(await orders.getInvoice(actorOf(req), req.params.id));
});
ordersRouter.post('/:id/invoice/print', async (req, res) => {
  res.json(await orders.printInvoice(actorOf(req), req.params.id));
});

// ── payments & debts ─────────────────────────────────────────────────────────
export const paymentsRouter = Router();

paymentsRouter.get('/payments', async (req, res) => {
  res.json(await payments.listPayments(actorOf(req), req.query));
});
paymentsRouter.post('/payments', async (req, res) => {
  res.status(201).json(await payments.createPayment(actorOf(req), req.body));
});
paymentsRouter.get('/payments/:id', async (req, res) => {
  res.json(await payments.getPayment(actorOf(req), req.params.id));
});
paymentsRouter.patch('/payments/:id', async (req, res) => {
  res.json(await payments.updatePayment(actorOf(req), req.params.id, req.body));
});
paymentsRouter.get('/payments/:id/receipt', async (req, res) => {
  res.json(await payments.getPaymentReceipt(actorOf(req), req.params.id));
});
paymentsRouter.get('/payments/:id/audit', async (req, res) => {
  res.json({ items: await payments.getPaymentAudits(actorOf(req), req.params.id) });
});
paymentsRouter.get('/debts', async (req, res) => {
  res.json(await debts.listDebts(actorOf(req), req.query));
});

// ── reports ──────────────────────────────────────────────────────────────────
export const reportsRouter = Router();

reportsRouter.get('/dashboard', async (req, res) => {
  res.json(await reports.dashboard(actorOf(req)));
});
reportsRouter.get('/financial', async (req, res) => {
  res.json(await reports.financialReport(actorOf(req), req.query));
});
reportsRouter.get('/financial/export', async (req, res) => {
  const format = String(req.query.format ?? '');
  if (!['pdf', 'xlsx', 'csv'].includes(format)) {
    throw new HttpError(400, 'INVALID_FORMAT', 'format must be pdf, xlsx or csv');
  }
  const lang: ExportLang = req.query.lang === 'fr' || req.query.lang === 'ar' ? req.query.lang : 'en';
  const { format: _f, lang: _l, ...query } = req.query;
  const report = await reports.financialReport(actorOf(req), query);
  let body: Buffer;
  let type: string;
  if (format === 'pdf') {
    body = await toPdf(report, lang);
    type = 'application/pdf';
  } else if (format === 'xlsx') {
    body = await toXlsx(report, lang);
    type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  } else {
    body = toCsv(report, lang);
    type = 'text/csv; charset=utf-8';
  }
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${reportFilename(report, format)}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(body);
});
