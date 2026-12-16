import { Prisma } from '@prisma/client';

export function isPrismaCode(err: unknown, code: string): err is Prisma.PrismaClientKnownRequestError {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;
}

function targetMatches(target: unknown, fields: string[]): boolean | null {
  if (target === undefined || target === null) return null;
  const items = Array.isArray(target) ? target.map(String) : [String(target)];
  return items.some((t) =>
    fields.some(
      (f) =>
        t === f ||
        t.endsWith(`_${f}_key`) ||
        t.includes(`.${f}`) ||
        (f === 'id' && (t.endsWith('_pkey') || t === 'PRIMARY')),
    ),
  );
}

/**
 * True when `err` is a unique-constraint violation (P2002) that can involve one of
 * `fields`. When the driver gives no target, returns true — callers MUST then
 * confirm by re-reading the row (never treat an unrelated violation as a dedup hit).
 */
export function isUniqueViolationOn(err: unknown, fields: string[]): boolean {
  if (!isPrismaCode(err, 'P2002')) return false;
  const m = targetMatches((err.meta as { target?: unknown } | undefined)?.target, fields);
  return m === null ? true : m;
}
