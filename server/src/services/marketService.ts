import { z } from 'zod';
import type { Market, Prisma } from '@prisma/client';
import { icontains, prisma } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { distanceMeters, nameKey, phoneKey } from '../lib/normalize';
import { authorize, can, type Actor } from '../lib/permissions';
import { isUniqueViolationOn } from '../lib/prismaErrors';
import {
  pageArgs,
  parse,
  zBoolQuery,
  zId,
  zOptText,
  zPagination,
  zUploadPath,
  zUuid,
  type Page,
} from '../lib/validate';
import { userSummarySelect } from './dto';
import { assertUploadExists } from './uploadService';

// ── schemas ──────────────────────────────────────────────────────────────────

const zLat = z.number().min(-90).max(90).nullish();
const zLng = z.number().min(-180).max(180).nullish();

const marketFields = {
  name: z.string().trim().min(2).max(120),
  phone: zOptText(32),
  ownerName: zOptText(120),
  address: zOptText(300),
  wilaya: zOptText(80),
  municipality: zOptText(80),
  lat: zLat,
  lng: zLng,
};

function latLngTogether(v: { lat?: number | null; lng?: number | null }) {
  return (v.lat == null) === (v.lng == null);
}

export const marketCreateSchema = z
  .object({
    ...marketFields,
    responsibleEmployeeId: zId.nullish(),
    confirmDuplicate: z.boolean().optional(),
    clientUuid: zUuid.optional(),
  })
  .refine(latLngTogether, { message: 'lat and lng must be provided together', path: ['lat'] });

export const marketUpdateSchema = z
  .object({
    name: marketFields.name.optional(),
    phone: marketFields.phone,
    ownerName: marketFields.ownerName,
    address: marketFields.address,
    wilaya: marketFields.wilaya,
    municipality: marketFields.municipality,
    lat: zLat,
    lng: zLng,
    confirmDuplicate: z.boolean().optional(),
  })
  .refine((v) => (v.lat === undefined && v.lng === undefined) || latLngTogether(v), {
    message: 'lat and lng must be provided together',
    path: ['lat'],
  });

const listSchema = z.object({
  search: z.string().trim().max(100).optional(),
  wilaya: z.string().trim().max(80).optional(),
  municipality: z.string().trim().max(80).optional(),
  responsibleEmployeeId: zId.optional(),
  assignedToMe: zBoolQuery.optional(),
  includeArchived: zBoolQuery.optional(),
  archivedOnly: zBoolQuery.optional(),
  ...zPagination,
});

const duplicateQuerySchema = z.object({
  name: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(32).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  excludeId: zId.optional(),
});

export const noteCreateSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  photoPath: zUploadPath.nullish(),
  clientUuid: zUuid.optional(),
});

export const noteUpdateSchema = z.object({
  content: z.string().trim().min(1).max(4000).optional(),
  photoPath: zUploadPath.nullish(),
});

const assignSchema = z.object({ responsibleEmployeeId: zId.nullable() });

// ── DTOs ─────────────────────────────────────────────────────────────────────

export const marketInclude = {
  createdBy: { select: userSummarySelect },
  responsibleEmployee: { select: userSummarySelect },
  archivedBy: { select: userSummarySelect },
} satisfies Prisma.MarketInclude;

type MarketWithPeople = Prisma.MarketGetPayload<{ include: typeof marketInclude }>;

export function marketDto(m: Market | MarketWithPeople) {
  const { nameKey: _n, phoneKey: _p, ...rest } = m;
  return rest;
}

const noteInclude = {
  author: { select: userSummarySelect },
  editedBy: { select: userSummarySelect },
} satisfies Prisma.MarketNoteInclude;

// ── helpers ──────────────────────────────────────────────────────────────────

/** Loads a market the actor may see. Employees (and stockers) never see archived markets. */
export async function loadVisibleMarket(actor: Actor, id: string): Promise<MarketWithPeople> {
  authorize(actor, 'markets.read');
  const m = await prisma.market.findUnique({ where: { id }, include: marketInclude });
  if (!m || (!m.isActive && !can(actor, 'markets.readArchived'))) {
    throw new HttpError(404, 'NOT_FOUND', 'Market not found');
  }
  return m;
}

export interface DuplicateCandidate {
  id: string;
  name: string;
  phone: string | null;
  wilaya: string | null;
  municipality: string | null;
  isActive: boolean;
  reasons: ('name' | 'phone' | 'geo')[];
  distanceM?: number;
}

const GEO_DUPLICATE_METERS = 50;

export async function findDuplicates(
  c: { name?: string | null; phone?: string | null; lat?: number | null; lng?: number | null },
  excludeId?: string,
): Promise<DuplicateCandidate[]> {
  const nk = c.name ? nameKey(c.name) : null;
  const pk = phoneKey(c.phone);
  const hasGeo = c.lat != null && c.lng != null;
  const ors: Prisma.MarketWhereInput[] = [];
  if (nk) ors.push({ nameKey: nk });
  if (pk) ors.push({ phoneKey: pk });
  if (hasGeo) {
    ors.push({
      lat: { gte: c.lat! - 0.0006, lte: c.lat! + 0.0006 },
      lng: { gte: c.lng! - 0.0008, lte: c.lng! + 0.0008 },
    });
  }
  if (ors.length === 0) return [];
  const rows = await prisma.market.findMany({
    where: { OR: ors, ...(excludeId ? { id: { not: excludeId } } : {}) },
    take: 25,
  });
  const out: DuplicateCandidate[] = [];
  for (const r of rows) {
    const reasons: DuplicateCandidate['reasons'] = [];
    let distanceM: number | undefined;
    if (nk && r.nameKey === nk) reasons.push('name');
    if (pk && r.phoneKey === pk) reasons.push('phone');
    if (hasGeo && r.lat != null && r.lng != null) {
      const d = distanceMeters(c.lat!, c.lng!, r.lat, r.lng);
      if (d <= GEO_DUPLICATE_METERS) {
        reasons.push('geo');
        distanceM = Math.round(d);
      }
    }
    if (reasons.length) {
      out.push({
        id: r.id,
        name: r.name,
        phone: r.phone,
        wilaya: r.wilaya,
        municipality: r.municipality,
        isActive: r.isActive,
        reasons,
        ...(distanceM !== undefined ? { distanceM } : {}),
      });
    }
  }
  return out;
}

async function assertAssignableEmployee(id: string | null | undefined) {
  if (!id) return;
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u || u.role !== 'employee' || !u.isActive) {
    throw new HttpError(400, 'INVALID_EMPLOYEE', 'responsibleEmployeeId must be an active employee');
  }
}

function dedupMarket(existing: MarketWithPeople, actor: Actor) {
  if (existing.createdById !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
  return { market: marketDto(existing), created: false };
}

// ── markets ──────────────────────────────────────────────────────────────────

export async function listMarkets(actor: Actor, query: unknown): Promise<Page<ReturnType<typeof marketDto>>> {
  authorize(actor, 'markets.read');
  const q = parse(listSchema, query);
  const where: Prisma.MarketWhereInput = {};
  const canArchived = can(actor, 'markets.readArchived');
  if (!canArchived) where.isActive = true;
  else if (q.archivedOnly) where.isActive = false;
  else if (!q.includeArchived) where.isActive = true;
  if (q.wilaya) where.wilaya = q.wilaya;
  if (q.municipality) where.municipality = q.municipality;
  if (q.assignedToMe) where.responsibleEmployeeId = actor.id;
  else if (q.responsibleEmployeeId) where.responsibleEmployeeId = q.responsibleEmployeeId;
  if (q.search) {
    where.OR = [
      { name: icontains(q.search) },
      { ownerName: icontains(q.search) },
      { phone: icontains(q.search) },
      { address: icontains(q.search) },
      { municipality: icontains(q.search) },
    ];
  }
  const [items, total] = await Promise.all([
    prisma.market.findMany({ where, include: marketInclude, orderBy: { name: 'asc' }, ...pageArgs(q) }),
    prisma.market.count({ where }),
  ]);
  return { items: items.map(marketDto), total, page: q.page, pageSize: q.pageSize };
}

export async function getMarket(actor: Actor, id: string) {
  return marketDto(await loadVisibleMarket(actor, id));
}

export async function checkDuplicates(actor: Actor, query: unknown) {
  authorize(actor, 'markets.read');
  const q = parse(duplicateQuerySchema, query);
  return { duplicates: await findDuplicates(q, q.excludeId) };
}

/**
 * Creates a market. Likely duplicates (same phone, same name, or within 50 m)
 * return 409 DUPLICATE_WARNING with the candidates unless confirmDuplicate is true.
 * Idempotent by clientUuid (offline creation).
 */
export async function createMarket(actor: Actor, body: unknown) {
  authorize(actor, 'markets.create');
  const input = parse(marketCreateSchema, body);
  if (input.clientUuid) {
    const existing = await prisma.market.findUnique({ where: { clientUuid: input.clientUuid }, include: marketInclude });
    if (existing) return dedupMarket(existing, actor);
  }
  if (input.responsibleEmployeeId) {
    if (actor.role === 'employee' && input.responsibleEmployeeId !== actor.id) {
      throw new HttpError(403, 'FORBIDDEN', 'Employees cannot assign markets to someone else');
    }
    await assertAssignableEmployee(input.responsibleEmployeeId);
  }
  if (!input.confirmDuplicate) {
    const duplicates = await findDuplicates(input);
    if (duplicates.length) {
      throw new HttpError(409, 'DUPLICATE_WARNING', 'A similar market already exists; resend with confirmDuplicate=true to create it anyway', {
        duplicates,
      });
    }
  }
  try {
    const market = await prisma.$transaction(async (tx) => {
      const m = await tx.market.create({
        data: {
          // Offline-created records keep their client id (as orders do), so later
          // queued operations can reference them before the first sync.
          ...(input.clientUuid ? { id: input.clientUuid } : {}),
          name: input.name,
          nameKey: nameKey(input.name),
          phone: input.phone ?? null,
          phoneKey: phoneKey(input.phone),
          ownerName: input.ownerName ?? null,
          address: input.address ?? null,
          wilaya: input.wilaya ?? null,
          municipality: input.municipality ?? null,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          createdById: actor.id,
          responsibleEmployeeId: input.responsibleEmployeeId ?? null,
          clientUuid: input.clientUuid ?? null,
        },
        include: marketInclude,
      });
      await audit(tx, actor.id, 'market', m.id, 'create', undefined, marketDto(m));
      return m;
    });
    return { market: marketDto(market), created: true };
  } catch (err) {
    if (input.clientUuid && isUniqueViolationOn(err, ['clientUuid', 'id'])) {
      const existing = await prisma.market.findUnique({ where: { clientUuid: input.clientUuid }, include: marketInclude });
      if (existing) return dedupMarket(existing, actor);
      if (isUniqueViolationOn(err, ['id'])) throw new HttpError(403, 'FORBIDDEN', 'clientUuid is already used by another record');
    }
    throw err;
  }
}

/** Employees may edit markets they created or are responsible for; managers may edit any. */
export async function updateMarket(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'markets.update');
  const input = parse(marketUpdateSchema, body);
  const current = await loadVisibleMarket(actor, id);
  if (actor.role === 'employee' && current.createdById !== actor.id && current.responsibleEmployeeId !== actor.id) {
    throw new HttpError(403, 'FORBIDDEN', 'You can only edit markets you created or are responsible for');
  }
  if (!current.isActive && actor.role === 'employee') throw new HttpError(404, 'NOT_FOUND', 'Market not found');
  const changesIdentity =
    (input.name !== undefined && nameKey(input.name) !== current.nameKey) ||
    (input.phone !== undefined && phoneKey(input.phone) !== current.phoneKey) ||
    (input.lat !== undefined && (input.lat !== current.lat || input.lng !== current.lng));
  if (changesIdentity && !input.confirmDuplicate) {
    const duplicates = await findDuplicates(
      {
        name: input.name !== undefined && nameKey(input.name) !== current.nameKey ? input.name : null,
        phone: input.phone !== undefined && phoneKey(input.phone) !== current.phoneKey ? input.phone : null,
        lat: input.lat !== undefined ? input.lat : null,
        lng: input.lng !== undefined ? input.lng : null,
      },
      id,
    );
    if (duplicates.length) {
      throw new HttpError(409, 'DUPLICATE_WARNING', 'A similar market already exists; resend with confirmDuplicate=true', {
        duplicates,
      });
    }
  }
  const data: Prisma.MarketUpdateInput = {};
  if (input.name !== undefined) {
    data.name = input.name;
    data.nameKey = nameKey(input.name);
  }
  if (input.phone !== undefined) {
    data.phone = input.phone;
    data.phoneKey = phoneKey(input.phone);
  }
  for (const k of ['ownerName', 'address', 'wilaya', 'municipality', 'lat', 'lng'] as const) {
    if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
  }
  const updated = await prisma.$transaction(async (tx) => {
    const m = await tx.market.update({ where: { id }, data, include: marketInclude });
    await audit(tx, actor.id, 'market', id, 'update', marketDto(current), marketDto(m));
    return m;
  });
  return marketDto(updated);
}

export async function archiveMarket(actor: Actor, id: string) {
  authorize(actor, 'markets.archive');
  const current = await loadVisibleMarket(actor, id);
  if (!current.isActive) throw new HttpError(409, 'ALREADY_ARCHIVED', 'Market is already archived');
  const updated = await prisma.$transaction(async (tx) => {
    const m = await tx.market.update({
      where: { id },
      data: { isActive: false, archivedById: actor.id, archivedAt: new Date() },
      include: marketInclude,
    });
    await audit(tx, actor.id, 'market', id, 'archive');
    return m;
  });
  return marketDto(updated);
}

export async function reactivateMarket(actor: Actor, id: string) {
  authorize(actor, 'markets.archive');
  const current = await loadVisibleMarket(actor, id);
  if (current.isActive) throw new HttpError(409, 'NOT_ARCHIVED', 'Market is not archived');
  const updated = await prisma.$transaction(async (tx) => {
    const m = await tx.market.update({
      where: { id },
      data: { isActive: true, archivedById: null, archivedAt: null },
      include: marketInclude,
    });
    await audit(tx, actor.id, 'market', id, 'reactivate');
    return m;
  });
  return marketDto(updated);
}

export async function assignMarket(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'markets.assign');
  const input = parse(assignSchema, body);
  const current = await loadVisibleMarket(actor, id);
  await assertAssignableEmployee(input.responsibleEmployeeId);
  const updated = await prisma.$transaction(async (tx) => {
    const m = await tx.market.update({
      where: { id },
      data: { responsibleEmployeeId: input.responsibleEmployeeId },
      include: marketInclude,
    });
    await audit(
      tx,
      actor.id,
      'market',
      id,
      'assign',
      { responsibleEmployeeId: current.responsibleEmployeeId },
      { responsibleEmployeeId: input.responsibleEmployeeId },
    );
    return m;
  });
  return marketDto(updated);
}

// ── notes ────────────────────────────────────────────────────────────────────

export async function listNotes(actor: Actor, marketId: string) {
  authorize(actor, 'notes.read');
  await loadVisibleMarket(actor, marketId);
  return prisma.marketNote.findMany({
    where: { marketId, deletedAt: null },
    include: noteInclude,
    orderBy: { createdAt: 'desc' },
  });
}

export async function createNote(actor: Actor, marketId: string, body: unknown) {
  authorize(actor, 'notes.write');
  const input = parse(noteCreateSchema, body);
  if (input.clientUuid) {
    const existing = await prisma.marketNote.findUnique({ where: { clientUuid: input.clientUuid }, include: noteInclude });
    if (existing) {
      if (existing.authorId !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'clientUuid belongs to another account');
      return { note: existing, created: false };
    }
  }
  const market = await loadVisibleMarket(actor, marketId);
  if (!market.isActive) throw new HttpError(409, 'MARKET_ARCHIVED', 'Market is archived');
  if (input.photoPath) await assertUploadExists(input.photoPath);
  try {
    const note = await prisma.$transaction(async (tx) => {
      const n = await tx.marketNote.create({
        data: {
          ...(input.clientUuid ? { id: input.clientUuid } : {}),
          marketId,
          authorId: actor.id,
          content: input.content,
          photoPath: input.photoPath ?? null,
          clientUuid: input.clientUuid ?? null,
        },
        include: noteInclude,
      });
      await audit(tx, actor.id, 'market_note', n.id, 'create', undefined, { marketId, content: n.content });
      return n;
    });
    return { note, created: true };
  } catch (err) {
    if (input.clientUuid && isUniqueViolationOn(err, ['clientUuid', 'id'])) {
      const existing = await prisma.marketNote.findUnique({ where: { clientUuid: input.clientUuid }, include: noteInclude });
      if (existing && existing.authorId === actor.id) return { note: existing, created: false };
      if (existing || isUniqueViolationOn(err, ['id'])) throw new HttpError(403, 'FORBIDDEN', 'clientUuid is already used by another record');
    }
    throw err;
  }
}

async function loadNote(actor: Actor, noteId: string) {
  const note = await prisma.marketNote.findUnique({ where: { id: noteId } });
  if (!note || note.deletedAt) throw new HttpError(404, 'NOT_FOUND', 'Note not found');
  await loadVisibleMarket(actor, note.marketId);
  return note;
}

/** Approved rule: any employee (and managers) may edit ANY note. Edits are attributed and audited. */
export async function updateNote(actor: Actor, noteId: string, body: unknown) {
  authorize(actor, 'notes.write');
  const input = parse(noteUpdateSchema, body);
  const note = await loadNote(actor, noteId);
  if (input.photoPath) await assertUploadExists(input.photoPath);
  return prisma.$transaction(async (tx) => {
    const n = await tx.marketNote.update({
      where: { id: noteId },
      data: {
        content: input.content,
        photoPath: input.photoPath,
        editedById: actor.id,
        editedAt: new Date(),
      },
      include: noteInclude,
    });
    await audit(
      tx,
      actor.id,
      'market_note',
      noteId,
      'update',
      { content: note.content, photoPath: note.photoPath },
      { content: n.content, photoPath: n.photoPath },
    );
    return n;
  });
}

/** Soft delete (kept for audit and offline sync tombstones): author or managers only. */
export async function deleteNote(actor: Actor, noteId: string) {
  authorize(actor, 'notes.write');
  const note = await loadNote(actor, noteId);
  if (note.authorId !== actor.id && !can(actor, 'notes.deleteAny')) {
    throw new HttpError(403, 'FORBIDDEN', 'Only the author or a manager can delete this note');
  }
  await prisma.$transaction(async (tx) => {
    await tx.marketNote.update({ where: { id: noteId }, data: { deletedAt: new Date(), editedById: actor.id } });
    await audit(tx, actor.id, 'market_note', noteId, 'delete', { content: note.content });
  });
}
