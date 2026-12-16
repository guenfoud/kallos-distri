import { z } from 'zod';
import { config } from '../config';
import { prisma } from '../db';
import { HttpError } from '../lib/errors';
import type { Actor } from '../lib/permissions';
import { parse } from '../lib/validate';
import { LEGAL_DOCUMENTS, type LegalDocKey, type LegalLang } from '../legal/documents';

export function currentVersions(): Record<LegalDocKey, string> {
  return { terms: config.legalVersions.terms, privacy: config.legalVersions.privacy };
}

export async function legalStatus(userId: string) {
  const versions = currentVersions();
  const rows = await prisma.legalAcceptance.findMany({
    where: {
      userId,
      OR: [
        { document: 'terms', version: versions.terms },
        { document: 'privacy', version: versions.privacy },
      ],
    },
    select: { document: true },
  });
  const terms = rows.some((r) => r.document === 'terms');
  const privacy = rows.some((r) => r.document === 'privacy');
  return {
    accepted: terms && privacy,
    termsAccepted: terms,
    privacyAccepted: privacy,
    termsVersion: versions.terms,
    privacyVersion: versions.privacy,
  };
}

export function getDocument(doc: LegalDocKey, lang: string | undefined) {
  const l: LegalLang = lang === 'ar' || lang === 'fr' || lang === 'en' ? lang : 'en';
  const d = LEGAL_DOCUMENTS[doc];
  return { document: doc, version: currentVersions()[doc], language: l, title: d.title[l], content: d.content[l] };
}

const acceptSchema = z.object({
  document: z.enum(['terms', 'privacy']),
  version: z.string().trim().min(1).max(40),
});

export async function accept(actor: Actor, body: unknown) {
  const input = parse(acceptSchema, body);
  const current = currentVersions()[input.document];
  if (input.version !== current) {
    throw new HttpError(409, 'LEGAL_VERSION_OUTDATED', `Current ${input.document} version is ${current}`);
  }
  await prisma.legalAcceptance.upsert({
    where: { userId_document_version: { userId: actor.id, document: input.document, version: current } },
    create: { userId: actor.id, document: input.document, version: current },
    update: {},
  });
  return legalStatus(actor.id);
}
