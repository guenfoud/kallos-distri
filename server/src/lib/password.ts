import crypto from 'node:crypto';
import argon2 from 'argon2';
import { config } from '../config';
import { HttpError } from './errors';

// OWASP argon2id baseline (19 MiB, t=2, p=1). Tests use cheap parameters for speed only.
const HASH_OPTIONS = config.isTest
  ? ({ type: argon2.argon2id, memoryCost: 1024, timeCost: 1, parallelism: 1 } as const)
  : ({ type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const);

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, HASH_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/** Burns the same work as a real verification so unknown logins are not distinguishable by timing. */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword(crypto.randomBytes(16).toString('hex'));
  await verifyPassword(await dummyHash, password);
  return false;
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const ALL = UPPER + LOWER + DIGITS;

/** 12-character temporary password without ambiguous characters (0/O, 1/l/I). */
export function generateTemporaryPassword(length = 12): string {
  const pick = (set: string) => set[crypto.randomInt(set.length)];
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS)];
  while (chars.length < length) chars.push(pick(ALL));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/** Password policy: 8–128 chars, at least one letter (any script) and one digit, not the username. */
export function assertPasswordPolicy(password: string, username: string): void {
  const ok =
    password.length >= 8 &&
    password.length <= 128 &&
    /\p{L}/u.test(password) &&
    /\p{Nd}/u.test(password) &&
    password.toLowerCase() !== username.toLowerCase();
  if (!ok) {
    throw new HttpError(
      400,
      'WEAK_PASSWORD',
      'Password must be 8–128 characters with at least one letter and one digit, and differ from the username',
    );
  }
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
