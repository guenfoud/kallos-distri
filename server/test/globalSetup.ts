/**
 * Creates a fresh test database once per run.
 *
 * Default (SQLite): deletes prisma/test.db, runs `prisma db push` from schema.prisma,
 * then applies the raw SQLite indexes (null-safe StockLevel uniqueness, one open
 * visit per employee).
 *
 * PostgreSQL (`npm run test:pg`, TEST_DATABASE_URL set): `prisma migrate deploy`
 * with the production schema and migrations, so the real migration SQL is tested too.
 * Nothing is ever wiped: the URL must name a NEW, EMPTY database whose name contains
 * "test" (create a fresh one for every run, e.g. a new Neon branch or `createdb`).
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const SQLITE_TEST_URL = 'file:./test.db';

export default async function setup() {
  const root = process.cwd();
  const pgUrl = process.env.TEST_DATABASE_URL;

  if (pgUrl) {
    const u = new URL(pgUrl);
    if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error('TEST_DATABASE_URL must be a postgresql:// URL');
    if (!/test/i.test(u.pathname)) {
      throw new Error('TEST_DATABASE_URL must name a dedicated database whose name contains "test"');
    }
    execSync('npx prisma migrate deploy --schema prisma/schema.postgres.prisma', {
      cwd: root,
      env: { ...process.env, DATABASE_URL: pgUrl, DIRECT_DATABASE_URL: pgUrl },
      stdio: 'pipe',
    });
    const prisma = new PrismaClient({ datasources: { db: { url: pgUrl } } });
    try {
      if ((await prisma.user.count()) > 0) {
        throw new Error('The PostgreSQL test database already holds data: create a fresh, empty one for each run');
      }
    } finally {
      await prisma.$disconnect();
    }
    return;
  }

  const dbFile = path.join(root, 'prisma', 'test.db');
  for (const suffix of ['', '-journal', '-wal', '-shm']) fs.rmSync(dbFile + suffix, { force: true });

  execSync('npx prisma db push --skip-generate --accept-data-loss', {
    cwd: root,
    env: { ...process.env, DATABASE_URL: SQLITE_TEST_URL },
    stdio: 'pipe',
  });

  const sql = fs.readFileSync(path.join(root, 'prisma', 'sqlite-extra-indexes.sql'), 'utf8');
  const statements = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const prisma = new PrismaClient({ datasources: { db: { url: SQLITE_TEST_URL } } });
  try {
    for (const stmt of statements) await prisma.$executeRawUnsafe(stmt);
  } finally {
    await prisma.$disconnect();
  }
}
