import { describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { verifyPassword } from '../src/lib/password';
import { ensureFirstCeo } from '../src/services/bootstrapService';
import { createUser } from './helpers';

/** A stand-in database with `userCount` accounts that records what would be written. */
function fakeDb(userCount: number) {
  const creates: { data: Record<string, unknown> }[] = [];
  const upserts: unknown[] = [];
  const db = {
    user: {
      count: async () => userCount,
      create: async (args: { data: Record<string, unknown> }) => {
        creates.push(args);
        return { id: 'new' };
      },
    },
    companySettings: {
      upsert: async (args: unknown) => {
        upserts.push(args);
        return {};
      },
    },
  };
  return { db: db as unknown as NonNullable<Parameters<typeof ensureFirstCeo>[1]>, creates, upserts };
}

describe('first CEO account on a new deployment (SEED_CEO_PASSWORD)', () => {
  it('creates the ceo account with that temporary password when the database has no account', async () => {
    const { db, creates, upserts } = fakeDb(0);
    expect(await ensureFirstCeo('Temporary-pass-2026', db)).toBe('created');
    expect(upserts).toHaveLength(1);
    expect(creates).toHaveLength(1);
    const data = creates[0].data;
    expect(data).toMatchObject({ username: 'ceo', role: 'ceo', mustChangePassword: true });
    expect(await verifyPassword(String(data.passwordHash), 'Temporary-pass-2026')).toBe(true);
  });

  it('does nothing once any account exists', async () => {
    const { db, creates } = fakeDb(3);
    expect(await ensureFirstCeo('Temporary-pass-2026', db)).toBe('accounts-exist');
    expect(creates).toHaveLength(0);

    // The real database, with at least one account.
    await createUser('employee');
    const before = await prisma.user.count();
    expect(await ensureFirstCeo('Temporary-pass-2026')).toBe('accounts-exist');
    expect(await prisma.user.count()).toBe(before);
  });

  it('needs the variable, and refuses a weak password', async () => {
    const cases: [string | undefined, string][] = [
      [undefined, 'no-password'],
      ['', 'no-password'],
      ['Short-pass1', 'weak-password'], // 11 characters
      ['only-letters-here', 'weak-password'],
      ['123456789012', 'weak-password'],
    ];
    for (const [password, result] of cases) {
      const { db, creates } = fakeDb(0);
      expect(await ensureFirstCeo(password, db)).toBe(result);
      expect(creates).toHaveLength(0);
    }
  });
});
