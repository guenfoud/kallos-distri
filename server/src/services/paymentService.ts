import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { lockRow, prisma, runTx } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { authorize, can, type Actor } from '../lib/permissions';
import { isUniqueViolationOn } from '../lib/prismaErrors';
import { localDateKey, parseDateish } from '../lib/time';
import { pageArgs, parse, zDateish, zId, zOptText, zPagination, zPositiveCentimes, zUuid, type Page } from '../lib/validate';
import { companyTimezone, getCompanySettings } from './companyService';
import { userSummarySelect } from './dto';

export const PAYMENT_METHODS = ['cash', 'credit_terms', 'partial'] as const;
/** Orders that can receive payments: approved or later (they can no longer be cancelled or edited). */
export const PAYABLE_STATUSES = ['approved', 'prepared', 'delivered'];

export const paymentCreateSchema = z.object({
  invoiceId: zId,
  amountCentimes: zPositiveCentimes,
  method: z.enum(PAYMENT_METHODS),
  note: zOptText(500),
  clientUuid: zUuid.optional(),
});

export const paymentUpdateSchema = z
  .object({
    amountCentimes: zPositiveCentimes.optional(),
    method: z.enum(PAYMENT_METHODS).optional(),
    note: zOptText(500),
  })
  .refine((v) => v.amountCentimes !== undefined || v.method !== undefined || v.note !== undefined, {
    message: 'Nothing to update',
  });

const listSchema = z.object({
  invoiceId: zId.optional(),
  marketId: zId.optional(),
  userId: zId.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  from: zDateish.optional(),
  to: zDateish.optional(),
  ...zPagination,
});

const paymentInclude = {
  user: { select: userSummarySelect },
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      order: {
        select: {
          id: true,
          orderNumber: true,
          totalCentimes: true,
          employeeId: true,
          market: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.PaymentInclude;

/** Employees may collect for their own orders or for markets they are responsible for. */
function assertPaymentScope(actor: Actor, order: { employeeId: string; market: { responsibleEmployeeId: string | null } }) {
  if (can(actor, 'payments.readAll')) return;
  if (actor.role === 'employee' && (order.employeeId === actor.id || order.market.responsibleEmployeeId === actor.id)) return;
  throw new HttpError(403, 'FORBIDDEN', 'You cannot record payments for this invoice');
}

/** Employee visibility over payments (CEO sees everything). */
export function paymentScopeWhere(actor: Actor): Prisma.PaymentWhereInput {
  if (can(actor, 'payments.readAll')) return {};
  return {
    OR: [
      { userId: actor.id },
      { invoice: { order: { employeeId: actor.id } } },
      { invoice: { order: { market: { responsibleEmployeeId: actor.id } } } },
    ],
  };
}

/**
 * Records a payment. Inside one transaction (invoice row locked on PostgreSQL):
 * order must be payable, balance > 0 (else INVOICE_ALREADY_PAID), amount ≤ balance
 * (else OVERPAYMENT). Writes PaymentAudit. Idempotent by clientUuid.
 */
export async function createPayment(actor: Actor, body: unknown) {
  authorize(actor, 'payments.create');
  const input = parse(paymentCreateSchema, body);
  if (input.clientUuid) {
    const existing = await prisma.payment.findUnique({ where: { clientUuid: input.clientUuid }, include: paymentInclude });
    if (existing) {
      if (existing.userId !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
      return { payment: existing, created: false };
    }
  }
  try {
    const payment = await runTx(async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id: input.invoiceId },
        include: { order: { include: { market: true } } },
      });
      if (!invoice) throw new HttpError(404, 'NOT_FOUND', 'Invoice not found');
      assertPaymentScope(actor, invoice.order);
      await lockRow(tx, 'Invoice', invoice.id);
      if (!PAYABLE_STATUSES.includes(invoice.order.status)) {
        throw new HttpError(409, 'ORDER_NOT_PAYABLE', 'Payments can only be recorded once the order is approved');
      }
      const agg = await tx.payment.aggregate({ where: { invoiceId: invoice.id }, _sum: { amountCentimes: true } });
      const paid = agg._sum.amountCentimes ?? 0;
      const balance = invoice.order.totalCentimes - paid;
      if (balance <= 0) throw new HttpError(409, 'INVOICE_ALREADY_PAID', 'This invoice is already fully paid');
      if (input.amountCentimes > balance) {
        throw new HttpError(409, 'OVERPAYMENT', 'Amount exceeds the remaining balance', { balanceCentimes: balance });
      }
      const p = await tx.payment.create({
        data: {
          invoiceId: invoice.id,
          amountCentimes: input.amountCentimes,
          method: input.method,
          note: input.note ?? null,
          userId: actor.id,
          paidAt: new Date(),
          ...(input.clientUuid ? { id: input.clientUuid, clientUuid: input.clientUuid } : {}),
        },
        include: paymentInclude,
      });
      const snapshot = { amountCentimes: p.amountCentimes, method: p.method, note: p.note, invoiceId: p.invoiceId };
      await tx.paymentAudit.create({
        data: { paymentId: p.id, action: 'create', before: null, after: JSON.stringify(snapshot), actorId: actor.id },
      });
      await audit(tx, actor.id, 'payment', p.id, 'create', undefined, snapshot);
      return p;
    });
    return { payment, created: true };
  } catch (err) {
    if (input.clientUuid && isUniqueViolationOn(err, ['clientUuid', 'id'])) {
      const existing = await prisma.payment.findUnique({ where: { clientUuid: input.clientUuid }, include: paymentInclude });
      if (existing) {
        if (existing.userId !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
        return { payment: existing, created: false };
      }
      if (isUniqueViolationOn(err, ['id'])) throw new HttpError(403, 'FORBIDDEN', 'clientUuid is already used by another record');
    }
    throw err;
  }
}

/** Correction by the recording user, on the same company-local day only. Fully audited. */
export async function updatePayment(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'payments.create');
  const input = parse(paymentUpdateSchema, body);
  const current = await prisma.payment.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, 'NOT_FOUND', 'Payment not found');
  if (current.userId !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'Only the person who recorded this payment can correct it');
  const tz = await companyTimezone();
  if (localDateKey(current.createdAt, tz) !== localDateKey(new Date(), tz)) {
    throw new HttpError(409, 'PAYMENT_EDIT_WINDOW_CLOSED', 'Payments can only be corrected on the day they were recorded');
  }
  return runTx(async (tx) => {
    await lockRow(tx, 'Invoice', current.invoiceId);
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: current.invoiceId }, include: { order: true } });
    const fresh = await tx.payment.findUniqueOrThrow({ where: { id } });
    const newAmount = input.amountCentimes ?? fresh.amountCentimes;
    const others = await tx.payment.aggregate({
      where: { invoiceId: fresh.invoiceId, id: { not: id } },
      _sum: { amountCentimes: true },
    });
    const otherPaid = others._sum.amountCentimes ?? 0;
    if (otherPaid + newAmount > invoice.order.totalCentimes) {
      throw new HttpError(409, 'OVERPAYMENT', 'Amount exceeds the remaining balance', {
        balanceCentimes: invoice.order.totalCentimes - otherPaid,
      });
    }
    const updated = await tx.payment.update({
      where: { id },
      data: {
        amountCentimes: newAmount,
        method: input.method ?? fresh.method,
        ...(input.note !== undefined ? { note: input.note } : {}),
      },
      include: paymentInclude,
    });
    const before = { amountCentimes: fresh.amountCentimes, method: fresh.method, note: fresh.note };
    const after = { amountCentimes: updated.amountCentimes, method: updated.method, note: updated.note };
    await tx.paymentAudit.create({
      data: { paymentId: id, action: 'correct', before: JSON.stringify(before), after: JSON.stringify(after), actorId: actor.id },
    });
    await audit(tx, actor.id, 'payment', id, 'correct', before, after);
    return updated;
  });
}

export async function listPayments(actor: Actor, query: unknown): Promise<Page<unknown>> {
  authorize(actor, 'payments.read');
  const q = parse(listSchema, query);
  const tz = await companyTimezone();
  const filters: Prisma.PaymentWhereInput[] = [paymentScopeWhere(actor)];
  if (q.invoiceId) filters.push({ invoiceId: q.invoiceId });
  if (q.marketId) filters.push({ invoice: { order: { marketId: q.marketId } } });
  if (q.userId && can(actor, 'payments.readAll')) filters.push({ userId: q.userId });
  if (q.method) filters.push({ method: q.method });
  if (q.from || q.to) {
    filters.push({
      paidAt: {
        ...(q.from ? { gte: parseDateish(q.from, tz) } : {}),
        ...(q.to ? { lt: parseDateish(q.to, tz, true) } : {}),
      },
    });
  }
  const where: Prisma.PaymentWhereInput = { AND: filters };
  const [items, total, sum] = await Promise.all([
    prisma.payment.findMany({ where, include: paymentInclude, orderBy: { paidAt: 'desc' }, ...pageArgs(q) }),
    prisma.payment.count({ where }),
    prisma.payment.aggregate({ where, _sum: { amountCentimes: true } }),
  ]);
  return Object.assign({ items, total, page: q.page, pageSize: q.pageSize }, { totalAmountCentimes: sum._sum.amountCentimes ?? 0 });
}

export async function getPayment(actor: Actor, id: string) {
  authorize(actor, 'payments.read');
  const p = await prisma.payment.findFirst({ where: { AND: [{ id }, paymentScopeWhere(actor)] }, include: paymentInclude });
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Payment not found');
  return p;
}

/**
 * What a printed payment receipt needs: company, market, invoice and the invoice balance
 * just before and just after this payment (payments ordered by paidAt, then id). Amounts
 * are the current ones: a receipt reprinted after a same-day correction shows the
 * corrected amount and says it was corrected.
 */
export async function getPaymentReceipt(actor: Actor, id: string) {
  const p = await getPayment(actor, id);
  const [company, invoice, earlier, corrections] = await Promise.all([
    getCompanySettings(),
    prisma.invoice.findUniqueOrThrow({
      where: { id: p.invoiceId },
      select: {
        id: true,
        invoiceNumber: true,
        issuedAt: true,
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalCentimes: true,
            market: { select: { id: true, name: true, ownerName: true, phone: true, address: true, wilaya: true, municipality: true } },
          },
        },
      },
    }),
    prisma.payment.aggregate({
      where: { invoiceId: p.invoiceId, OR: [{ paidAt: { lt: p.paidAt } }, { paidAt: p.paidAt, id: { lt: p.id } }] },
      _sum: { amountCentimes: true },
    }),
    prisma.paymentAudit.count({ where: { paymentId: p.id, action: 'correct' } }),
  ]);
  const { market, ...order } = invoice.order;
  const balanceBefore = order.totalCentimes - (earlier._sum.amountCentimes ?? 0);
  return {
    company: { name: company.name, address: company.address, phone: company.phone },
    payment: { id: p.id, amountCentimes: p.amountCentimes, method: p.method, note: p.note, paidAt: p.paidAt, recordedBy: p.user },
    invoice: { id: invoice.id, invoiceNumber: invoice.invoiceNumber, issuedAt: invoice.issuedAt },
    order,
    market,
    balanceBeforeCentimes: balanceBefore,
    balanceAfterCentimes: balanceBefore - p.amountCentimes,
    corrected: corrections > 0,
  };
}

export async function getPaymentAudits(actor: Actor, id: string) {
  authorize(actor, 'payments.read');
  const p = await prisma.payment.findFirst({ where: { AND: [{ id }, paymentScopeWhere(actor)] } });
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Payment not found');
  return prisma.paymentAudit.findMany({
    where: { paymentId: id },
    include: { actor: { select: userSummarySelect } },
    orderBy: { createdAt: 'asc' },
  });
}
