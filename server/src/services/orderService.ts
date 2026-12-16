import crypto from 'node:crypto';
import { z } from 'zod';
import type { Order, Prisma } from '@prisma/client';
import { prisma, runTx, type Tx } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { orderTotals, type DiscountType } from '../lib/money';
import { safeJsonParse } from '../lib/normalize';
import { authorize, can, type Actor } from '../lib/permissions';
import { isUniqueViolationOn } from '../lib/prismaErrors';
import { formatDocumentNumber, nextSequenceValue } from '../lib/sequence';
import { parseDateish, yyyymm } from '../lib/time';
import {
  pageArgs,
  parse,
  zBoolQuery,
  zDateish,
  zId,
  zOptText,
  zPagination,
  zPositiveCentimes,
  zUploadPath,
  zUuid,
  type Page,
} from '../lib/validate';
import { companyTimezone, getCompanySettings } from './companyService';
import { userSummarySelect } from './dto';
import { totalsOnHand } from './inventoryService';
import { assertUploadExists } from './uploadService';

export const ORDER_STATUSES = ['submitted', 'approved', 'rejected', 'prepared', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const EDITABLE_STATUSES: OrderStatus[] = ['submitted', 'rejected'];
export const PAYMENT_METHODS = ['cash_on_delivery', 'credit', 'partial'] as const;
export const DISCOUNT_TYPES = ['none', 'fixed', 'percent'] as const;

// ── schemas ──────────────────────────────────────────────────────────────────

const itemSchema = z.object({
  productId: zId,
  qty: z.number().int().min(1).max(1_000_000),
  unitPriceCentimes: zPositiveCentimes.optional(),
});

const itemsSchema = z
  .array(itemSchema)
  .min(1)
  .max(300)
  .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, {
    message: 'Each product may appear only once',
  });

export const orderCreateSchema = z.object({
  marketId: zId,
  paymentMethod: z.enum(PAYMENT_METHODS),
  discountType: z.enum(DISCOUNT_TYPES).default('none'),
  discountValue: z.number().int().min(0).default(0),
  items: itemsSchema,
  notes: zOptText(1000),
  clientUuid: zUuid.optional(),
});

export const orderUpdateSchema = z
  .object({
    paymentMethod: z.enum(PAYMENT_METHODS).optional(),
    discountType: z.enum(DISCOUNT_TYPES).optional(),
    discountValue: z.number().int().min(0).optional(),
    items: itemsSchema.optional(),
    notes: zOptText(1000),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .refine(
    (v) =>
      v.paymentMethod !== undefined ||
      v.discountType !== undefined ||
      v.discountValue !== undefined ||
      v.items !== undefined ||
      v.notes !== undefined,
    { message: 'Nothing to update' },
  );

const versionOnly = { expectedVersion: z.number().int().min(1).optional() };
export const transitionSchema = z.object(versionOnly);
export const rejectSchema = z.object({ ...versionOnly, note: z.string().trim().min(1).max(1000) });
export const cancelSchema = z.object({ ...versionOnly, reason: zOptText(1000) });
export const deliverSchema = z.object({ ...versionOnly, deliveryPhotoPath: zUploadPath });

const listSchema = z.object({
  status: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()) : undefined))
    .pipe(z.array(z.enum(ORDER_STATUSES)).optional()),
  marketId: zId.optional(),
  employeeId: zId.optional(),
  mine: zBoolQuery.optional(),
  search: z.string().trim().max(60).optional(),
  from: zDateish.optional(),
  to: zDateish.optional(),
  ...zPagination,
});

// ── includes / DTOs ──────────────────────────────────────────────────────────

const detailInclude = {
  items: {
    include: { product: { select: { id: true, name: true, brand: true, imagePath: true, sizeWeight: true } } },
    orderBy: { createdAt: 'asc' },
  },
  market: { select: { id: true, name: true, wilaya: true, municipality: true, phone: true, isActive: true } },
  employee: { select: userSummarySelect },
  invoice: { select: { id: true, invoiceNumber: true, issuedAt: true, reprintCount: true } },
  statusEvents: { include: { actor: { select: userSummarySelect } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

const listInclude = {
  market: { select: { id: true, name: true, wilaya: true, municipality: true } },
  employee: { select: userSummarySelect },
  invoice: { select: { id: true, invoiceNumber: true } },
  _count: { select: { items: true } },
} satisfies Prisma.OrderInclude;

export async function getOrderDetail(id: string) {
  const order = await prisma.order.findUnique({ where: { id }, include: detailInclude });
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
  return order;
}

function assertCanSee(actor: Actor, order: Pick<Order, 'employeeId'>) {
  authorize(actor, 'orders.read');
  if (!can(actor, 'orders.readAll') && order.employeeId !== actor.id) {
    throw new HttpError(403, 'FORBIDDEN', 'This order belongs to another account');
  }
}

// ── pricing ──────────────────────────────────────────────────────────────────

interface Line {
  productId: string;
  qty: number;
  unitPriceCentimes: number;
  lineTotalCentimes: number;
  priceSource: 'explicit' | 'market' | 'base';
}

/**
 * Price resolution: explicit unit price > market adjustment > product base price.
 * Lines already on the order keep their snapshotted price unless an explicit price
 * is sent — prices are never silently recomputed.
 */
async function resolveLines(
  tx: Tx,
  marketId: string,
  items: z.infer<typeof itemSchema>[],
  previous?: Map<string, { unitPriceCentimes: number; priceSource: string }>,
): Promise<Line[]> {
  const ids = items.map((i) => i.productId);
  const products = await tx.product.findMany({ where: { id: { in: ids } } });
  const byId = new Map(products.map((p) => [p.id, p]));
  const adjustments = await tx.marketPriceAdjustment.findMany({ where: { marketId, productId: { in: ids } } });
  const adjById = new Map(adjustments.map((a) => [a.productId, a.priceCentimes]));
  return items.map((item) => {
    const product = byId.get(item.productId);
    const prev = previous?.get(item.productId);
    if (!product) throw new HttpError(400, 'PRODUCT_NOT_FOUND', `Product ${item.productId} not found`);
    if (!product.isActive && !prev) throw new HttpError(400, 'PRODUCT_INACTIVE', `Product ${product.name} is not available`);
    let unit: number;
    let source: Line['priceSource'];
    if (item.unitPriceCentimes !== undefined) {
      unit = item.unitPriceCentimes;
      source = 'explicit';
    } else if (prev) {
      unit = prev.unitPriceCentimes;
      source = prev.priceSource as Line['priceSource'];
    } else if (adjById.has(item.productId)) {
      unit = adjById.get(item.productId)!;
      source = 'market';
    } else {
      unit = product.basePriceCentimes;
      source = 'base';
    }
    if (unit <= 0) throw new HttpError(400, 'INVALID_PRICE', `Product ${product.name} has no valid price`);
    return { productId: item.productId, qty: item.qty, unitPriceCentimes: unit, lineTotalCentimes: item.qty * unit, priceSource: source };
  });
}

// ── invoice snapshot ─────────────────────────────────────────────────────────

export interface InvoiceSnapshot {
  version: 1;
  currency: 'DZD';
  invoiceNumber: string;
  orderNumber: string;
  issuedAt: string;
  orderDate: string;
  company: { name: string; address: string | null; phone: string | null; logoPath: string | null };
  market: {
    id: string;
    name: string;
    ownerName: string | null;
    phone: string | null;
    address: string | null;
    wilaya: string | null;
    municipality: string | null;
  };
  employee: { id: string; displayName: string };
  paymentMethod: string;
  discountType: string;
  discountValue: number;
  notes: string | null;
  items: {
    productId: string;
    name: string;
    brand: string | null;
    sizeWeight: string | null;
    qty: number;
    unitPriceCentimes: number;
    lineTotalCentimes: number;
  }[];
  subtotalCentimes: number;
  discountCentimes: number;
  totalCentimes: number;
}

async function buildSnapshot(
  tx: Tx,
  p: {
    order: Pick<Order, 'orderNumber' | 'createdAt' | 'paymentMethod' | 'discountType' | 'discountValue' | 'notes' | 'marketId' | 'employeeId'>;
    totals: { subtotalCentimes: number; discountCentimes: number; totalCentimes: number };
    lines: Line[];
    invoiceNumber: string;
    issuedAt: Date;
  },
): Promise<InvoiceSnapshot> {
  const company = await getCompanySettings(tx);
  const market = await tx.market.findUniqueOrThrow({ where: { id: p.order.marketId } });
  const employee = await tx.user.findUniqueOrThrow({ where: { id: p.order.employeeId } });
  const products = await tx.product.findMany({ where: { id: { in: p.lines.map((l) => l.productId) } } });
  const byId = new Map(products.map((x) => [x.id, x]));
  return {
    version: 1,
    currency: 'DZD',
    invoiceNumber: p.invoiceNumber,
    orderNumber: p.order.orderNumber,
    issuedAt: p.issuedAt.toISOString(),
    orderDate: p.order.createdAt.toISOString(),
    company: { name: company.name, address: company.address, phone: company.phone, logoPath: company.logoPath },
    market: {
      id: market.id,
      name: market.name,
      ownerName: market.ownerName,
      phone: market.phone,
      address: market.address,
      wilaya: market.wilaya,
      municipality: market.municipality,
    },
    employee: { id: employee.id, displayName: employee.displayName },
    paymentMethod: p.order.paymentMethod,
    discountType: p.order.discountType,
    discountValue: p.order.discountValue,
    notes: p.order.notes,
    items: p.lines.map((l) => {
      const prod = byId.get(l.productId);
      return {
        productId: l.productId,
        name: prod?.name ?? l.productId,
        brand: prod?.brand ?? null,
        sizeWeight: prod?.sizeWeight ?? null,
        qty: l.qty,
        unitPriceCentimes: l.unitPriceCentimes,
        lineTotalCentimes: l.lineTotalCentimes,
      };
    }),
    ...p.totals,
  };
}

// ── create (atomic: order + items + first status event + invoice + numbers) ─

async function dedupOrder(existing: Order, actor: Actor) {
  if (existing.employeeId !== actor.id) {
    throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
  }
  return { order: await getOrderDetail(existing.id), created: false };
}

export async function createOrder(actor: Actor, body: unknown) {
  authorize(actor, 'orders.create');
  const input = parse(orderCreateSchema, body);
  const discountType = input.discountType as DiscountType;
  const discountValue = discountType === 'none' ? 0 : input.discountValue;

  // Fast path for retries: the order already exists.
  if (input.clientUuid) {
    const existing = await prisma.order.findUnique({ where: { clientUuid: input.clientUuid } });
    if (existing) return dedupOrder(existing, actor);
  }
  const clientUuid = input.clientUuid ?? crypto.randomUUID();
  const tz = await companyTimezone();

  try {
    const orderId = await runTx(async (tx) => {
      const market = await tx.market.findUnique({ where: { id: input.marketId } });
      if (!market) throw new HttpError(404, 'NOT_FOUND', 'Market not found');
      if (!market.isActive) throw new HttpError(409, 'MARKET_ARCHIVED', 'Market is archived');
      const lines = await resolveLines(tx, input.marketId, input.items);
      const totals = orderTotals(lines, discountType, discountValue);
      const now = new Date();
      const ym = yyyymm(now, tz);
      const orderNumber = formatDocumentNumber('ORD', ym, await nextSequenceValue(tx, `ORD-${ym}`));
      const invoiceNumber = formatDocumentNumber('INV', ym, await nextSequenceValue(tx, `INV-${ym}`));
      const order = await tx.order.create({
        data: {
          id: clientUuid,
          clientUuid,
          orderNumber,
          marketId: input.marketId,
          employeeId: actor.id,
          status: 'submitted',
          paymentMethod: input.paymentMethod,
          discountType,
          discountValue,
          ...totals,
          notes: input.notes ?? null,
          createdAt: now,
          items: { create: lines },
          statusEvents: { create: { fromStatus: null, toStatus: 'submitted', actorId: actor.id } },
        },
      });
      const snapshot = await buildSnapshot(tx, { order, totals, lines, invoiceNumber, issuedAt: now });
      await tx.invoice.create({
        data: { orderId: order.id, invoiceNumber, issuedAt: now, snapshot: JSON.stringify(snapshot) },
      });
      await audit(tx, actor.id, 'order', order.id, 'create', undefined, {
        orderNumber,
        invoiceNumber,
        totalCentimes: totals.totalCentimes,
      });
      return order.id;
    });
    return { order: await getOrderDetail(orderId), created: true };
  } catch (err) {
    // Concurrent duplicate submit: the transaction lost the race on the unique id/clientUuid.
    // Re-read by clientUuid; only an existing order with this clientUuid is a dedup hit.
    if (input.clientUuid && isUniqueViolationOn(err, ['clientUuid', 'id'])) {
      const existing = await prisma.order.findUnique({ where: { clientUuid: input.clientUuid } });
      if (existing) return dedupOrder(existing, actor);
    }
    throw err;
  }
}

// ── update (optimistic concurrency, compare-and-swap on version) ─────────────

export async function updateOrder(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'orders.edit');
  const input = parse(orderUpdateSchema, body);
  const existing = await prisma.order.findUnique({ where: { id } });
  if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
  assertCanSee(actor, existing);
  if (actor.role === 'employee' && existing.employeeId !== actor.id) {
    throw new HttpError(403, 'FORBIDDEN', 'This order belongs to another account');
  }
  if (input.items !== undefined) {
    const isOwnerEmployee = actor.role === 'employee' && existing.employeeId === actor.id;
    if (!isOwnerEmployee && !can(actor, 'orders.editAnyItems')) {
      throw new HttpError(403, 'CANNOT_EDIT_ITEMS', 'Only the employee who placed the order or the CEO can change items');
    }
  }

  await runTx(async (tx) => {
    const cur = await tx.order.findUnique({ where: { id }, include: { items: true, invoice: true } });
    if (!cur || !cur.invoice) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
    if (!EDITABLE_STATUSES.includes(cur.status as OrderStatus)) {
      throw new HttpError(409, 'ORDER_NOT_EDITABLE', 'Only submitted or rejected orders can be edited');
    }
    const discountType = (input.discountType ?? cur.discountType) as DiscountType;
    if (
      input.discountType !== undefined &&
      input.discountType !== cur.discountType &&
      input.discountType !== 'none' &&
      input.discountValue === undefined
    ) {
      throw new HttpError(400, 'DISCOUNT_VALUE_REQUIRED', 'discountValue is required when changing the discount type');
    }
    const discountValue = discountType === 'none' ? 0 : (input.discountValue ?? cur.discountValue);
    const previous = new Map(cur.items.map((i) => [i.productId, { unitPriceCentimes: i.unitPriceCentimes, priceSource: i.priceSource }]));
    const lines: Line[] = input.items
      ? await resolveLines(tx, cur.marketId, input.items, previous)
      : cur.items.map((i) => ({
          productId: i.productId,
          qty: i.qty,
          unitPriceCentimes: i.unitPriceCentimes,
          lineTotalCentimes: i.lineTotalCentimes,
          priceSource: i.priceSource as Line['priceSource'],
        }));
    const totals = orderTotals(lines, discountType, discountValue);
    const paymentMethod = input.paymentMethod ?? cur.paymentMethod;
    const notes = input.notes !== undefined ? input.notes : cur.notes;

    // Atomic CAS: UPDATE ... WHERE id = ? AND version = ? AND status IN (editable).
    // With no expectedVersion the version read in this transaction is used, so a
    // concurrent change is still detected instead of being overwritten.
    const expectedVersion = input.expectedVersion ?? cur.version;
    const res = await tx.order.updateMany({
      where: { id, version: expectedVersion, status: { in: EDITABLE_STATUSES } },
      data: {
        paymentMethod,
        discountType,
        discountValue,
        ...totals,
        notes,
        version: { increment: 1 },
        updatedAt: new Date(),
      },
    });
    if (res.count === 0) {
      throw new HttpError(409, 'VERSION_CONFLICT', 'The order was changed by someone else; reload it and try again', {
        currentVersion: cur.version,
      });
    }
    if (input.items) {
      await tx.orderItem.deleteMany({ where: { orderId: id } });
      await tx.orderItem.createMany({ data: lines.map((l) => ({ orderId: id, ...l })) });
    }
    // The order is still editable, so its invoice snapshot follows the new content.
    const snapshot = await buildSnapshot(tx, {
      order: { ...cur, paymentMethod, discountType, discountValue, notes },
      totals,
      lines,
      invoiceNumber: cur.invoice.invoiceNumber,
      issuedAt: cur.invoice.issuedAt,
    });
    await tx.invoice.update({ where: { orderId: id }, data: { snapshot: JSON.stringify(snapshot) } });
    await audit(
      tx,
      actor.id,
      'order',
      id,
      'update',
      { version: cur.version, totalCentimes: cur.totalCentimes, paymentMethod: cur.paymentMethod, discountType: cur.discountType, discountValue: cur.discountValue, items: cur.items.map((i) => ({ productId: i.productId, qty: i.qty, unitPriceCentimes: i.unitPriceCentimes })) },
      { version: cur.version + 1, totalCentimes: totals.totalCentimes, paymentMethod, discountType, discountValue, items: lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPriceCentimes: l.unitPriceCentimes })) },
    );
  });
  return getOrderDetail(id);
}

// ── state machine ────────────────────────────────────────────────────────────

interface TransitionSpec {
  from: OrderStatus[];
  to: OrderStatus;
  note?: string | null;
  expectedVersion?: number;
  data?: Prisma.OrderUpdateManyMutationInput;
  check?: (tx: Tx, order: Order) => Promise<void>;
}

async function transition(actor: Actor, id: string, spec: TransitionSpec) {
  await runTx(async (tx) => {
    const cur = await tx.order.findUnique({ where: { id } });
    if (!cur) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
    if (!spec.from.includes(cur.status as OrderStatus)) {
      throw new HttpError(409, 'INVALID_STATUS_TRANSITION', `Cannot move an order from ${cur.status} to ${spec.to}`, {
        status: cur.status,
      });
    }
    if (spec.check) await spec.check(tx, cur);
    const expectedVersion = spec.expectedVersion ?? cur.version;
    const res = await tx.order.updateMany({
      where: { id, version: expectedVersion, status: cur.status },
      data: { ...spec.data, status: spec.to, version: { increment: 1 }, updatedAt: new Date() },
    });
    if (res.count === 0) {
      throw new HttpError(409, 'VERSION_CONFLICT', 'The order was changed by someone else; reload it and try again', {
        currentVersion: cur.version,
      });
    }
    await tx.orderStatusEvent.create({
      data: { orderId: id, fromStatus: cur.status, toStatus: spec.to, actorId: actor.id, note: spec.note ?? null },
    });
    await audit(tx, actor.id, 'order', id, `status:${spec.to}`, { status: cur.status }, { status: spec.to, note: spec.note ?? null });
  });
  return getOrderDetail(id);
}

async function loadForTransition(actor: Actor, id: string) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
  assertCanSee(actor, order);
  return order;
}

export async function approveOrder(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'orders.process');
  const input = parse(transitionSchema, body ?? {});
  await loadForTransition(actor, id);
  return transition(actor, id, { from: ['submitted'], to: 'approved', expectedVersion: input.expectedVersion });
}

export async function rejectOrder(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'orders.process');
  const input = parse(rejectSchema, body);
  await loadForTransition(actor, id);
  return transition(actor, id, {
    from: ['submitted'],
    to: 'rejected',
    note: input.note,
    expectedVersion: input.expectedVersion,
    data: { rejectionNote: input.note },
  });
}

/** Preparation checks that enough stock is on hand (all batches). Stock is NOT deducted here. */
export async function prepareOrder(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'orders.process');
  const input = parse(transitionSchema, body ?? {});
  await loadForTransition(actor, id);
  return transition(actor, id, {
    from: ['approved'],
    to: 'prepared',
    expectedVersion: input.expectedVersion,
    check: async (tx, order) => {
      const items = await tx.orderItem.findMany({ where: { orderId: order.id } });
      const onHand = await totalsOnHand(tx, items.map((i) => i.productId));
      const missing = items
        .filter((i) => (onHand.get(i.productId) ?? 0) < i.qty)
        .map((i) => ({ productId: i.productId, required: i.qty, available: onHand.get(i.productId) ?? 0 }));
      if (missing.length) throw new HttpError(409, 'INSUFFICIENT_STOCK', 'Not enough stock to prepare this order', { missing });
    },
  });
}

/** Delivery requires a proof photo. Delivery does NOT deduct stock (manual movements only). */
export async function deliverOrder(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'orders.process');
  const input = parse(deliverSchema, body ?? {});
  await loadForTransition(actor, id);
  await assertUploadExists(input.deliveryPhotoPath);
  return transition(actor, id, {
    from: ['prepared'],
    to: 'delivered',
    expectedVersion: input.expectedVersion,
    data: { deliveredAt: new Date(), deliveredById: actor.id, deliveryPhotoPath: input.deliveryPhotoPath },
  });
}

/** Resubmit a rejected order (owner employee or CEO). */
export async function submitOrder(actor: Actor, id: string, body: unknown) {
  const input = parse(transitionSchema, body ?? {});
  const order = await loadForTransition(actor, id);
  const isOwner = actor.role === 'employee' && order.employeeId === actor.id;
  if (!isOwner && actor.role !== 'ceo') throw new HttpError(403, 'FORBIDDEN', 'Only the owner or the CEO can resubmit');
  return transition(actor, id, {
    from: ['rejected'],
    to: 'submitted',
    expectedVersion: input.expectedVersion,
    data: { rejectionNote: null },
  });
}

/** Cancel: the owner while the order is editable, the CEO for any editable order. */
export async function cancelOrder(actor: Actor, id: string, body: unknown) {
  const input = parse(cancelSchema, body ?? {});
  const order = await loadForTransition(actor, id);
  const isOwner = actor.role === 'employee' && order.employeeId === actor.id;
  if (!isOwner && !can(actor, 'orders.cancelAny')) throw new HttpError(403, 'FORBIDDEN', 'You cannot cancel this order');
  return transition(actor, id, {
    from: EDITABLE_STATUSES,
    to: 'cancelled',
    note: input.reason ?? null,
    expectedVersion: input.expectedVersion,
    data: { cancelReason: input.reason ?? null },
  });
}

// ── queries ──────────────────────────────────────────────────────────────────

export async function getOrder(actor: Actor, id: string) {
  const order = await getOrderDetail(id);
  assertCanSee(actor, order);
  return order;
}

export async function listOrders(actor: Actor, query: unknown): Promise<Page<unknown>> {
  authorize(actor, 'orders.read');
  const q = parse(listSchema, query);
  const tz = await companyTimezone();
  const where: Prisma.OrderWhereInput = {};
  if (!can(actor, 'orders.readAll') || q.mine) where.employeeId = actor.id;
  else if (q.employeeId) where.employeeId = q.employeeId;
  if (q.status?.length) where.status = { in: q.status };
  if (q.marketId) where.marketId = q.marketId;
  if (q.search) where.orderNumber = { contains: q.search.toUpperCase() };
  if (q.from || q.to) {
    where.createdAt = {
      ...(q.from ? { gte: parseDateish(q.from, tz) } : {}),
      ...(q.to ? { lt: parseDateish(q.to, tz, true) } : {}),
    };
  }
  const [items, total] = await Promise.all([
    prisma.order.findMany({ where, include: listInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    prisma.order.count({ where }),
  ]);
  return { items, total, page: q.page, pageSize: q.pageSize };
}

// ── invoice ──────────────────────────────────────────────────────────────────

export async function getInvoice(actor: Actor, orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { invoice: true } });
  if (!order || !order.invoice) throw new HttpError(404, 'NOT_FOUND', 'Invoice not found');
  assertCanSee(actor, order);
  const payments = await prisma.payment.findMany({
    where: { invoiceId: order.invoice.id },
    include: { user: { select: userSummarySelect } },
    orderBy: { paidAt: 'asc' },
  });
  const paidCentimes = payments.reduce((s, p) => s + p.amountCentimes, 0);
  const { snapshot, ...invoice } = order.invoice;
  return {
    invoice: { ...invoice, snapshot: safeJsonParse<InvoiceSnapshot | null>(snapshot, null) },
    order: { id: order.id, orderNumber: order.orderNumber, status: order.status, version: order.version, totalCentimes: order.totalCentimes },
    payments: can(actor, 'payments.read') ? payments : [],
    paidCentimes,
    balanceCentimes: order.totalCentimes - paidCentimes,
  };
}

/** Counts every print of the invoice (the print view shows "COPY" after the first). */
export async function printInvoice(actor: Actor, orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { invoice: true } });
  if (!order || !order.invoice) throw new HttpError(404, 'NOT_FOUND', 'Invoice not found');
  assertCanSee(actor, order);
  await prisma.invoice.update({ where: { id: order.invoice.id }, data: { reprintCount: { increment: 1 } } });
  await audit(prisma, actor.id, 'invoice', order.invoice.id, 'print');
  return getInvoice(actor, orderId);
}
