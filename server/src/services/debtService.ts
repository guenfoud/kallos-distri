import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { icontains, prisma } from '../db';
import { HttpError } from '../lib/errors';
import { authorize, can, type Actor } from '../lib/permissions';
import { parseDateish } from '../lib/time';
import { parse, zDateish } from '../lib/validate';
import { companyTimezone, getCompanySettings } from './companyService';

/**
 * Debt = unpaid balance of DELIVERED orders (goods handed over, money still owed).
 * Approved/prepared orders may already receive payments but are not yet debt.
 */
export interface InvoiceBalance {
  invoiceId: string;
  invoiceNumber: string;
  orderId: string;
  orderNumber: string;
  marketId: string;
  marketName: string;
  employeeId: string;
  issuedAt: Date;
  deliveredAt: Date | null;
  totalCentimes: number;
  paidCentimes: number;
  balanceCentimes: number;
}

export function debtScopeWhere(actor: Actor): Prisma.OrderWhereInput {
  if (can(actor, 'debts.readAll')) return {};
  return { OR: [{ employeeId: actor.id }, { market: { responsibleEmployeeId: actor.id } }] };
}

export async function deliveredInvoiceBalances(where: Prisma.OrderWhereInput): Promise<InvoiceBalance[]> {
  const orders = await prisma.order.findMany({
    where: { AND: [where, { status: 'delivered' }] },
    include: { invoice: true, market: { select: { id: true, name: true } } },
    orderBy: { deliveredAt: 'asc' },
  });
  const invoiceIds = orders.flatMap((o) => (o.invoice ? [o.invoice.id] : []));
  const sums = invoiceIds.length
    ? await prisma.payment.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: invoiceIds } }, _sum: { amountCentimes: true } })
    : [];
  const paidBy = new Map(sums.map((s) => [s.invoiceId, s._sum.amountCentimes ?? 0]));
  return orders
    .filter((o) => o.invoice)
    .map((o) => {
      const paid = paidBy.get(o.invoice!.id) ?? 0;
      return {
        invoiceId: o.invoice!.id,
        invoiceNumber: o.invoice!.invoiceNumber,
        orderId: o.id,
        orderNumber: o.orderNumber,
        marketId: o.market.id,
        marketName: o.market.name,
        employeeId: o.employeeId,
        issuedAt: o.invoice!.issuedAt,
        deliveredAt: o.deliveredAt,
        totalCentimes: o.totalCentimes,
        paidCentimes: paid,
        balanceCentimes: o.totalCentimes - paid,
      };
    });
}

const listSchema = z.object({ search: z.string().trim().max(100).optional() });

export async function listDebts(actor: Actor, query: unknown) {
  authorize(actor, 'debts.read');
  const q = parse(listSchema, query);
  const where: Prisma.OrderWhereInput = { AND: [debtScopeWhere(actor), q.search ? { market: { name: icontains(q.search) } } : {}] };
  const balances = (await deliveredInvoiceBalances(where)).filter((b) => b.balanceCentimes > 0);
  const byMarket = new Map<
    string,
    { marketId: string; marketName: string; invoiceCount: number; totalCentimes: number; paidCentimes: number; balanceCentimes: number; oldestDeliveredAt: Date | null }
  >();
  for (const b of balances) {
    const row = byMarket.get(b.marketId) ?? {
      marketId: b.marketId,
      marketName: b.marketName,
      invoiceCount: 0,
      totalCentimes: 0,
      paidCentimes: 0,
      balanceCentimes: 0,
      oldestDeliveredAt: null,
    };
    row.invoiceCount++;
    row.totalCentimes += b.totalCentimes;
    row.paidCentimes += b.paidCentimes;
    row.balanceCentimes += b.balanceCentimes;
    if (b.deliveredAt && (!row.oldestDeliveredAt || b.deliveredAt < row.oldestDeliveredAt)) row.oldestDeliveredAt = b.deliveredAt;
    byMarket.set(b.marketId, row);
  }
  const items = [...byMarket.values()].sort((a, b) => b.balanceCentimes - a.balanceCentimes);
  return { items, totalBalanceCentimes: items.reduce((s, r) => s + r.balanceCentimes, 0) };
}

export async function marketDebt(actor: Actor, marketId: string) {
  authorize(actor, 'debts.read');
  const market = await prisma.market.findUnique({
    where: { id: marketId },
    select: { id: true, name: true, phone: true, wilaya: true, municipality: true, isActive: true },
  });
  if (!market || (!market.isActive && !can(actor, 'markets.readArchived'))) throw new HttpError(404, 'NOT_FOUND', 'Market not found');
  const invoices = (await deliveredInvoiceBalances({ AND: [debtScopeWhere(actor), { marketId }] })).filter(
    (b) => b.balanceCentimes > 0,
  );
  return {
    market,
    balanceCentimes: invoices.reduce((s, i) => s + i.balanceCentimes, 0),
    invoices,
  };
}

const statementSchema = z.object({ from: zDateish.optional(), to: zDateish.optional() });

export interface StatementLine {
  date: Date;
  kind: 'invoice' | 'payment';
  orderId: string;
  orderNumber: string;
  invoiceNumber: string;
  paymentId: string | null;
  method: string | null;
  recordedBy: string | null;
  debitCentimes: number;
  creditCentimes: number;
  balanceCentimes: number;
}

/**
 * Account statement (relevé de compte) of one market, with the same scope and the same
 * definition of debt as /debts: debits are the invoices of DELIVERED orders, dated at
 * delivery; credits are the payments on those invoices, dated when paid. The closing
 * balance of a statement without "to" therefore always equals the market's debt.
 * Payments already received on approved/prepared orders are advances: they are listed
 * apart and kept out of the running balance, because those orders are not debt yet.
 * Period bounds are company-local days; "to" is inclusive.
 */
export async function marketStatement(actor: Actor, marketId: string, query: unknown) {
  authorize(actor, 'debts.read');
  const q = parse(statementSchema, query);
  const tz = await companyTimezone();
  const from = q.from ? parseDateish(q.from, tz) : null;
  const to = q.to ? parseDateish(q.to, tz, true) : null;
  if (from && to && to <= from) throw new HttpError(400, 'INVALID_PERIOD', '"to" must be after "from"');
  const market = await prisma.market.findUnique({
    where: { id: marketId },
    select: { id: true, name: true, ownerName: true, phone: true, address: true, wilaya: true, municipality: true, isActive: true },
  });
  if (!market || (!market.isActive && !can(actor, 'markets.readArchived'))) throw new HttpError(404, 'NOT_FOUND', 'Market not found');

  const orders = await prisma.order.findMany({
    where: { AND: [debtScopeWhere(actor), { marketId }, { status: { in: ['approved', 'prepared', 'delivered'] } }] },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      totalCentimes: true,
      deliveredAt: true,
      invoice: {
        select: {
          invoiceNumber: true,
          issuedAt: true,
          payments: { select: { id: true, amountCentimes: true, method: true, paidAt: true, user: { select: { displayName: true } } } },
        },
      },
    },
  });

  type Entry = Omit<StatementLine, 'balanceCentimes'>;
  const entries: Entry[] = [];
  const advances: { orderId: string; orderNumber: string; invoiceNumber: string; status: string; totalCentimes: number; paidCentimes: number }[] = [];
  for (const o of orders) {
    if (!o.invoice) continue;
    const base = { orderId: o.id, orderNumber: o.orderNumber, invoiceNumber: o.invoice.invoiceNumber };
    if (o.status !== 'delivered') {
      const paid = o.invoice.payments.reduce((s, p) => s + p.amountCentimes, 0);
      if (paid > 0) advances.push({ ...base, status: o.status, totalCentimes: o.totalCentimes, paidCentimes: paid });
      continue;
    }
    entries.push({
      ...base,
      date: o.deliveredAt ?? o.invoice.issuedAt,
      kind: 'invoice',
      paymentId: null,
      method: null,
      recordedBy: null,
      debitCentimes: o.totalCentimes,
      creditCentimes: 0,
    });
    for (const p of o.invoice.payments) {
      entries.push({
        ...base,
        date: p.paidAt,
        kind: 'payment',
        paymentId: p.id,
        method: p.method,
        recordedBy: p.user.displayName,
        debitCentimes: 0,
        creditCentimes: p.amountCentimes,
      });
    }
  }
  // Chronological; at the same instant an invoice comes before the payments on it.
  entries.sort(
    (a, b) =>
      a.date.getTime() - b.date.getTime() ||
      (a.kind === b.kind ? 0 : a.kind === 'invoice' ? -1 : 1) ||
      a.orderNumber.localeCompare(b.orderNumber) ||
      (a.paymentId ?? '').localeCompare(b.paymentId ?? ''),
  );

  const opening = from ? entries.filter((e) => e.date < from).reduce((s, e) => s + e.debitCentimes - e.creditCentimes, 0) : 0;
  let balance = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const lines: StatementLine[] = entries
    .filter((e) => (!from || e.date >= from) && (!to || e.date < to))
    .map((e) => {
      balance += e.debitCentimes - e.creditCentimes;
      totalDebit += e.debitCentimes;
      totalCredit += e.creditCentimes;
      return { ...e, balanceCentimes: balance };
    });

  const company = await getCompanySettings();
  return {
    company: { name: company.name, address: company.address, phone: company.phone },
    market,
    period: { from: q.from ?? null, to: q.to ?? null },
    generatedAt: new Date(),
    openingBalanceCentimes: opening,
    totalDebitCentimes: totalDebit,
    totalCreditCentimes: totalCredit,
    closingBalanceCentimes: balance,
    lines,
    advances,
    advancesTotalCentimes: advances.reduce((s, a) => s + a.paidCentimes, 0),
  };
}
