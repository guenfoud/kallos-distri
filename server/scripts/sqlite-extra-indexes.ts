/**
 * Applies prisma/sqlite-extra-indexes.sql to the SQLite database in DATABASE_URL.
 * Run after `prisma db push` (npm run db:push does both).
 */
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

export function splitSqlStatements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export async function applySqliteExtraIndexes(databaseUrl?: string): Promise<number> {
  const url = databaseUrl ?? process.env.DATABASE_URL;
  if (!url || !url.startsWith('file:')) {
    throw new Error('applySqliteExtraIndexes needs a SQLite DATABASE_URL (file:...)');
  }
  const sqlPath = path.resolve(__dirname, '..', 'prisma', 'sqlite-extra-indexes.sql');
  const statements = splitSqlStatements(fs.readFileSync(sqlPath, 'utf8'));
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const stmt of statements) {
      await prisma.$executeRawUnsafe(stmt);
    }
  } finally {
    await prisma.$disconnect();
  }
  return statements.length;
}

if (require.main === module) {
  try {
    process.loadEnvFile?.(path.resolve(__dirname, '..', '.env'));
  } catch {
    /* no .env file: rely on the environment */
  }
  applySqliteExtraIndexes()
    .then((n) => console.log(`Applied ${n} extra SQLite index statement(s).`))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
