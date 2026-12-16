import { Prisma, PrismaClient } from '@prisma/client';
import { config } from './config';

/**
 * SQLite allows a single writer. Interactive transactions on several pooled
 * connections can dead-lock each other (SQLITE_BUSY), so for SQLite the pool is
 * one connection: transactions are serialised, exactly what a single-file
 * development/test database needs. PostgreSQL keeps its normal pool and relies
 * on row locks + atomic compare-and-swap updates instead.
 */
function runtimeUrl(url: string): string {
  if (!url.startsWith('file:')) return url;
  if (/[?&]connection_limit=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'connection_limit=1';
}

export const prisma = new PrismaClient({
  datasources: { db: { url: runtimeUrl(config.databaseUrl) } },
  log: config.logLevel === 'silent' ? [] : ['error'],
});

export const isPostgres = config.isPostgres;

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient | Tx;

const TX_OPTIONS = { maxWait: 15_000, timeout: 30_000 } as const;

/**
 * Runs `fn` in an interactive transaction. Retries (up to 3 attempts) only on
 * P2034 — PostgreSQL serialization failures / deadlocks — never on business errors.
 */
export async function runTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    attempt++;
    try {
      return await prisma.$transaction(fn, TX_OPTIONS);
    } catch (err) {
      if (attempt < 3 && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') continue;
      throw err;
    }
  }
}

type LockableTable = 'User' | 'Invoice' | 'Order' | 'Product';

/**
 * PostgreSQL: SELECT ... FOR UPDATE on one row so concurrent transactions touching
 * the same aggregate queue up. SQLite: no-op (transactions are already serialised).
 * `table` comes from a fixed union — never from user input.
 */
export async function lockRow(tx: Tx, table: LockableTable, id: string): Promise<void> {
  if (!isPostgres) return;
  await tx.$queryRawUnsafe(`SELECT "id" FROM "${table}" WHERE "id" = $1 FOR UPDATE`, id);
}

/** Case-insensitive `contains` filter that works on both providers. */
export function icontains(value: string): Prisma.StringFilter {
  return (isPostgres ? { contains: value, mode: 'insensitive' } : { contains: value }) as Prisma.StringFilter;
}
