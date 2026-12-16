/**
 * Runs the whole test suite against PostgreSQL, the production engine: real row
 * locks, real concurrent connections, and the real migration SQL.
 *
 * TEST_DATABASE_URL must point at a NEW, EMPTY database whose name contains
 * "test" (migrations are applied with `prisma migrate deploy`; nothing is wiped,
 * so create a fresh database for every run). PowerShell example:
 *   $env:TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/kallos_test_1"; npm run test:pg
 */
import { spawnSync } from 'node:child_process';

if (!process.env.TEST_DATABASE_URL) {
  console.error('Set TEST_DATABASE_URL to a new, empty PostgreSQL database whose name contains "test".');
  process.exit(2);
}

const run = (cmd: string) => spawnSync(cmd, { stdio: 'inherit', shell: true, env: process.env }).status ?? 1;

let status = run('npx prisma generate --schema prisma/schema.postgres.prisma');
if (status !== 0) {
  console.error('\nprisma generate failed. On Windows a running `npm run dev` locks the Prisma engine file: stop it and retry.');
}
if (status === 0) status = run('npx vitest run');
// Leave the default SQLite client generated for local development.
run('npx prisma generate');
process.exit(status);
