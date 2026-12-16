import crypto from 'node:crypto';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { icontains, prisma } from '../db';
import { HttpError } from '../lib/errors';
import { authorize, can, type Actor } from '../lib/permissions';
import { parseDateish } from '../lib/time';
import { pageArgs, parse, zDateish, zId, zPagination, zUuid, type Page } from '../lib/validate';
import { config } from '../config';
import { companyTimezone } from './companyService';
import { preferencesDto, userSummarySelect } from './dto';

// ── activity feed ────────────────────────────────────────────────────────────

/** Entity types a superviser may see (no money, stock or prices). */
const SUPERVISER_ENTITIES = ['user', 'market', 'market_note', 'visit'];

const activitySchema = z.object({
  entityType: z.string().trim().max(40).optional(),
  entityId: zId.optional(),
  actorId: zId.optional(),
  from: zDateish.optional(),
  to: zDateish.optional(),
  ...zPagination,
});

export async function listActivity(actor: Actor, query: unknown): Promise<Page<unknown>> {
  authorize(actor, 'activity.read');
  const q = parse(activitySchema, query);
  const tz = await companyTimezone();
  const filters: Prisma.AuditEventWhereInput[] = [];
  if (!can(actor, 'activity.readAll')) filters.push({ entityType: { in: SUPERVISER_ENTITIES } });
  if (q.entityType) filters.push({ entityType: q.entityType });
  if (q.entityId) filters.push({ entityId: q.entityId });
  if (q.actorId) filters.push({ actorId: q.actorId });
  if (q.from || q.to) {
    filters.push({
      createdAt: {
        ...(q.from ? { gte: parseDateish(q.from, tz) } : {}),
        ...(q.to ? { lt: parseDateish(q.to, tz, true) } : {}),
      },
    });
  }
  const where: Prisma.AuditEventWhereInput = { AND: filters };
  const [items, total] = await Promise.all([
    prisma.auditEvent.findMany({
      where,
      include: { actor: { select: userSummarySelect } },
      orderBy: { createdAt: 'desc' },
      ...pageArgs(q),
    }),
    prisma.auditEvent.count({ where }),
  ]);
  return {
    items: items.map((e) => ({
      ...e,
      before: e.before ? JSON.parse(e.before) : null,
      after: e.after ? JSON.parse(e.after) : null,
    })),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

// ── global search (role-filtered) ────────────────────────────────────────────

const searchSchema = z.object({ q: z.string().trim().min(2).max(100) });

export async function globalSearch(actor: Actor, query: unknown) {
  authorize(actor, 'search.use');
  const { q } = parse(searchSchema, query);
  const take = 8;
  const marketWhere: Prisma.MarketWhereInput = {
    AND: [
      can(actor, 'markets.readArchived') ? {} : { isActive: true },
      { OR: [{ name: icontains(q) }, { ownerName: icontains(q) }, { phone: icontains(q) }, { municipality: icontains(q) }] },
    ],
  };
  const orderWhere: Prisma.OrderWhereInput = {
    AND: [
      can(actor, 'orders.readAll') ? {} : { employeeId: actor.id },
      { OR: [{ orderNumber: { contains: q.toUpperCase() } }, { market: { name: icontains(q) } }] },
    ],
  };
  const [markets, products, orders, users] = await Promise.all([
    prisma.market.findMany({
      where: marketWhere,
      select: { id: true, name: true, municipality: true, wilaya: true, isActive: true },
      take,
      orderBy: { name: 'asc' },
    }),
    prisma.product.findMany({
      where: { isActive: true, OR: [{ name: icontains(q) }, { brand: icontains(q) }] },
      select: { id: true, name: true, brand: true, imagePath: true },
      take,
      orderBy: { name: 'asc' },
    }),
    can(actor, 'orders.read')
      ? prisma.order.findMany({
          where: orderWhere,
          select: { id: true, orderNumber: true, status: true, createdAt: true, market: { select: { id: true, name: true } } },
          take,
          orderBy: { createdAt: 'desc' },
        })
      : Promise.resolve([]),
    can(actor, 'users.read')
      ? prisma.user.findMany({
          where: {
            AND: [
              actor.role === 'ceo' ? {} : { role: 'employee' },
              { OR: [{ username: icontains(q) }, { displayName: icontains(q) }, { phone: icontains(q) }] },
            ],
          },
          select: { id: true, username: true, displayName: true, role: true, isActive: true },
          take,
        })
      : Promise.resolve([]),
  ]);
  return { markets, products, orders, users };
}

// ── live location sharing (latest fix only, no history) ──────────────────────

const startSchema = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  accuracy: z.number().min(0).max(100_000).optional(),
});

const updateSchema = z
  .object({
    sessionId: zUuid,
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    accuracy: z.number().min(0).max(100_000).optional(),
    status: z.enum(['live', 'unavailable']).default('live'),
  })
  .refine((v) => v.status === 'unavailable' || (v.lat !== undefined && v.lng !== undefined), {
    message: 'lat and lng are required when status is live',
    path: ['lat'],
  });

const stopSchema = z.object({ sessionId: zUuid.optional() });

const STALE_AFTER_MS = 2 * 60_000;

function locationDto<T extends { status: string; lat: number | null; lng: number | null; accuracy: number | null; updatedAt: Date }>(
  row: T,
) {
  const stale = Date.now() - row.updatedAt.getTime() > STALE_AFTER_MS;
  if (row.status !== 'live') {
    const { lat: _a, lng: _b, accuracy: _c, ...rest } = row;
    return { ...rest, stale };
  }
  return { ...row, stale };
}

export async function startLocation(actor: Actor, body: unknown) {
  authorize(actor, 'locations.share');
  const input = parse(startSchema, body ?? {});
  const sessionId = crypto.randomUUID();
  const hasFix = input.lat !== undefined && input.lng !== undefined;
  const data = {
    sessionId,
    lat: hasFix ? input.lat! : null,
    lng: hasFix ? input.lng! : null,
    accuracy: input.accuracy ?? null,
    status: hasFix ? 'live' : 'unavailable',
    startedAt: new Date(),
  };
  const row = await prisma.employeeLocation.upsert({
    where: { userId: actor.id },
    create: { userId: actor.id, ...data },
    update: data,
  });
  return { sessionId, location: locationDto(row) };
}

export async function updateLocation(actor: Actor, body: unknown) {
  authorize(actor, 'locations.share');
  const input = parse(updateSchema, body);
  const row = await prisma.employeeLocation.findUnique({ where: { userId: actor.id } });
  if (!row || row.sessionId !== input.sessionId) {
    throw new HttpError(409, 'LOCATION_SESSION_MISMATCH', 'Location sharing session is not active; start it again');
  }
  const elapsed = Date.now() - row.updatedAt.getTime();
  const minMs = config.locationMinIntervalSec * 1000;
  if (elapsed < minMs) {
    throw new HttpError(429, 'LOCATION_THROTTLED', `Send at most one update every ${config.locationMinIntervalSec} s`, {
      retryAfterSec: Math.ceil((minMs - elapsed) / 1000),
    });
  }
  const live = input.status === 'live';
  const updated = await prisma.employeeLocation.updateMany({
    where: { userId: actor.id, sessionId: input.sessionId },
    data: {
      status: input.status,
      lat: live ? input.lat! : null,
      lng: live ? input.lng! : null,
      accuracy: live ? (input.accuracy ?? null) : null,
      updatedAt: new Date(),
    },
  });
  if (updated.count === 0) throw new HttpError(409, 'LOCATION_SESSION_MISMATCH', 'Location sharing session is not active');
  const fresh = await prisma.employeeLocation.findUniqueOrThrow({ where: { userId: actor.id } });
  return locationDto(fresh);
}

/** Stopping deletes the row: no location is retained once sharing ends. */
export async function stopLocation(actor: Actor, body: unknown) {
  authorize(actor, 'locations.share');
  const input = parse(stopSchema, body ?? {});
  await prisma.employeeLocation.deleteMany({
    where: { userId: actor.id, ...(input.sessionId ? { sessionId: input.sessionId } : {}) },
  });
}

export async function myLocation(actor: Actor) {
  authorize(actor, 'locations.share');
  const row = await prisma.employeeLocation.findUnique({ where: { userId: actor.id } });
  return row ? locationDto(row) : null;
}

export async function listLocations(actor: Actor) {
  authorize(actor, 'locations.readAll');
  const rows = await prisma.employeeLocation.findMany({
    include: { user: { select: userSummarySelect } },
    orderBy: { updatedAt: 'desc' },
  });
  return rows.map((r) => locationDto(r));
}

// ── per-user settings ────────────────────────────────────────────────────────

const zKeyList = z.array(z.string().trim().min(1).max(40)).max(40);

const prefsSchema = z.object({
  language: z.enum(['en', 'fr', 'ar']).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  navOrder: zKeyList.optional(),
  favorites: zKeyList.optional(),
});

export async function getMyPreferences(actor: Actor) {
  return preferencesDto(await prisma.userPreference.findUnique({ where: { userId: actor.id } }));
}

export async function updateMyPreferences(actor: Actor, body: unknown) {
  const input = parse(prefsSchema, body);
  const data = {
    ...(input.language ? { language: input.language } : {}),
    ...(input.theme ? { theme: input.theme } : {}),
    ...(input.navOrder ? { navOrder: JSON.stringify(input.navOrder) } : {}),
    ...(input.favorites ? { favorites: JSON.stringify(input.favorites) } : {}),
  };
  const row = await prisma.userPreference.upsert({
    where: { userId: actor.id },
    create: { userId: actor.id, ...data },
    update: data,
  });
  return preferencesDto(row);
}
