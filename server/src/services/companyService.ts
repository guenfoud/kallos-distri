import { z } from 'zod';
import { config } from '../config';
import { prisma, type Db } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { authorize, type Actor } from '../lib/permissions';
import { isValidTimeZone } from '../lib/time';
import { parse, zOptText, zUploadPath } from '../lib/validate';
import { assertUploadExists } from './uploadService';

let cachedTz: { tz: string; at: number } | null = null;

export async function getCompanySettings(db: Db = prisma) {
  const existing = await db.companySettings.findUnique({ where: { id: 1 } });
  if (existing) return existing;
  return db.companySettings.upsert({
    where: { id: 1 },
    create: { id: 1, timezone: config.defaultTimezone },
    update: {},
  });
}

/** Company time zone (cached 60 s). Used for day boundaries, numbering months and reports. */
export async function companyTimezone(): Promise<string> {
  if (cachedTz && Date.now() - cachedTz.at < 60_000) return cachedTz.tz;
  const s = await getCompanySettings();
  cachedTz = { tz: s.timezone, at: Date.now() };
  return s.timezone;
}

export function invalidateCompanyCache() {
  cachedTz = null;
}

export const companyUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  logoPath: zUploadPath.nullish(),
  address: zOptText(300),
  phone: zOptText(40),
  timezone: z
    .string()
    .trim()
    .refine(isValidTimeZone, 'Unknown IANA time zone')
    .optional(),
});

export async function updateCompanySettings(actor: Actor, body: unknown) {
  authorize(actor, 'settings.company.write');
  const input = parse(companyUpdateSchema, body);
  if (input.logoPath) await assertUploadExists(input.logoPath);
  const before = await getCompanySettings();
  const updated = await prisma.companySettings.update({ where: { id: 1 }, data: input });
  await audit(prisma, actor.id, 'company_settings', '1', 'update', before, updated);
  invalidateCompanyCache();
  return updated;
}
