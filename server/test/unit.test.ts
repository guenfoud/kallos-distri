import fs from 'node:fs';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { schemasInSync } from '../scripts/schemas';
import { HttpError } from '../src/lib/errors';
import { discountCentimes, formatDZD, orderTotals, type DiscountType } from '../src/lib/money';
import { distanceMeters, nameKey, phoneKey } from '../src/lib/normalize';
import { assertPasswordPolicy, generateTemporaryPassword, hashPassword, verifyPassword } from '../src/lib/password';
import { isUniqueViolationOn } from '../src/lib/prismaErrors';
import { formatDocumentNumber } from '../src/lib/sequence';
import { addLocalDays, localDateKey, parseDateish, periodRange, startOfLocalDay, yyyymm } from '../src/lib/time';
import { sniffImage } from '../src/services/uploadService';
import { JPEG_HEADER, PNG_1PX, WEBP_HEADER } from './helpers';

interface Vectors {
  discount: { subtotal: number; type: DiscountType; value: number; expected: number }[];
  discountErrors: { subtotal: number; type: DiscountType; value: number; code: string }[];
  orders: {
    lines: { qty: number; unitPriceCentimes: number }[];
    type: DiscountType;
    value: number;
    subtotal: number;
    discount: number;
    total: number;
  }[];
  format: { centimes: number; text: string }[];
}

const vectors = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../shared/money-vectors.json'), 'utf8'),
) as Vectors;

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof HttpError ? err.code : 'NOT_HTTP_ERROR';
  }
  return undefined;
}

describe('money (shared vectors with web and Android)', () => {
  it.each(vectors.discount)('discount $type $value on $subtotal → $expected', (v) => {
    expect(discountCentimes(v.subtotal, v.type, v.value)).toBe(v.expected);
  });
  it.each(vectors.discountErrors)('discount $type $value on $subtotal → $code', (v) => {
    expect(errorCode(() => discountCentimes(v.subtotal, v.type, v.value))).toBe(v.code);
  });
  it.each(vectors.orders)('order totals ($type $value)', (v) => {
    expect(orderTotals(v.lines, v.type, v.value)).toEqual({
      subtotalCentimes: v.subtotal,
      discountCentimes: v.discount,
      totalCentimes: v.total,
    });
  });
  it.each(vectors.format)('formatDZD($centimes) = $text', (v) => {
    expect(formatDZD(v.centimes)).toBe(v.text);
  });
  it('refuses totals beyond safe integers', () => {
    expect(errorCode(() => orderTotals([{ qty: 2 ** 30, unitPriceCentimes: 2 ** 30 }], 'none', 0))).toBe('AMOUNT_TOO_LARGE');
  });
});

describe('company time zone helpers', () => {
  const ALG = 'Africa/Algiers'; // UTC+1, no DST

  it('local day boundaries', () => {
    expect(startOfLocalDay(new Date('2026-12-15T23:30:00Z'), ALG).toISOString()).toBe('2026-12-15T23:00:00.000Z');
    expect(startOfLocalDay(new Date('2026-12-15T22:59:59Z'), ALG).toISOString()).toBe('2026-12-14T23:00:00.000Z');
    expect(localDateKey(new Date('2026-12-15T23:30:00Z'), ALG)).toBe('2026-12-16');
  });

  it('document numbering uses the company-local month', () => {
    expect(yyyymm(new Date('2026-12-31T23:30:00Z'), ALG)).toBe('202701');
    expect(formatDocumentNumber('ORD', '202612', 7)).toBe('ORD-202612-00007');
    expect(formatDocumentNumber('INV', '202701', 123456)).toBe('INV-202701-123456');
  });

  it('handles DST days (23 h and 25 h) in zones that have them', () => {
    const PARIS = 'Europe/Paris';
    const spring = startOfLocalDay(new Date('2026-03-29T12:00:00Z'), PARIS);
    expect(spring.toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(addLocalDays(spring, 1, PARIS).toISOString()).toBe('2026-03-29T22:00:00.000Z');
    const autumn = startOfLocalDay(new Date('2026-10-25T12:00:00Z'), PARIS);
    expect(autumn.toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(addLocalDays(autumn, 1, PARIS).toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });

  it('reporting periods (weeks start on Sunday)', () => {
    const now = new Date('2026-12-15T09:00:00Z'); // Tuesday 10:00 in Algiers
    expect(periodRange('today', ALG, now)).toEqual({
      from: new Date('2026-12-14T23:00:00Z'),
      to: new Date('2026-12-15T23:00:00Z'),
    });
    expect(periodRange('yesterday', ALG, now).from.toISOString()).toBe('2026-12-13T23:00:00.000Z');
    expect(periodRange('week', ALG, now).from.toISOString()).toBe('2026-12-12T23:00:00.000Z'); // Sunday 13th
    expect(periodRange('month', ALG, now).from.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(periodRange('year', ALG, now).from.toISOString()).toBe('2025-12-31T23:00:00.000Z');
    expect(periodRange('custom', ALG, now, { from: '2026-12-01', to: '2026-12-15' })).toEqual({
      from: new Date('2026-11-30T23:00:00Z'),
      to: new Date('2026-12-15T23:00:00Z'),
    });
    expect(errorCode(() => periodRange('custom', ALG, now, { from: '2026-12-01' }))).toBe('INVALID_PERIOD');
    expect(errorCode(() => periodRange('custom', ALG, now, { from: '2026-12-15', to: '2026-12-01' }))).toBe('INVALID_PERIOD');
  });

  it('parses local dates and ISO instants', () => {
    expect(parseDateish('2026-12-15', ALG).toISOString()).toBe('2026-12-14T23:00:00.000Z');
    expect(parseDateish('2026-12-15', ALG, true).toISOString()).toBe('2026-12-15T23:00:00.000Z');
    expect(parseDateish('2026-12-15T08:00:00Z', ALG).toISOString()).toBe('2026-12-15T08:00:00.000Z');
    expect(errorCode(() => parseDateish('next tuesday', ALG))).toBe('VALIDATION');
  });
});

describe('normalisation', () => {
  it('phone keys ignore formatting and the Algerian country code', () => {
    for (const p of ['0661234567', '0661 23 45 67', '0661-23-45-67', '+213 661 23 45 67', '00213661234567', '+213661234567']) {
      expect(phoneKey(p)).toBe('0661234567');
    }
    expect(phoneKey('')).toBeNull();
    expect(phoneKey(null)).toBeNull();
  });

  it('name keys ignore case, spacing and Unicode width', () => {
    expect(nameKey('  Supérette   El  Amel ')).toBe('supérette el amel');
    expect(nameKey('ＡＢＣ Market')).toBe('abc market');
    expect(nameKey('سوبيرات  الأمل')).toBe('سوبيرات الأمل');
  });

  it('distances', () => {
    expect(distanceMeters(36.75, 3.06, 36.75, 3.06)).toBe(0);
    expect(distanceMeters(0, 0, 1, 0)).toBeCloseTo(111_195, -2);
    expect(distanceMeters(36.75, 3.06, 36.7502, 3.06)).toBeCloseTo(22.2, 0);
  });
});

describe('passwords', () => {
  it('policy: 8–128 chars, a letter and a digit, not the username', () => {
    const weak = ['short1A', 'onlyletters', '12345678', 'x'.repeat(128) + '1', 'Alice2026'];
    for (const p of weak) expect(errorCode(() => assertPasswordPolicy(p, 'alice2026'))).toBe('WEAK_PASSWORD');
    for (const p of ['Passw0rd', 'correct horse 7', 'كلمةسر2026']) expect(errorCode(() => assertPasswordPolicy(p, 'alice'))).toBeUndefined();
  });

  it('temporary passwords satisfy the policy and avoid ambiguous characters', () => {
    for (let i = 0; i < 50; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(12);
      expect(p).not.toMatch(/[0O1lI]/);
      expect(errorCode(() => assertPasswordPolicy(p, 'someone'))).toBeUndefined();
    }
  });

  it('argon2id hashes verify and never contain the password', async () => {
    const hash = await hashPassword('Passw0rd-unit');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain('Passw0rd-unit');
    expect(await verifyPassword(hash, 'Passw0rd-unit')).toBe(true);
    expect(await verifyPassword(hash, 'passw0rd-unit')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });
});

describe('unique-violation classification (dedup safety)', () => {
  const p2002 = (target?: unknown) =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: Prisma.prismaVersion.client,
      meta: target === undefined ? undefined : { target },
    });

  it('matches only the named fields', () => {
    expect(isUniqueViolationOn(p2002(['clientUuid']), ['clientUuid'])).toBe(true);
    expect(isUniqueViolationOn(p2002('Order_clientUuid_key'), ['clientUuid'])).toBe(true);
    expect(isUniqueViolationOn(p2002('Order_pkey'), ['id'])).toBe(true);
    expect(isUniqueViolationOn(p2002(['orderNumber']), ['clientUuid', 'id'])).toBe(false);
    expect(isUniqueViolationOn(p2002('Order_orderNumber_key'), ['clientUuid', 'id'])).toBe(false);
  });

  it('an unknown target is only a candidate (callers re-read by clientUuid)', () => {
    expect(isUniqueViolationOn(p2002(), ['clientUuid'])).toBe(true);
    expect(isUniqueViolationOn(new Error('P2002'), ['clientUuid'])).toBe(false);
  });
});

describe('image sniffing', () => {
  it('recognises JPEG, PNG and WebP signatures only', () => {
    expect(sniffImage(JPEG_HEADER)?.ext).toBe('jpg');
    expect(sniffImage(PNG_1PX)?.ext).toBe('png');
    expect(sniffImage(WEBP_HEADER)?.ext).toBe('webp');
    expect(sniffImage(Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVE'))).toBeNull();
    expect(sniffImage(Buffer.from('<svg/>'))).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
  });
});

describe('Prisma schemas', () => {
  it('SQLite and PostgreSQL schemas declare identical models', () => {
    const r = schemasInSync();
    expect(r.pg.length).toBeGreaterThan(0);
    expect(r.ok).toBe(true);
  });
});
