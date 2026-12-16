import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { HttpError } from '../lib/errors';
import { logger } from '../lib/logger';
import { safeJsonParse } from '../lib/normalize';
import { sha256 } from '../lib/password';
import { authorize, can, type Actor } from '../lib/permissions';
import { isPrismaCode } from '../lib/prismaErrors';
import { parse, zId, zUploadPath, zUuid } from '../lib/validate';
import * as markets from './marketService';
import * as orders from './orderService';
import * as payments from './paymentService';
import * as products from './productService';
import * as visits from './visitService';
import { userSummarySelect } from './dto';

/**
 * Offline sync. Every operation type maps onto the SAME service function the REST
 * route uses, so validation, authorisation and business rules are identical.
 * SyncOperation (unique clientOpId) makes every push idempotent.
 */

export type OpStatus = 'applied' | 'duplicate' | 'rejected' | 'conflict';

export interface OpResult {
  clientOpId: string;
  status: OpStatus;
  serverId?: string;
  error?: { code: string; message: string; details?: unknown; retryable?: boolean };
}

type Handler = (actor: Actor, payload: unknown) => Promise<{ serverId?: string }>;

const withId = <T extends z.ZodRawShape>(shape: T) => z.object({ id: zId, ...shape }).passthrough();
const idOnly = (payload: unknown) => parse(z.object({ id: zId }).passthrough(), payload);
function splitId(payload: unknown): { id: string; rest: Record<string, unknown> } {
  const { id, ...rest } = idOnly(payload);
  return { id, rest };
}

const HANDLERS: Record<string, Handler> = {
  'market.create': async (a, p) => ({ serverId: (await markets.createMarket(a, p)).market.id }),
  'market.update': async (a, p) => {
    const { id, rest } = splitId(p);
    return { serverId: (await markets.updateMarket(a, id, rest)).id };
  },
  'market_note.create': async (a, p) => {
    const { marketId, ...rest } = parse(z.object({ marketId: zId }).passthrough(), p);
    return { serverId: (await markets.createNote(a, marketId, rest)).note.id };
  },
  'market_note.update': async (a, p) => {
    const { id, rest } = splitId(p);
    return { serverId: (await markets.updateNote(a, id, rest)).id };
  },
  'market_note.delete': async (a, p) => {
    const { id } = idOnly(p);
    await markets.deleteNote(a, id);
    return { serverId: id };
  },
  'visit.checkin': async (a, p) => ({ serverId: (await visits.checkIn(a, p)).visit.id }),
  'visit.checkout': async (a, p) => {
    const { id, rest } = splitId(p);
    return { serverId: (await visits.checkOut(a, id, rest)).id };
  },
  'visit.cancel': async (a, p) => {
    const { id, rest } = splitId(p);
    return { serverId: (await visits.cancelVisit(a, id, rest)).id };
  },
  'order.create': async (a, p) => ({ serverId: (await orders.createOrder(a, p)).order.id }),
  'order.update': async (a, p) => {
    // Offline edits MUST carry the version they were based on.
    parse(withId({ expectedVersion: z.number().int().min(1) }), p);
    const { id, rest } = splitId(p);
    return { serverId: (await orders.updateOrder(a, id, rest)).id };
  },
  'order.submit': async (a, p) => {
    const { id, rest } = splitId(p);
    return { serverId: (await orders.submitOrder(a, id, rest)).id };
  },
  'order.cancel': async (a, p) => {
    const { id, rest } = splitId(p);
    return { serverId: (await orders.cancelOrder(a, id, rest)).id };
  },
  'payment.create': async (a, p) => ({ serverId: (await payments.createPayment(a, p)).payment.id }),
  'payment.correct': async (a, p) => {
    const { id, rest } = splitId(p);
    return { serverId: (await payments.updatePayment(a, id, rest)).id };
  },
  'product.photo': async (a, p) => {
    const input = parse(z.object({ productId: zId, imagePath: zUploadPath }), p);
    return { serverId: (await products.setProductPhoto(a, input.productId, input.imagePath)).id };
  },
};

export const SYNC_OP_TYPES = Object.keys(HANDLERS);

const opSchema = z.object({
  clientOpId: zUuid,
  type: z.string().trim().min(1).max(40),
  payload: z.unknown(),
  clientTs: z.string().datetime({ offset: true }).optional(),
});

const pushSchema = z.object({ ops: z.array(opSchema).min(1).max(100) });

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

function replay(
  existing: { userId: string; payloadHash: string; resultStatus: string; resultJson: string },
  actor: Actor,
  clientOpId: string,
  payloadHash: string,
): OpResult {
  if (existing.userId !== actor.id) {
    return { clientOpId, status: 'rejected', error: { code: 'FORBIDDEN', message: 'Operation id belongs to another account' } };
  }
  if (existing.payloadHash !== payloadHash) {
    return { clientOpId, status: 'rejected', error: { code: 'OP_ID_REUSED', message: 'Operation id was already used for different content' } };
  }
  const stored = safeJsonParse<Pick<OpResult, 'serverId' | 'error'>>(existing.resultJson, {});
  if (existing.resultStatus === 'applied') return { clientOpId, status: 'duplicate', serverId: stored.serverId };
  return { clientOpId, status: existing.resultStatus as OpStatus, ...(stored.error ? { error: stored.error } : {}) };
}

async function processOp(actor: Actor, op: z.infer<typeof opSchema>): Promise<OpResult> {
  const payloadHash = sha256(stableStringify({ type: op.type, payload: op.payload ?? null }));
  const existing = await prisma.syncOperation.findUnique({ where: { clientUuid: op.clientOpId } });
  if (existing) return replay(existing, actor, op.clientOpId, payloadHash);

  let result: OpResult;
  const handler = HANDLERS[op.type];
  if (!handler) {
    result = { clientOpId: op.clientOpId, status: 'rejected', error: { code: 'UNKNOWN_OP_TYPE', message: `Unknown operation type ${op.type}` } };
  } else {
    try {
      const { serverId } = await handler(actor, op.payload ?? {});
      result = { clientOpId: op.clientOpId, status: 'applied', ...(serverId ? { serverId } : {}) };
    } catch (err) {
      if (err instanceof HttpError) {
        result = {
          clientOpId: op.clientOpId,
          status: err.code === 'VERSION_CONFLICT' ? 'conflict' : 'rejected',
          error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) },
        };
      } else {
        // Transient / unexpected: NOT recorded, so the client can retry the same op later.
        logger.error('sync op failed', { type: op.type, error: err instanceof Error ? err.message : String(err) });
        return { clientOpId: op.clientOpId, status: 'rejected', error: { code: 'INTERNAL', message: 'Temporary server error', retryable: true } };
      }
    }
  }
  try {
    await prisma.syncOperation.create({
      data: {
        clientUuid: op.clientOpId,
        userId: actor.id,
        opType: op.type,
        payloadHash,
        resultStatus: result.status,
        resultJson: JSON.stringify({ serverId: result.serverId, error: result.error }),
      },
    });
  } catch (err) {
    if (isPrismaCode(err, 'P2002')) {
      const raced = await prisma.syncOperation.findUnique({ where: { clientUuid: op.clientOpId } });
      if (raced) return replay(raced, actor, op.clientOpId, payloadHash);
    }
    throw err;
  }
  return result;
}

/** Applies operations in order; each one is independent (a rejection does not stop the batch). */
export async function push(actor: Actor, body: unknown) {
  authorize(actor, 'sync.use');
  const { ops } = parse(pushSchema, body);
  const results: OpResult[] = [];
  for (const op of ops) results.push(await processOp(actor, op));
  return { results, serverTime: new Date().toISOString() };
}

// ── pull: delta by updatedAt with keyset cursors ─────────────────────────────

export const PULL_ENTITIES = [
  'markets',
  'notes',
  'visits',
  'products',
  'categories',
  'market_prices',
  'orders',
  'invoices',
  'payments',
] as const;
type Entity = (typeof PULL_ENTITIES)[number];

/** Re-read window that covers transactions committed after a previous pull started. */
const LOOKBACK_MS = 60_000;

const pullSchema = z.object({
  entities: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : [...PULL_ENTITIES]))
    .pipe(z.array(z.enum(PULL_ENTITIES)).min(1)),
  since: z.string().datetime({ offset: true }).optional(),
  cursors: z.string().max(4000).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

interface Cursor {
  ts: string;
  id: string;
}

function keyset(c: Cursor) {
  const ts = new Date(c.ts);
  return { OR: [{ updatedAt: { gt: ts } }, { updatedAt: ts, id: { gt: c.id } }] };
}

const ORDER_BY = [{ updatedAt: 'asc' as const }, { id: 'asc' as const }];

async function pullEntity(actor: Actor, entity: Entity, c: Cursor, take: number): Promise<{ id: string; updatedAt: Date }[]> {
  const ks = keyset(c);
  switch (entity) {
    case 'markets': {
      const rows = await prisma.market.findMany({ where: ks, orderBy: ORDER_BY, take });
      const archived = can(actor, 'markets.readArchived');
      return rows.map((m) => {
        if (!m.isActive && !archived) return { id: m.id, isActive: false, updatedAt: m.updatedAt, deleted: true };
        return markets.marketDto(m);
      });
    }
    case 'notes': {
      const rows = await prisma.marketNote.findMany({
        where: ks,
        orderBy: ORDER_BY,
        take,
        include: { author: { select: userSummarySelect }, editedBy: { select: userSummarySelect } },
      });
      return rows.map((n) => (n.deletedAt ? { id: n.id, marketId: n.marketId, deletedAt: n.deletedAt, updatedAt: n.updatedAt, deleted: true } : n));
    }
    case 'visits': {
      if (!can(actor, 'visits.read')) return [];
      const where: Prisma.VisitWhereInput = can(actor, 'visits.readAll') ? ks : { AND: [ks, { employeeId: actor.id }] };
      return prisma.visit.findMany({ where, orderBy: ORDER_BY, take, include: visits.visitInclude });
    }
    case 'products': {
      const rows = await prisma.product.findMany({
        where: ks,
        orderBy: ORDER_BY,
        take,
        include: { category: { select: { id: true, name: true } } },
      });
      const includeStock = can(actor, 'products.readStock');
      const stock = includeStock ? await products.stockInfoFor(prisma, rows.map((r) => r.id)) : undefined;
      return rows.map((p) => products.productDto(p, { includeStock, stock: stock?.get(p.id) }));
    }
    case 'categories':
      return prisma.productCategory.findMany({ where: ks, orderBy: ORDER_BY, take });
    case 'market_prices':
      return prisma.marketPriceAdjustment.findMany({ where: ks, orderBy: ORDER_BY, take });
    case 'orders': {
      const where: Prisma.OrderWhereInput = can(actor, 'orders.readAll') ? ks : { AND: [ks, { employeeId: actor.id }] };
      return prisma.order.findMany({
        where,
        orderBy: ORDER_BY,
        take,
        include: {
          items: { include: { product: { select: { id: true, name: true } } } },
          market: { select: { id: true, name: true } },
          employee: { select: userSummarySelect },
          invoice: { select: { id: true, invoiceNumber: true } },
        },
      });
    }
    case 'invoices': {
      const where: Prisma.InvoiceWhereInput = can(actor, 'orders.readAll') ? ks : { AND: [ks, { order: { employeeId: actor.id } }] };
      const rows = await prisma.invoice.findMany({ where, orderBy: ORDER_BY, take });
      return rows.map((i) => ({ ...i, snapshot: safeJsonParse(i.snapshot, null) }));
    }
    case 'payments': {
      if (!can(actor, 'payments.read')) return [];
      return prisma.payment.findMany({
        where: { AND: [ks, payments.paymentScopeWhere(actor)] },
        orderBy: ORDER_BY,
        take,
      });
    }
  }
}

export async function pull(actor: Actor, query: unknown) {
  authorize(actor, 'sync.use');
  const q = parse(pullSchema, query);
  const serverTime = new Date();
  let cursors: Partial<Record<Entity, Cursor>> = {};
  if (q.cursors) {
    try {
      cursors = JSON.parse(Buffer.from(q.cursors, 'base64url').toString('utf8'));
    } catch {
      throw new HttpError(400, 'INVALID_CURSOR', 'Invalid cursors parameter');
    }
  }
  const start: Cursor = {
    ts: new Date(q.since ? new Date(q.since).getTime() - LOOKBACK_MS : 0).toISOString(),
    id: '',
  };
  const entities: Record<string, { rows: unknown[]; hasMore: boolean }> = {};
  const next: Partial<Record<Entity, Cursor>> = {};
  let hasMore = false;
  for (const entity of q.entities) {
    const c = cursors[entity] ?? start;
    const rows = await pullEntity(actor, entity, c, q.limit + 1);
    const more = rows.length > q.limit;
    const page = more ? rows.slice(0, q.limit) : rows;
    const last = page[page.length - 1] as { id: string; updatedAt: Date } | undefined;
    next[entity] = last ? { ts: new Date(last.updatedAt).toISOString(), id: last.id } : c;
    entities[entity] = { rows: page, hasMore: more };
    hasMore ||= more;
  }
  return {
    serverTime: serverTime.toISOString(),
    entities,
    hasMore,
    cursors: Buffer.from(JSON.stringify(next), 'utf8').toString('base64url'),
  };
}

export async function status(actor: Actor) {
  authorize(actor, 'sync.use');
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [counts, recentProblems] = await Promise.all([
    prisma.syncOperation.groupBy({
      by: ['resultStatus'],
      where: { userId: actor.id, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.syncOperation.findMany({
      where: { userId: actor.id, resultStatus: { in: ['rejected', 'conflict'] }, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);
  return {
    serverTime: new Date().toISOString(),
    opTypes: SYNC_OP_TYPES,
    entities: PULL_ENTITIES,
    last7Days: Object.fromEntries(counts.map((c) => [c.resultStatus, c._count._all])),
    recentProblems: recentProblems.map((p) => ({
      clientOpId: p.clientUuid,
      opType: p.opType,
      status: p.resultStatus,
      createdAt: p.createdAt,
      error: safeJsonParse<{ error?: unknown }>(p.resultJson, {}).error ?? null,
    })),
  };
}
