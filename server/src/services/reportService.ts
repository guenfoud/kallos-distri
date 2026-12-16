import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { HttpError } from '../lib/errors';
import { authorize, type Actor } from '../lib/permissions';
import { addLocalDays, localDateKey, PERIODS, periodRange, startOfLocalDay, type Period } from '../lib/time';
import { parse, zDateish } from '../lib/validate';
import { companyTimezone } from './companyService';
import { deliveredInvoiceBalances } from './debtService';

export const REPORT_TYPES = [
  'sales',
  'sales_employee',
  'sales_market',
  'top_products',
  'payments',
  'debts',
  'debt_total',
  'paid',
  'unpaid',
  'partial',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Sales = confirmed orders (approved, prepared, delivered) by order date. */
const CONFIRMED = ['approved', 'prepared', 'delivered'];
const DEBT_TYPES: ReportType[] = ['debts', 'debt_total', 'paid', 'unpaid', 'partial'];

export type ColumnKind = 'text' | 'money' | 'int' | 'date';
export interface ReportColumn {
  key: string;
  kind: ColumnKind;
}
export interface ReportResult {
  type: ReportType;
  period: Period;
  from: string;
  to: string;
  timezone: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, number>;
}

const querySchema = z.object({
  type: z.string().optional(),
  period: z.enum(PERIODS).optional(),
  from: zDateish.optional(),
  to: zDateish.optional(),
});

export function parseReportQuery(query: unknown) {
  const q = parse(querySchema, query);
  if (!q.type || !(REPORT_TYPES as readonly string[]).includes(q.type)) {
    throw new HttpError(400, 'INVALID_REPORT_TYPE', `type must be one of: ${REPORT_TYPES.join(', ')}`);
  }
  const type = q.type as ReportType;
  const period: Period = q.period ?? (DEBT_TYPES.includes(type) ? 'all' : 'month');
  return { type, period, from: q.from, to: q.to };
}

function confirmedOrdersWhere(from: Date, to: Date): Prisma.OrderWhereInput {
  return { status: { in: CONFIRMED }, createdAt: { gte: from, lt: to } };
}

export async function financialReport(actor: Actor, query: unknown): Promise<ReportResult> {
  authorize(actor, 'reports.financial');
  const { type, period, from: f, to: t } = parseReportQuery(query);
  const tz = await companyTimezone();
  const { from, to } = periodRange(period, tz, new Date(), { from: f, to: t });
  const base = { type, period, from: from.toISOString(), to: to.toISOString(), timezone: tz };

  switch (type) {
    case 'sales': {
      const orders = await prisma.order.findMany({ where: confirmedOrdersWhere(from, to), orderBy: { createdAt: 'asc' } });
      const byDay = new Map<string, { date: string; orders: number; subtotalCentimes: number; discountCentimes: number; totalCentimes: number }>();
      for (const o of orders) {
        const key = localDateKey(o.createdAt, tz);
        const r = byDay.get(key) ?? { date: key, orders: 0, subtotalCentimes: 0, discountCentimes: 0, totalCentimes: 0 };
        r.orders++;
        r.subtotalCentimes += o.subtotalCentimes;
        r.discountCentimes += o.discountCentimes;
        r.totalCentimes += o.totalCentimes;
        byDay.set(key, r);
      }
      const rows = [...byDay.values()];
      return {
        ...base,
        columns: [
          { key: 'date', kind: 'date' },
          { key: 'orders', kind: 'int' },
          { key: 'subtotalCentimes', kind: 'money' },
          { key: 'discountCentimes', kind: 'money' },
          { key: 'totalCentimes', kind: 'money' },
        ],
        rows,
        totals: sum(rows, ['orders', 'subtotalCentimes', 'discountCentimes', 'totalCentimes']),
      };
    }
    case 'sales_employee':
    case 'sales_market': {
      const byEmployee = type === 'sales_employee';
      const groups = await prisma.order.groupBy({
        by: [byEmployee ? 'employeeId' : 'marketId'],
        where: confirmedOrdersWhere(from, to),
        _count: { _all: true },
        _sum: { totalCentimes: true },
      });
      const ids = groups.map((g) => (byEmployee ? g.employeeId : g.marketId) as string);
      const names = byEmployee
        ? new Map((await prisma.user.findMany({ where: { id: { in: ids } } })).map((u) => [u.id, u.displayName]))
        : new Map((await prisma.market.findMany({ where: { id: { in: ids } } })).map((m) => [m.id, m.name]));
      const rows = groups
        .map((g) => {
          const id = (byEmployee ? g.employeeId : g.marketId) as string;
          return { name: names.get(id) ?? id, orders: g._count._all, totalCentimes: g._sum.totalCentimes ?? 0 };
        })
        .sort((a, b) => b.totalCentimes - a.totalCentimes);
      return {
        ...base,
        columns: [
          { key: 'name', kind: 'text' },
          { key: 'orders', kind: 'int' },
          { key: 'totalCentimes', kind: 'money' },
        ],
        rows,
        totals: sum(rows, ['orders', 'totalCentimes']),
      };
    }
    case 'top_products': {
      const groups = await prisma.orderItem.groupBy({
        by: ['productId'],
        where: { order: confirmedOrdersWhere(from, to) },
        _sum: { qty: true, lineTotalCentimes: true },
        orderBy: { _sum: { lineTotalCentimes: 'desc' } },
        take: 20,
      });
      const products = await prisma.product.findMany({ where: { id: { in: groups.map((g) => g.productId) } } });
      const names = new Map(products.map((p) => [p.id, p.name]));
      const rows = groups.map((g) => ({
        name: names.get(g.productId) ?? g.productId,
        qty: g._sum.qty ?? 0,
        totalCentimes: g._sum.lineTotalCentimes ?? 0,
      }));
      return {
        ...base,
        columns: [
          { key: 'name', kind: 'text' },
          { key: 'qty', kind: 'int' },
          { key: 'totalCentimes', kind: 'money' },
        ],
        rows,
        totals: sum(rows, ['qty', 'totalCentimes']),
      };
    }
    case 'payments': {
      const payments = await prisma.payment.findMany({
        where: { paidAt: { gte: from, lt: to } },
        include: {
          user: { select: { displayName: true } },
          invoice: { select: { invoiceNumber: true, order: { select: { orderNumber: true, market: { select: { name: true } } } } } },
        },
        orderBy: { paidAt: 'asc' },
      });
      const rows = payments.map((p) => ({
        date: p.paidAt.toISOString(),
        invoiceNumber: p.invoice.invoiceNumber,
        market: p.invoice.order.market.name,
        method: p.method,
        recordedBy: p.user.displayName,
        amountCentimes: p.amountCentimes,
      }));
      return {
        ...base,
        columns: [
          { key: 'date', kind: 'date' },
          { key: 'invoiceNumber', kind: 'text' },
          { key: 'market', kind: 'text' },
          { key: 'method', kind: 'text' },
          { key: 'recordedBy', kind: 'text' },
          { key: 'amountCentimes', kind: 'money' },
        ],
        rows,
        totals: { ...sum(rows, ['amountCentimes']), count: rows.length },
      };
    }
    case 'debts':
    case 'debt_total': {
      const balances = (await deliveredInvoiceBalances({ createdAt: { gte: from, lt: to } })).filter((b) => b.balanceCentimes > 0);
      if (type === 'debt_total') {
        const markets = new Set(balances.map((b) => b.marketId));
        const row = {
          markets: markets.size,
          invoices: balances.length,
          balanceCentimes: balances.reduce((s, b) => s + b.balanceCentimes, 0),
        };
        return {
          ...base,
          columns: [
            { key: 'markets', kind: 'int' },
            { key: 'invoices', kind: 'int' },
            { key: 'balanceCentimes', kind: 'money' },
          ],
          rows: [row],
          totals: row,
        };
      }
      const byMarket = new Map<string, { market: string; invoices: number; totalCentimes: number; paidCentimes: number; balanceCentimes: number }>();
      for (const b of balances) {
        const r = byMarket.get(b.marketId) ?? { market: b.marketName, invoices: 0, totalCentimes: 0, paidCentimes: 0, balanceCentimes: 0 };
        r.invoices++;
        r.totalCentimes += b.totalCentimes;
        r.paidCentimes += b.paidCentimes;
        r.balanceCentimes += b.balanceCentimes;
        byMarket.set(b.marketId, r);
      }
      const rows = [...byMarket.values()].sort((a, b) => b.balanceCentimes - a.balanceCentimes);
      return {
        ...base,
        columns: [
          { key: 'market', kind: 'text' },
          { key: 'invoices', kind: 'int' },
          { key: 'totalCentimes', kind: 'money' },
          { key: 'paidCentimes', kind: 'money' },
          { key: 'balanceCentimes', kind: 'money' },
        ],
        rows,
        totals: sum(rows, ['invoices', 'totalCentimes', 'paidCentimes', 'balanceCentimes']),
      };
    }
    case 'paid':
    case 'unpaid':
    case 'partial': {
      const balances = (await deliveredInvoiceBalances({ createdAt: { gte: from, lt: to } })).filter((b) =>
        type === 'paid'
          ? b.balanceCentimes <= 0
          : type === 'unpaid'
            ? b.paidCentimes === 0 && b.balanceCentimes > 0
            : b.paidCentimes > 0 && b.balanceCentimes > 0,
      );
      const rows = balances.map((b) => ({
        invoiceNumber: b.invoiceNumber,
        orderNumber: b.orderNumber,
        market: b.marketName,
        date: b.issuedAt.toISOString(),
        totalCentimes: b.totalCentimes,
        paidCentimes: b.paidCentimes,
        balanceCentimes: b.balanceCentimes,
      }));
      return {
        ...base,
        columns: [
          { key: 'invoiceNumber', kind: 'text' },
          { key: 'orderNumber', kind: 'text' },
          { key: 'market', kind: 'text' },
          { key: 'date', kind: 'date' },
          { key: 'totalCentimes', kind: 'money' },
          { key: 'paidCentimes', kind: 'money' },
          { key: 'balanceCentimes', kind: 'money' },
        ],
        rows,
        totals: { ...sum(rows, ['totalCentimes', 'paidCentimes', 'balanceCentimes']), count: rows.length },
      };
    }
  }
}

function sum<T extends Record<string, unknown>>(rows: T[], keys: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of keys) out[k] = rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  return out;
}

// ── role dashboards (counts only where the role may not see money) ───────────

export async function dashboard(actor: Actor) {
  authorize(actor, 'reports.dashboard');
  const tz = await companyTimezone();
  const now = new Date();
  const todayStart = startOfLocalDay(now, tz);
  const tomorrow = addLocalDays(todayStart, 1, tz);
  const today = { gte: todayStart, lt: tomorrow };
  const soon = new Date(now.getTime() + 30 * 86_400_000);

  const lowStockCount = async () => {
    const products = await prisma.product.findMany({ where: { isActive: true, lowStockThreshold: { not: null } } });
    if (!products.length) return 0;
    const sums = await prisma.stockLevel.groupBy({
      by: ['productId'],
      where: { productId: { in: products.map((p) => p.id) } },
      _sum: { qtyOnHand: true },
    });
    const onHand = new Map(sums.map((s) => [s.productId, s._sum.qtyOnHand ?? 0]));
    return products.filter((p) => (onHand.get(p.id) ?? 0) <= (p.lowStockThreshold ?? 0)).length;
  };
  const expiringCount = async () => {
    const batches = await prisma.productBatch.findMany({ where: { expiryDate: { lte: soon } }, include: { stockLevels: true } });
    return batches.filter((b) => b.stockLevels.reduce((s, l) => s + l.qtyOnHand, 0) > 0).length;
  };
  const countOrders = (where: Prisma.OrderWhereInput) => prisma.order.count({ where });

  switch (actor.role) {
    case 'ceo': {
      const [ordersToday, submitted, approved, prepared, salesToday, paymentsToday, openVisits, visitsToday, activeEmployees, liveLocations, lowStock, expiring, balances] =
        await Promise.all([
          countOrders({ createdAt: today }),
          countOrders({ status: 'submitted' }),
          countOrders({ status: 'approved' }),
          countOrders({ status: 'prepared' }),
          prisma.order.aggregate({ where: { status: { in: CONFIRMED }, createdAt: today }, _sum: { totalCentimes: true } }),
          prisma.payment.aggregate({ where: { paidAt: today }, _sum: { amountCentimes: true } }),
          prisma.visit.count({ where: { status: 'open' } }),
          prisma.visit.count({ where: { checkInAt: today } }),
          prisma.user.count({ where: { role: 'employee', isActive: true } }),
          prisma.employeeLocation.count({ where: { status: 'live' } }),
          lowStockCount(),
          expiringCount(),
          deliveredInvoiceBalances({}),
        ]);
      return {
        role: actor.role,
        ordersToday,
        ordersSubmitted: submitted,
        ordersApproved: approved,
        ordersPrepared: prepared,
        salesTodayCentimes: salesToday._sum.totalCentimes ?? 0,
        paymentsTodayCentimes: paymentsToday._sum.amountCentimes ?? 0,
        debtTotalCentimes: balances.reduce((s, b) => s + Math.max(0, b.balanceCentimes), 0),
        openVisits,
        visitsToday,
        activeEmployees,
        liveLocations,
        lowStockCount: lowStock,
        expiringSoonCount: expiring,
      };
    }
    case 'superviser': {
      const [openVisits, visitsToday, ordersToday, activeEmployees, activeMarkets, liveLocations] = await Promise.all([
        prisma.visit.count({ where: { status: 'open' } }),
        prisma.visit.count({ where: { checkInAt: today } }),
        countOrders({ createdAt: today }),
        prisma.user.count({ where: { role: 'employee', isActive: true } }),
        prisma.market.count({ where: { isActive: true } }),
        prisma.employeeLocation.count({ where: { status: 'live' } }),
      ]);
      return { role: actor.role, openVisits, visitsToday, ordersToday, activeEmployees, activeMarkets, liveLocations };
    }
    case 'stocker': {
      const [submitted, approved, prepared, deliveredToday, lowStock, expiring] = await Promise.all([
        countOrders({ status: 'submitted' }),
        countOrders({ status: 'approved' }),
        countOrders({ status: 'prepared' }),
        countOrders({ status: 'delivered', deliveredAt: today }),
        lowStockCount(),
        expiringCount(),
      ]);
      return {
        role: actor.role,
        ordersSubmitted: submitted,
        ordersApproved: approved,
        ordersPrepared: prepared,
        deliveredToday,
        lowStockCount: lowStock,
        expiringSoonCount: expiring,
      };
    }
    case 'employee': {
      const [openVisit, visitsToday, ordersToday, pending, rejected, collectedToday, myMarkets] = await Promise.all([
        prisma.visit.findFirst({
          where: { employeeId: actor.id, status: 'open' },
          include: { market: { select: { id: true, name: true } } },
        }),
        prisma.visit.count({ where: { employeeId: actor.id, checkInAt: today } }),
        countOrders({ employeeId: actor.id, createdAt: today }),
        countOrders({ employeeId: actor.id, status: 'submitted' }),
        countOrders({ employeeId: actor.id, status: 'rejected' }),
        prisma.payment.aggregate({ where: { userId: actor.id, paidAt: today }, _sum: { amountCentimes: true } }),
        prisma.market.count({ where: { responsibleEmployeeId: actor.id, isActive: true } }),
      ]);
      return {
        role: actor.role,
        openVisit,
        visitsToday,
        ordersToday,
        ordersSubmitted: pending,
        ordersRejected: rejected,
        collectedTodayCentimes: collectedToday._sum.amountCentimes ?? 0,
        myMarkets,
      };
    }
  }
}
