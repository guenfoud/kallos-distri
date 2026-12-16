/**
 * Money is always an integer number of centimes (1 DA = 100 centimes).
 * The Android app implements the same functions (MoneyMath.kt) and unit-tests
 * them against the same vectors — keep both in step.
 */
import { HttpError } from './errors';

export type DiscountType = 'none' | 'fixed' | 'percent';

export const MAX_PERCENT_BP = 10_000; // 100.00 %

export function lineTotal(qty: number, unitPriceCentimes: number): number {
  return qty * unitPriceCentimes;
}

/**
 * Discount in centimes.
 *  - fixed:   discountValue is centimes; must not exceed the subtotal
 *  - percent: discountValue is basis points (250 = 2.50 %); rounded half-up
 */
export function discountCentimes(subtotal: number, type: DiscountType, value: number): number {
  if (type === 'none') return 0;
  if (!Number.isInteger(value) || value < 0) throw new HttpError(400, 'INVALID_DISCOUNT', 'Invalid discount value');
  if (type === 'fixed') {
    if (value > subtotal) throw new HttpError(400, 'DISCOUNT_EXCEEDS_SUBTOTAL', 'Discount exceeds the subtotal');
    return value;
  }
  if (value > MAX_PERCENT_BP) throw new HttpError(400, 'INVALID_DISCOUNT', 'Percent discount cannot exceed 100 %');
  return Math.floor((subtotal * value + 5_000) / 10_000);
}

export function orderTotals(
  lines: { qty: number; unitPriceCentimes: number }[],
  type: DiscountType,
  value: number,
): { subtotalCentimes: number; discountCentimes: number; totalCentimes: number } {
  const subtotal = lines.reduce((sum, l) => sum + lineTotal(l.qty, l.unitPriceCentimes), 0);
  if (!Number.isSafeInteger(subtotal)) throw new HttpError(400, 'AMOUNT_TOO_LARGE', 'Order amount is too large');
  const discount = discountCentimes(subtotal, type, value);
  return { subtotalCentimes: subtotal, discountCentimes: discount, totalCentimes: subtotal - discount };
}

/** 125050 → "1,250.50 DA" */
export function formatDZD(centimes: number): string {
  const negative = centimes < 0;
  const abs = Math.abs(centimes);
  const units = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${units}.${cents} DA`;
}
