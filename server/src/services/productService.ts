import { z } from 'zod';
import type { Prisma, Product } from '@prisma/client';
import { icontains, prisma, runTx, type Db } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { authorize, can, type Actor } from '../lib/permissions';
import { isUniqueViolationOn } from '../lib/prismaErrors';
import {
  pageArgs,
  parse,
  zBoolQuery,
  zCentimes,
  zId,
  zOptText,
  zPagination,
  zPositiveCentimes,
  zUploadPath,
  type Page,
} from '../lib/validate';
import { userSummarySelect } from './dto';
import { loadVisibleMarket } from './marketService';
import { assertUploadExists } from './uploadService';

// ── schemas ──────────────────────────────────────────────────────────────────

const productFields = {
  name: z.string().trim().min(1).max(160),
  categoryId: zId.nullish(),
  brand: zOptText(120),
  description: zOptText(4000),
  sizeWeight: zOptText(60),
  countryOfOrigin: zOptText(80),
  lowStockThreshold: z.number().int().min(0).max(1_000_000).nullish(),
};

export const productCreateSchema = z.object({
  ...productFields,
  basePriceCentimes: zCentimes,
  imagePath: zUploadPath.nullish(),
  isActive: z.boolean().optional(),
});

export const productUpdateSchema = z.object({
  name: productFields.name.optional(),
  categoryId: productFields.categoryId,
  brand: productFields.brand,
  description: productFields.description,
  sizeWeight: productFields.sizeWeight,
  countryOfOrigin: productFields.countryOfOrigin,
  lowStockThreshold: productFields.lowStockThreshold,
  basePriceCentimes: zCentimes.optional(),
  imagePath: zUploadPath.nullish(),
  isActive: z.boolean().optional(),
});

const priceSchema = z.object({ basePriceCentimes: zCentimes });
const categorySchema = z.object({ name: z.string().trim().min(1).max(80) });
const batchSchema = z.object({
  expiryDate: z.string().trim().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date'),
  code: zOptText(60),
  qty: z.number().int().min(0).max(100_000_000).nullish(),
});
const marketPriceSchema = z.object({ priceCentimes: zPositiveCentimes });

const listSchema = z.object({
  search: z.string().trim().max(100).optional(),
  categoryId: zId.optional(),
  brand: z.string().trim().max(120).optional(),
  includeInactive: zBoolQuery.optional(),
  marketId: zId.optional(),
  /** Comma-separated product ids (at most 200), e.g. to price the lines of an earlier order again. */
  ids: z
    .string()
    .trim()
    .regex(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,199}$/i, 'Up to 200 comma-separated ids')
    .optional(),
  ...zPagination,
});

// ── DTO: stock fields only for roles with products.readStock ─────────────────

const productInclude = {
  category: { select: { id: true, name: true } },
} satisfies Prisma.ProductInclude;

type ProductWithCategory = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

export interface StockInfo {
  qtyOnHand: number;
  lowStock: boolean;
  batches: { id: string; code: string | null; expiryDate: Date; qtyOnHand: number }[];
}

export async function stockInfoFor(db: Db, productIds: string[]): Promise<Map<string, StockInfo>> {
  const map = new Map<string, StockInfo>();
  if (productIds.length === 0) return map;
  const levels = await db.stockLevel.findMany({
    where: { productId: { in: productIds } },
    include: { batch: true },
  });
  for (const id of productIds) map.set(id, { qtyOnHand: 0, lowStock: false, batches: [] });
  for (const l of levels) {
    const info = map.get(l.productId)!;
    info.qtyOnHand += l.qtyOnHand;
    if (l.batch) info.batches.push({ id: l.batch.id, code: l.batch.code, expiryDate: l.batch.expiryDate, qtyOnHand: l.qtyOnHand });
  }
  for (const info of map.values()) info.batches.sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());
  return map;
}

export function productDto(
  p: ProductWithCategory | Product,
  opts: { stock?: StockInfo; includeStock: boolean; effectivePriceCentimes?: number; priceSource?: string },
) {
  const { lowStockThreshold, ...base } = p;
  return {
    ...base,
    ...(opts.effectivePriceCentimes !== undefined
      ? { effectivePriceCentimes: opts.effectivePriceCentimes, priceSource: opts.priceSource }
      : {}),
    ...(opts.includeStock
      ? {
          lowStockThreshold,
          stock: opts.stock
            ? { ...opts.stock, lowStock: lowStockThreshold != null && opts.stock.qtyOnHand <= lowStockThreshold }
            : { qtyOnHand: 0, lowStock: lowStockThreshold != null && lowStockThreshold >= 0, batches: [] },
        }
      : {}),
  };
}

async function assertCategory(categoryId: string | null | undefined) {
  if (!categoryId) return;
  const c = await prisma.productCategory.findUnique({ where: { id: categoryId } });
  if (!c) throw new HttpError(400, 'INVALID_CATEGORY', 'Category not found');
}

// ── products ─────────────────────────────────────────────────────────────────

export async function listProducts(actor: Actor, query: unknown): Promise<Page<unknown>> {
  authorize(actor, 'products.read');
  const q = parse(listSchema, query);
  const includeStock = can(actor, 'products.readStock');
  const where: Prisma.ProductWhereInput = {};
  if (!(q.includeInactive && can(actor, 'products.write'))) where.isActive = true;
  if (q.categoryId) where.categoryId = q.categoryId;
  if (q.brand) where.brand = q.brand;
  if (q.ids) where.id = { in: q.ids.split(',') };
  if (q.search) {
    where.OR = [{ name: icontains(q.search) }, { brand: icontains(q.search) }, { description: icontains(q.search) }];
  }
  const [items, total] = await Promise.all([
    prisma.product.findMany({ where, include: productInclude, orderBy: { name: 'asc' }, ...pageArgs(q) }),
    prisma.product.count({ where }),
  ]);
  const stock = includeStock ? await stockInfoFor(prisma, items.map((p) => p.id)) : undefined;
  let adjustments = new Map<string, number>();
  if (q.marketId) {
    await loadVisibleMarket(actor, q.marketId);
    const rows = await prisma.marketPriceAdjustment.findMany({
      where: { marketId: q.marketId, productId: { in: items.map((p) => p.id) } },
    });
    adjustments = new Map(rows.map((r) => [r.productId, r.priceCentimes]));
  }
  return {
    items: items.map((p) => {
      const adj = adjustments.get(p.id);
      return productDto(p, {
        includeStock,
        stock: stock?.get(p.id),
        ...(q.marketId
          ? { effectivePriceCentimes: adj ?? p.basePriceCentimes, priceSource: adj !== undefined ? 'market' : 'base' }
          : {}),
      });
    }),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export async function getProduct(actor: Actor, id: string) {
  authorize(actor, 'products.read');
  const p = await prisma.product.findUnique({ where: { id }, include: productInclude });
  if (!p || (!p.isActive && !can(actor, 'products.write'))) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  const includeStock = can(actor, 'products.readStock');
  const stock = includeStock ? (await stockInfoFor(prisma, [id])).get(id) : undefined;
  return productDto(p, { includeStock, stock });
}

export async function createProduct(actor: Actor, body: unknown) {
  authorize(actor, 'products.write');
  const input = parse(productCreateSchema, body);
  await assertCategory(input.categoryId);
  if (input.imagePath) await assertUploadExists(input.imagePath);
  const product = await runTx(async (tx) => {
    const p = await tx.product.create({
      data: {
        name: input.name,
        categoryId: input.categoryId ?? null,
        brand: input.brand ?? null,
        description: input.description ?? null,
        sizeWeight: input.sizeWeight ?? null,
        countryOfOrigin: input.countryOfOrigin ?? null,
        lowStockThreshold: input.lowStockThreshold ?? null,
        basePriceCentimes: input.basePriceCentimes,
        imagePath: input.imagePath ?? null,
        isActive: input.isActive ?? true,
      },
      include: productInclude,
    });
    await tx.priceHistory.create({
      data: { productId: p.id, oldPriceCentimes: null, newPriceCentimes: p.basePriceCentimes, userId: actor.id },
    });
    await audit(tx, actor.id, 'product', p.id, 'create', undefined, p);
    return p;
  });
  return productDto(product, { includeStock: true });
}

export async function updateProduct(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'products.write');
  const input = parse(productUpdateSchema, body);
  const current = await prisma.product.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  if (input.categoryId) await assertCategory(input.categoryId);
  if (input.imagePath) await assertUploadExists(input.imagePath);
  const updated = await runTx(async (tx) => {
    const p = await tx.product.update({
      where: { id },
      data: {
        name: input.name,
        categoryId: input.categoryId,
        brand: input.brand,
        description: input.description,
        sizeWeight: input.sizeWeight,
        countryOfOrigin: input.countryOfOrigin,
        lowStockThreshold: input.lowStockThreshold,
        basePriceCentimes: input.basePriceCentimes,
        imagePath: input.imagePath,
        isActive: input.isActive,
      },
      include: productInclude,
    });
    if (input.basePriceCentimes !== undefined && input.basePriceCentimes !== current.basePriceCentimes) {
      await tx.priceHistory.create({
        data: {
          productId: id,
          oldPriceCentimes: current.basePriceCentimes,
          newPriceCentimes: input.basePriceCentimes,
          userId: actor.id,
        },
      });
    }
    await audit(tx, actor.id, 'product', id, 'update', current, p);
    return p;
  });
  const stock = (await stockInfoFor(prisma, [id])).get(id);
  return productDto(updated, { includeStock: true, stock });
}

/** Writes PriceHistory (append-only) and updates the base price atomically. */
export async function setBasePrice(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'prices.manage');
  const { basePriceCentimes } = parse(priceSchema, body);
  return updateProduct(actor, id, { basePriceCentimes });
}

export async function setProductPhoto(actor: Actor, id: string, imagePath: string) {
  authorize(actor, 'products.write');
  return updateProduct(actor, id, { imagePath });
}

/** Hard delete only for products without any history; otherwise deactivate. */
export async function deleteProduct(actor: Actor, id: string) {
  authorize(actor, 'products.write');
  const p = await prisma.product.findUnique({ where: { id } });
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  const [items, movements, prices, batches] = await Promise.all([
    prisma.orderItem.count({ where: { productId: id } }),
    prisma.stockMovement.count({ where: { productId: id } }),
    // The initial base price row (old = null, no market) is not history; any change or market price is.
    prisma.priceHistory.count({
      where: { productId: id, OR: [{ oldPriceCentimes: { not: null } }, { marketId: { not: null } }] },
    }),
    prisma.productBatch.count({ where: { productId: id } }),
  ]);
  if (items + movements + prices + batches > 0) {
    throw new HttpError(409, 'PRODUCT_HAS_HISTORY', 'This product has history; deactivate it instead');
  }
  await runTx(async (tx) => {
    await tx.marketPriceAdjustment.deleteMany({ where: { productId: id } });
    await tx.stockLevel.deleteMany({ where: { productId: id } });
    await tx.priceHistory.deleteMany({ where: { productId: id } });
    await tx.product.delete({ where: { id } });
    await audit(tx, actor.id, 'product', id, 'delete', p);
  });
}

export async function priceHistory(actor: Actor, productId: string) {
  authorize(actor, 'prices.readHistory');
  const p = await prisma.product.findUnique({ where: { id: productId } });
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  return prisma.priceHistory.findMany({
    where: { productId },
    include: { user: { select: userSummarySelect } },
    orderBy: { createdAt: 'desc' },
  });
}

// ── categories ───────────────────────────────────────────────────────────────

export async function listCategories(actor: Actor) {
  authorize(actor, 'products.read');
  return prisma.productCategory.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { products: true } } } });
}

export async function createCategory(actor: Actor, body: unknown) {
  authorize(actor, 'products.write');
  const input = parse(categorySchema, body);
  try {
    const c = await prisma.productCategory.create({ data: { name: input.name } });
    await audit(prisma, actor.id, 'category', c.id, 'create', undefined, c);
    return c;
  } catch (err) {
    if (isUniqueViolationOn(err, ['name'])) throw new HttpError(409, 'CATEGORY_EXISTS', 'Category already exists');
    throw err;
  }
}

export async function updateCategory(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'products.write');
  const input = parse(categorySchema, body);
  const current = await prisma.productCategory.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, 'NOT_FOUND', 'Category not found');
  try {
    const c = await prisma.productCategory.update({ where: { id }, data: { name: input.name } });
    await audit(prisma, actor.id, 'category', id, 'update', current, c);
    return c;
  } catch (err) {
    if (isUniqueViolationOn(err, ['name'])) throw new HttpError(409, 'CATEGORY_EXISTS', 'Category already exists');
    throw err;
  }
}

export async function deleteCategory(actor: Actor, id: string) {
  authorize(actor, 'products.write');
  const current = await prisma.productCategory.findUnique({ where: { id } });
  if (!current) throw new HttpError(404, 'NOT_FOUND', 'Category not found');
  if ((await prisma.product.count({ where: { categoryId: id } })) > 0) {
    throw new HttpError(409, 'CATEGORY_IN_USE', 'Category still has products');
  }
  await prisma.productCategory.delete({ where: { id } });
  await audit(prisma, actor.id, 'category', id, 'delete', current);
}

// ── batches (expiry tracked per batch) ───────────────────────────────────────

export async function listBatches(actor: Actor, productId: string) {
  authorize(actor, 'inventory.read');
  const batches = await prisma.productBatch.findMany({
    where: { productId },
    include: { stockLevels: true },
    orderBy: { expiryDate: 'asc' },
  });
  return batches.map(({ stockLevels, ...b }) => ({
    ...b,
    qtyOnHand: stockLevels.reduce((s, l) => s + l.qtyOnHand, 0),
  }));
}

export async function createBatch(actor: Actor, productId: string, body: unknown) {
  authorize(actor, 'inventory.write');
  const input = parse(batchSchema, body);
  const p = await prisma.product.findUnique({ where: { id: productId } });
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  const b = await prisma.productBatch.create({
    data: { productId, expiryDate: new Date(input.expiryDate), code: input.code ?? null, qty: input.qty ?? null },
  });
  await audit(prisma, actor.id, 'product_batch', b.id, 'create', undefined, b);
  return b;
}

// ── market-specific prices (resolution: explicit > market adjustment > base) ─

export async function listMarketPrices(actor: Actor, marketId: string) {
  await loadVisibleMarket(actor, marketId);
  return prisma.marketPriceAdjustment.findMany({
    where: { marketId },
    include: { product: { select: { id: true, name: true, basePriceCentimes: true } } },
    orderBy: { updatedAt: 'desc' },
  });
}

export async function setMarketPrice(actor: Actor, marketId: string, productId: string, body: unknown) {
  authorize(actor, 'prices.manage');
  const { priceCentimes } = parse(marketPriceSchema, body);
  await loadVisibleMarket(actor, marketId);
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  return runTx(async (tx) => {
    const existing = await tx.marketPriceAdjustment.findUnique({ where: { marketId_productId: { marketId, productId } } });
    const row = await tx.marketPriceAdjustment.upsert({
      where: { marketId_productId: { marketId, productId } },
      create: { marketId, productId, priceCentimes, updatedById: actor.id },
      update: { priceCentimes, updatedById: actor.id },
    });
    await tx.priceHistory.create({
      data: {
        productId,
        marketId,
        oldPriceCentimes: existing?.priceCentimes ?? null,
        newPriceCentimes: priceCentimes,
        userId: actor.id,
      },
    });
    await audit(tx, actor.id, 'market_price', row.id, existing ? 'update' : 'create', existing, row);
    return row;
  });
}

export async function deleteMarketPrice(actor: Actor, marketId: string, productId: string) {
  authorize(actor, 'prices.manage');
  await runTx(async (tx) => {
    const existing = await tx.marketPriceAdjustment.findUnique({ where: { marketId_productId: { marketId, productId } } });
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'No market price for this product');
    await tx.marketPriceAdjustment.delete({ where: { id: existing.id } });
    await tx.priceHistory.create({
      data: { productId, marketId, oldPriceCentimes: existing.priceCentimes, newPriceCentimes: null, userId: actor.id },
    });
    await audit(tx, actor.id, 'market_price', existing.id, 'delete', existing);
  });
}
