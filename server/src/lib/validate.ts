import { z } from 'zod';
import { HttpError } from './errors';

/** Parses `data` with `schema`; on failure throws 400 VALIDATION with field paths (no internals). */
export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(
      400,
      'VALIDATION',
      'Invalid request',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

export const zId = z.string().trim().min(1).max(64);
export const zUuid = z.string().uuid();
export const zCentimes = z.number().int().min(0).max(100_000_000_000);
export const zPositiveCentimes = z.number().int().min(1).max(100_000_000_000);
export const zText = (max: number) => z.string().trim().max(max);
export const zOptText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v));

/** Query-string boolean: "true"/"1" → true, "false"/"0" → false. */
export const zBoolQuery = z.preprocess((v) => {
  if (v === 'true' || v === '1' || v === true) return true;
  if (v === 'false' || v === '0' || v === false) return false;
  return v;
}, z.boolean());

/** ISO date-time or YYYY-MM-DD (interpreted in the company time zone by the services). */
export const zDateish = z
  .string()
  .trim()
  .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isNaN(Date.parse(v)), 'Invalid date');

export const zPagination = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
};

export const zUploadPath = z
  .string()
  .trim()
  .regex(/^\/uploads\/files\/[a-f0-9-]{36}\.(jpg|png|webp)$/, 'Must be a path returned by POST /uploads/image');

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export function pageArgs(q: { page: number; pageSize: number }) {
  return { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
}
