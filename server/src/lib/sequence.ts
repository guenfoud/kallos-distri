import type { Tx } from '../db';

/**
 * Next value of a document sequence, e.g. key "ORD-202612" → 1, 2, 3 ...
 * A single native upsert (INSERT ... ON CONFLICT DO UPDATE SET value = value + 1)
 * executed INSIDE the caller's transaction: the row lock serialises concurrent
 * orders and a rolled-back order also rolls back its number (no gaps from failures).
 */
export async function nextSequenceValue(tx: Tx, key: string): Promise<number> {
  const row = await tx.documentSequence.upsert({
    where: { id: key },
    create: { id: key, value: 1 },
    update: { value: { increment: 1 } },
  });
  return row.value;
}

export function formatDocumentNumber(prefix: 'ORD' | 'INV', yearMonth: string, value: number): string {
  return `${prefix}-${yearMonth}-${String(value).padStart(5, '0')}`;
}
