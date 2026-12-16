import { config } from '../config';
import { prisma } from '../db';
import { logger } from '../lib/logger';
import { assertPasswordPolicy, hashPassword } from '../lib/password';
import { isPrismaCode } from '../lib/prismaErrors';

export type FirstCeoResult = 'created' | 'accounts-exist' | 'no-password' | 'weak-password';
type Db = Pick<typeof prisma, 'user' | 'companySettings'>;

/** The account is reachable from the internet before its owner signs in: ask for more than the usual minimum. */
export const FIRST_CEO_MIN_LENGTH = 12;

/**
 * First start of a new deployment: when the database has no account at all and
 * SEED_CEO_PASSWORD is set, creates the company settings and the `ceo` account with that
 * temporary password (it must be changed at the first sign-in). Nothing has to be run
 * against the production database by hand. Once any account exists this does nothing, so
 * the variable can stay set; remove it after the first sign-in anyway.
 */
export async function ensureFirstCeo(password = process.env.SEED_CEO_PASSWORD, db: Db = prisma): Promise<FirstCeoResult> {
  if ((await db.user.count()) > 0) return 'accounts-exist';
  if (!password) {
    logger.info('No accounts yet: set SEED_CEO_PASSWORD and restart to create the first CEO account');
    return 'no-password';
  }
  try {
    if (password.length < FIRST_CEO_MIN_LENGTH) throw new Error('too short');
    assertPasswordPolicy(password, 'ceo');
  } catch {
    logger.error(
      `SEED_CEO_PASSWORD is too weak: use at least ${FIRST_CEO_MIN_LENGTH} characters with letters and digits. No account was created.`,
    );
    return 'weak-password';
  }
  await db.companySettings.upsert({
    where: { id: 1 },
    create: { id: 1, name: 'Kallos Distri', timezone: config.defaultTimezone },
    update: {},
  });
  try {
    await db.user.create({
      data: {
        username: 'ceo',
        displayName: 'CEO',
        role: 'ceo',
        passwordHash: await hashPassword(password),
        mustChangePassword: true,
        preferences: { create: {} },
      },
    });
  } catch (err) {
    // Another instance created it at the same moment.
    if (isPrismaCode(err, 'P2002')) return 'accounts-exist';
    throw err;
  }
  logger.info('First CEO account created: sign in as "ceo" with SEED_CEO_PASSWORD, choose a new password, then remove SEED_CEO_PASSWORD');
  return 'created';
}
