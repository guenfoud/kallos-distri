import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { lockRow, prisma, runTx } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { authorize, can, type Actor } from '../lib/permissions';
import { isPrismaCode, isUniqueViolationOn } from '../lib/prismaErrors';
import { addLocalDays, parseDateish, startOfLocalDay } from '../lib/time';
import { pageArgs, parse, zDateish, zId, zOptText, zPagination, zUuid, type Page } from '../lib/validate';
import { companyTimezone } from './companyService';
import { userSummarySelect } from './dto';

export const VISIT_RESULTS = ['order_placed', 'no_order', 'market_closed', 'owner_absent', 'owner_refused', 'other'] as const;
export const VISIT_STATUSES = ['open', 'completed', 'cancelled', 'auto_closed'] as const;

export const checkinSchema = z.object({
  marketId: zId,
  clientUuid: zUuid.optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export const checkoutSchema = z.object({
  result: z.enum(VISIT_RESULTS).optional(),
  notes: zOptText(2000),
});

export const cancelSchema = z.object({ reason: z.string().trim().min(1).max(500) });

export const editSchema = z
  .object({
    checkInAt: z.string().datetime({ offset: true }).optional(),
    checkOutAt: z.string().datetime({ offset: true }).nullish(),
    result: z.enum(VISIT_RESULTS).nullish(),
    notes: zOptText(2000),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to update' });

const listSchema = z.object({
  employeeId: zId.optional(),
  marketId: zId.optional(),
  status: z.enum(VISIT_STATUSES).optional(),
  from: zDateish.optional(),
  to: zDateish.optional(),
  ...zPagination,
});

export const visitInclude = {
  market: { select: { id: true, name: true, wilaya: true, municipality: true } },
  employee: { select: userSummarySelect },
  editedBy: { select: userSummarySelect },
} satisfies Prisma.VisitInclude;

function visitConflict() {
  return new HttpError(409, 'VISIT_ALREADY_OPEN', 'You already have an open visit; check out or cancel it first');
}

/**
 * Check-in. One open visit per employee, enforced three ways: a row lock on the
 * employee (PostgreSQL), a check inside the transaction, and the partial unique
 * index Visit_one_open_per_employee as the final guard. Idempotent by clientUuid.
 */
export async function checkIn(actor: Actor, body: unknown) {
  authorize(actor, 'visits.checkin');
  const input = parse(checkinSchema, body);
  if (input.clientUuid) {
    const existing = await prisma.visit.findUnique({ where: { clientUuid: input.clientUuid }, include: visitInclude });
    if (existing) {
      if (existing.employeeId !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
      return { visit: existing, created: false };
    }
  }
  const market = await prisma.market.findUnique({ where: { id: input.marketId } });
  if (!market || !market.isActive) throw new HttpError(404, 'NOT_FOUND', 'Market not found');
  try {
    const visit = await runTx(async (tx) => {
      await lockRow(tx, 'User', actor.id);
      const open = await tx.visit.findFirst({ where: { employeeId: actor.id, status: 'open' } });
      if (open) throw visitConflict();
      const v = await tx.visit.create({
        data: {
          employeeId: actor.id,
          marketId: input.marketId,
          status: 'open',
          checkInAt: new Date(),
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          // Offline check-ins keep their client id so a queued check-out can reference it.
          ...(input.clientUuid ? { id: input.clientUuid, clientUuid: input.clientUuid } : {}),
        },
        include: visitInclude,
      });
      await audit(tx, actor.id, 'visit', v.id, 'checkin', undefined, { marketId: input.marketId });
      return v;
    });
    return { visit, created: true };
  } catch (err) {
    if (isPrismaCode(err, 'P2002')) {
      if (input.clientUuid) {
        const existing = await prisma.visit.findUnique({ where: { clientUuid: input.clientUuid }, include: visitInclude });
        if (existing) {
          if (existing.employeeId === actor.id) return { visit: existing, created: false };
          throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
        }
        if (isUniqueViolationOn(err, ['id']) && !isUniqueViolationOn(err, ['employeeId', 'status'])) {
          throw new HttpError(403, 'FORBIDDEN', 'clientUuid is already used by another record');
        }
      }
      throw visitConflict();
    }
    throw err;
  }
}

async function loadOwnVisit(actor: Actor, id: string) {
  const visit = await prisma.visit.findUnique({ where: { id } });
  if (!visit || visit.employeeId !== actor.id) throw new HttpError(404, 'NOT_FOUND', 'Visit not found');
  return visit;
}

export async function checkOut(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'visits.checkin');
  const input = parse(checkoutSchema, body ?? {});
  await loadOwnVisit(actor, id);
  return runTx(async (tx) => {
    const res = await tx.visit.updateMany({
      where: { id, employeeId: actor.id, status: 'open' },
      data: {
        status: 'completed',
        checkOutAt: new Date(),
        result: input.result ?? null,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        updatedAt: new Date(),
      },
    });
    if (res.count === 0) throw new HttpError(409, 'VISIT_NOT_OPEN', 'This visit is not open');
    await audit(tx, actor.id, 'visit', id, 'checkout', undefined, { result: input.result ?? null });
    return tx.visit.findUniqueOrThrow({ where: { id }, include: visitInclude });
  });
}

export async function cancelVisit(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'visits.checkin');
  const input = parse(cancelSchema, body);
  await loadOwnVisit(actor, id);
  return runTx(async (tx) => {
    const res = await tx.visit.updateMany({
      where: { id, employeeId: actor.id, status: 'open' },
      data: { status: 'cancelled', checkOutAt: new Date(), cancelReason: input.reason, updatedAt: new Date() },
    });
    if (res.count === 0) throw new HttpError(409, 'VISIT_NOT_OPEN', 'This visit is not open');
    await audit(tx, actor.id, 'visit', id, 'cancel', undefined, { reason: input.reason });
    return tx.visit.findUniqueOrThrow({ where: { id }, include: visitInclude });
  });
}

/** CEO / Superviser correction of times and result; attributed (editedBy/At) and audited. */
export async function editVisit(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'visits.edit');
  const input = parse(editSchema, body);
  const current = await prisma.visit.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, 'NOT_FOUND', 'Visit not found');
  const checkInAt = input.checkInAt ? new Date(input.checkInAt) : current.checkInAt;
  const checkOutAt =
    input.checkOutAt === undefined ? current.checkOutAt : input.checkOutAt === null ? null : new Date(input.checkOutAt);
  if (checkOutAt && checkOutAt <= checkInAt) {
    throw new HttpError(400, 'INVALID_VISIT_TIMES', 'Check-out must be after check-in');
  }
  if (checkOutAt === null && current.status !== 'open') {
    throw new HttpError(400, 'INVALID_VISIT_TIMES', 'A closed visit needs a check-out time');
  }
  const data: Prisma.VisitUpdateInput = {
    checkInAt,
    checkOutAt,
    editedBy: { connect: { id: actor.id } },
    editedAt: new Date(),
  };
  if (input.result !== undefined) data.result = input.result;
  if (input.notes !== undefined) data.notes = input.notes;
  if (current.status === 'open' && checkOutAt) data.status = 'completed';
  return runTx(async (tx) => {
    const v = await tx.visit.update({ where: { id }, data, include: visitInclude });
    await audit(
      tx,
      actor.id,
      'visit',
      id,
      'edit',
      { checkInAt: current.checkInAt, checkOutAt: current.checkOutAt, result: current.result, status: current.status },
      { checkInAt: v.checkInAt, checkOutAt: v.checkOutAt, result: v.result, status: v.status },
    );
    return v;
  });
}

export async function listVisits(actor: Actor, query: unknown): Promise<Page<unknown>> {
  authorize(actor, 'visits.read');
  const q = parse(listSchema, query);
  const tz = await companyTimezone();
  const where: Prisma.VisitWhereInput = {};
  if (!can(actor, 'visits.readAll')) where.employeeId = actor.id;
  else if (q.employeeId) where.employeeId = q.employeeId;
  if (q.marketId) where.marketId = q.marketId;
  if (q.status) where.status = q.status;
  if (q.from || q.to) {
    where.checkInAt = {
      ...(q.from ? { gte: parseDateish(q.from, tz) } : {}),
      ...(q.to ? { lt: parseDateish(q.to, tz, true) } : {}),
    };
  }
  const [items, total] = await Promise.all([
    prisma.visit.findMany({ where, include: visitInclude, orderBy: { checkInAt: 'desc' }, ...pageArgs(q) }),
    prisma.visit.count({ where }),
  ]);
  return { items, total, page: q.page, pageSize: q.pageSize };
}

/** One visit: employees only their own (others look like 404), managers any. */
export async function getVisit(actor: Actor, id: string) {
  authorize(actor, 'visits.read');
  const v = await prisma.visit.findUnique({ where: { id }, include: visitInclude });
  if (!v || (!can(actor, 'visits.readAll') && v.employeeId !== actor.id)) {
    throw new HttpError(404, 'NOT_FOUND', 'Visit not found');
  }
  return v;
}

/** Employee: own open visit (or null). Managers: every open visit. */
export async function activeVisits(actor: Actor) {
  authorize(actor, 'visits.read');
  if (!can(actor, 'visits.readAll')) {
    const visit = await prisma.visit.findFirst({ where: { employeeId: actor.id, status: 'open' }, include: visitInclude });
    return { visit, visits: visit ? [visit] : [] };
  }
  const visits = await prisma.visit.findMany({
    where: { status: 'open' },
    include: visitInclude,
    orderBy: { checkInAt: 'asc' },
  });
  return { visit: null, visits };
}

/**
 * Closes every visit still open after the company-local midnight that ended its day.
 * checkOutAt is set to that midnight. Safe to run repeatedly (scheduler runs every minute).
 */
export async function autoCloseVisits(now: Date = new Date()): Promise<number> {
  const tz = await companyTimezone();
  const todayStart = startOfLocalDay(now, tz);
  const stale = await prisma.visit.findMany({
    where: { status: 'open', checkInAt: { lt: todayStart } },
    select: { id: true, checkInAt: true },
  });
  let closed = 0;
  for (const v of stale) {
    const midnight = addLocalDays(startOfLocalDay(v.checkInAt, tz), 1, tz);
    const res = await prisma.visit.updateMany({
      where: { id: v.id, status: 'open' },
      data: { status: 'auto_closed', checkOutAt: midnight, updatedAt: new Date() },
    });
    if (res.count > 0) {
      closed++;
      await audit(prisma, null, 'visit', v.id, 'auto_close', undefined, { checkOutAt: midnight });
    }
  }
  return closed;
}
