/**
 * Money math, identical to server/src/lib/money.ts and android MoneyMath.kt
 * (checked against shared/money-vectors.json by `npm run test:money`).
 * Money is an integer number of centimes; percent discounts are basis points.
 * The server always recomputes totals — the client values are previews.
 */
import type { DiscountType } from '../types';

export const MAX_PERCENT_BP = 10_000;

export class MoneyError extends Error {
  readonly code: 'INVALID_DISCOUNT' | 'DISCOUNT_EXCEEDS_SUBTOTAL' | 'AMOUNT_TOO_LARGE';
  constructor(code: MoneyError['code']) {
    super(code);
    this.code = code;
  }
}

export function discountCentimes(subtotal: number, type: DiscountType, value: number): number {
  if (type === 'none') return 0;
  if (!Number.isInteger(value) || value < 0) throw new MoneyError('INVALID_DISCOUNT');
  if (type === 'fixed') {
    if (value > subtotal) throw new MoneyError('DISCOUNT_EXCEEDS_SUBTOTAL');
    return value;
  }
  if (value > MAX_PERCENT_BP) throw new MoneyError('INVALID_DISCOUNT');
  return Math.floor((subtotal * value + 5_000) / 10_000);
}

export function orderTotals(
  lines: { qty: number; unitPriceCentimes: number }[],
  type: DiscountType,
  value: number,
): { subtotalCentimes: number; discountCentimes: number; totalCentimes: number } {
  const subtotal = lines.reduce((sum, l) => sum + l.qty * l.unitPriceCentimes, 0);
  if (!Number.isSafeInteger(subtotal)) throw new MoneyError('AMOUNT_TOO_LARGE');
  const discount = discountCentimes(subtotal, type, value);
  return { subtotalCentimes: subtotal, discountCentimes: discount, totalCentimes: subtotal - discount };
}

/** 125050 → "1,250.50 DA" (same text in every language; wrap in dir="ltr"). */
export function formatDZD(centimes: number): string {
  const negative = centimes < 0;
  const abs = Math.abs(centimes);
  const units = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${units}.${cents} DA`;
}

/** Centimes → editable text without separators: 125050 → "1250.50". */
export function centimesToInput(centimes: number | null | undefined): string {
  if (centimes === null || centimes === undefined) return '';
  const abs = Math.abs(centimes);
  return `${centimes < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * Parses a DA amount typed by a person into integer centimes without floating
 * point: "1250", "1250.5", "1 250,50", "1,250.50" → 125050. Returns null when invalid.
 */
export function parseDA(input: string): number | null {
  let s = input.trim().replace(/\s| | /g, '').replace(/DA$/i, '');
  if (!s) return null;
  // "1,250.50" (comma thousands) vs "1250,50" (comma decimal)
  if (s.includes('.') && s.includes(',')) s = s.replace(/,/g, '');
  else if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const m = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const value = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(value) ? value : null;
}

/** "12.5" → 1250 basis points; null when invalid or above 100 %. */
export function parsePercentBp(input: string): number | null {
  const s = input.replace(/[\s  %٪]/g, '').replace(',', '.');
  const m = /^(\d{1,3})(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp <= MAX_PERCENT_BP ? bp : null;
}

/** 1250 → "12.50 %" */
export function formatPercentBp(bp: number): string {
  return `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, '0')} %`;
}
