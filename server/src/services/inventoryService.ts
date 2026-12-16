import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, runTx, type Tx } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { authorize, type Actor } from '../lib/permissions';
import { isPrismaCode, isUniqueViolationOn } from '../lib/prismaErrors';
import { parseDateish } from '../lib/time';
import { pageArgs, parse, zDateish, zId, zPagination, zUuid, type Page } from '../lib/validate';
import { companyTimezone } from './companyService';
import { userSummarySelect } from './dto';
import { stockInfoFor } from './productService';

export const MOVEMENT_TYPES = [
  'in_manual',
  'in_production',
  'out_delivery',
  'deduction',
  'damaged',
  'missing',
  'correction',
  'return_adjustment',
  'expiry_writeoff',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

const POSITIVE_ONLY: MovementType[] = ['in_manual', 'in_production'];
const NEGATIVE_ONLY: MovementType[] = ['out_delivery', 'deduction', 'damaged', 'missing', 'expiry_writeoff'];

export const movementSchema = z.object({
  productId: zId,
  batchId: zId.nullish(),
  qty: z
    .number()
    .int()
    .refine((v) => v !== 0, 'qty must not be zero')
    .refine((v) => Math.abs(v) <= 10_000_000, 'qty too large'),
  type: z.enum(MOVEMENT_TYPES),
  reason: z.string().trim().max(500).nullish(),
  orderId: zId.nullish(),
  clientUuid: zUuid.optional(),
});

const movementListSchema = z.object({
  productId: zId.optional(),
  batchId: zId.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  from: zDateish.optional(),
  to: zDateish.optional(),
  ...zPagination,
});

const expiringSchema = z.object({ days: z.coerce.number().int().min(0).max(3650).default(30) });

function insufficient(details: unknown) {
  return new HttpError(409, 'INSUFFICIENT_STOCK', 'Not enough stock for this operation', details);
}

/**
 * Applies a signed delta to the cached StockLevel for (product, batch) inside `tx`.
 * Atomic increment first, then the resulting balance is checked; a negative balance
 * throws INSUFFICIENT_STOCK, which rolls back the whole transaction.
 */
async function applyLevelDelta(tx: Tx, productId: string, batchId: string | null, delta: number): Promise<number> {
  const res = await tx.stockLevel.updateMany({
    where: { productId, batchId },
    data: { qtyOnHand: { increment: delta }, updatedAt: new Date() },
  });
  if (res.count === 0) {
    if (delta < 0) throw insufficient({ productId, batchId, available: 0, requested: -delta });
    await tx.stockLevel.create({ data: { productId, batchId, qtyOnHand: delta } });
    return delta;
  }
  const level = await tx.stockLevel.findFirst({ where: { productId, batchId } });
  const balance = level?.qtyOnHand ?? 0;
  if (balance < 0) throw insufficient({ productId, batchId, available: balance - delta, requested: -delta });
  return balance;
}

/**
 * Records a stock movement (append-only ledger) and updates StockLevel in the SAME
 * transaction. Reason is required for every deduction and for corrections.
 * Idempotent by clientUuid.
 */
export async function createMovement(actor: Actor, body: unknown) {
  authorize(actor, 'inventory.write');
  const input = parse(movementSchema, body);
  if (POSITIVE_ONLY.includes(input.type) && input.qty < 0) {
    throw new HttpError(400, 'INVALID_MOVEMENT_SIGN', `${input.type} requires a positive quantity`);
  }
  if (NEGATIVE_ONLY.includes(input.type) && input.qty > 0) {
    throw new HttpError(400, 'INVALID_MOVEMENT_SIGN', `${input.type} requires a negative quantity`);
  }
  const reason = input.reason?.trim() || null;
  if ((input.qty < 0 || input.type === 'correction' || input.type === 'return_adjustment') && !reason) {
    throw new HttpError(400, 'REASON_REQUIRED', 'A reason is required for deductions and adjustments');
  }
  if (input.clientUuid) {
    const existing = await prisma.stockMovement.findUnique({ where: { clientUuid: input.clientUuid } });
    if (existing) {
      if (existing.userId !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
      return { movement: existing, created: false };
    }
  }
  const product = await prisma.product.findUnique({ where: { id: input.productId } });
  if (!product) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  if (input.batchId) {
    const batch = await prisma.productBatch.findUnique({ where: { id: input.batchId } });
    if (!batch || batch.productId !== input.productId) throw new HttpError(400, 'INVALID_BATCH', 'Batch does not belong to this product');
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const movement = await runTx(async (tx) => {
        const balanceAfter = await applyLevelDelta(tx, input.productId, input.batchId ?? null, input.qty);
        const m = await tx.stockMovement.create({
          data: {
            productId: input.productId,
            batchId: input.batchId ?? null,
            qty: input.qty,
            type: input.type,
            reason,
            balanceAfter,
            orderId: input.orderId ?? null,
            userId: actor.id,
            ...(input.clientUuid ? { clientUuid: input.clientUuid } : {}),
          },
        });
        await audit(tx, actor.id, 'stock_movement', m.id, input.type, undefined, {
          productId: m.productId,
          batchId: m.batchId,
          qty: m.qty,
          balanceAfter,
          reason,
        });
        return m;
      });
      return { movement, created: true };
    } catch (err) {
      if (input.clientUuid && isUniqueViolationOn(err, ['clientUuid'])) {
        const existing = await prisma.stockMovement.findUnique({ where: { clientUuid: input.clientUuid } });
        if (existing && existing.userId === actor.id) return { movement: existing, created: false };
      }
      // Two transactions created the same (product, batch) level concurrently: retry once it exists.
      if (isPrismaCode(err, 'P2002') && attempt < 3) continue;
      throw err;
    }
  }
}

/** Per-product totals for active products (CEO / Stocker). */
export async function inventorySummary(actor: Actor) {
  authorize(actor, 'inventory.read');
  const products = await prisma.product.findMany({
    where: { isActive: true },
    include: { category: { select: { id: true, name: true } } },
    orderBy: { name: 'asc' },
  });
  const stock = await stockInfoFor(prisma, products.map((p) => p.id));
  return products.map((p) => {
    const s = stock.get(p.id)!;
    return {
      productId: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      qtyOnHand: s.qtyOnHand,
      lowStockThreshold: p.lowStockThreshold,
      lowStock: p.lowStockThreshold != null && s.qtyOnHand <= p.lowStockThreshold,
      nearestExpiry: s.batches.find((b) => b.qtyOnHand > 0)?.expiryDate ?? null,
    };
  });
}

export async function stockLevels(actor: Actor) {
  authorize(actor, 'inventory.read');
  return prisma.stockLevel.findMany({
    include: {
      product: { select: { id: true, name: true, brand: true } },
      batch: { select: { id: true, code: true, expiryDate: true } },
    },
    orderBy: [{ product: { name: 'asc' } }],
  });
}

export async function listMovements(actor: Actor, query: unknown): Promise<Page<unknown>> {
  authorize(actor, 'inventory.read');
  const q = parse(movementListSchema, query);
  const tz = await companyTimezone();
  const where: Prisma.StockMovementWhereInput = {};
  if (q.productId) where.productId = q.productId;
  if (q.batchId) where.batchId = q.batchId;
  if (q.type) where.type = q.type;
  if (q.from || q.to) {
    where.createdAt = {
      ...(q.from ? { gte: parseDateish(q.from, tz) } : {}),
      ...(q.to ? { lt: parseDateish(q.to, tz, true) } : {}),
    };
  }
  const [items, total] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      include: {
        product: { select: { id: true, name: true } },
        batch: { select: { id: true, code: true, expiryDate: true } },
        user: { select: userSummarySelect },
      },
      orderBy: { createdAt: 'desc' },
      ...pageArgs(q),
    }),
    prisma.stockMovement.count({ where }),
  ]);
  return { items, total, page: q.page, pageSize: q.pageSize };
}

/** Batches expiring within N days that still hold stock. */
export async function expiringBatches(actor: Actor, query: unknown) {
  authorize(actor, 'inventory.read');
  const { days } = parse(expiringSchema, query);
  const limit = new Date(Date.now() + days * 86_400_000);
  const batches = await prisma.productBatch.findMany({
    where: { expiryDate: { lte: limit } },
    include: { product: { select: { id: true, name: true, brand: true } }, stockLevels: true },
    orderBy: { expiryDate: 'asc' },
  });
  return batches
    .map(({ stockLevels, ...b }) => ({
      ...b,
      qtyOnHand: stockLevels.reduce((s, l) => s + l.qtyOnHand, 0),
      expired: b.expiryDate.getTime() <= Date.now(),
    }))
    .filter((b) => b.qtyOnHand > 0);
}

/** Total on hand per product (all batches) — used by order preparation checks. */
export async function totalsOnHand(tx: Tx, productIds: string[]): Promise<Map<string, number>> {
  const levels = await tx.stockLevel.groupBy({
    by: ['productId'],
    where: { productId: { in: productIds } },
    _sum: { qtyOnHand: true },
  });
  const map = new Map<string, number>(productIds.map((id) => [id, 0]));
  for (const l of levels) map.set(l.productId, l._sum.qtyOnHand ?? 0);
  return map;
}
