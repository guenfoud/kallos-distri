/**
 * Keeps prisma/schema.prisma (SQLite) and prisma/schema.postgres.prisma (PostgreSQL)
 * in step. Everything from the "MODELS" marker down must be byte-identical.
 *
 *   npx tsx scripts/schemas.ts --check   exit 1 when the model sections differ
 *   npx tsx scripts/schemas.ts --write   regenerate schema.postgres.prisma from schema.prisma
 */
import fs from 'node:fs';
import path from 'node:path';

const MARKER = '// ── MODELS';
const root = path.resolve(__dirname, '..');
const sqlitePath = path.join(root, 'prisma', 'schema.prisma');
const pgPath = path.join(root, 'prisma', 'schema.postgres.prisma');

const PG_HEADER = `// Kallos Distri — Prisma schema (PostgreSQL: staging / production, e.g. Neon).
//
// Generated from schema.prisma by \`npm run schema:sync\`. The model section MUST stay
// identical to schema.prisma; only the datasource block differs.
//
// DATABASE_URL        pooled connection string, used by the running API
// DIRECT_DATABASE_URL direct (non-pooled) connection string, used by \`prisma migrate\`

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_DATABASE_URL")
}

`;

export function modelSection(text: string): string {
  const i = text.indexOf(MARKER);
  if (i < 0) throw new Error(`Marker "${MARKER}" not found`);
  return text.slice(i).replace(/\r\n/g, '\n');
}

export function schemasInSync(): { ok: boolean; sqlite: string; pg: string } {
  const sqlite = modelSection(fs.readFileSync(sqlitePath, 'utf8'));
  const pg = fs.existsSync(pgPath) ? modelSection(fs.readFileSync(pgPath, 'utf8')) : '';
  return { ok: sqlite === pg, sqlite, pg };
}

function main() {
  const mode = process.argv[2];
  if (mode === '--write') {
    const sqlite = modelSection(fs.readFileSync(sqlitePath, 'utf8'));
    fs.writeFileSync(pgPath, PG_HEADER + sqlite);
    console.log('schema.postgres.prisma regenerated from schema.prisma');
    return;
  }
  const { ok } = schemasInSync();
  if (!ok) {
    console.error('schema.prisma and schema.postgres.prisma model sections differ. Run: npm run schema:sync');
    process.exit(1);
  }
  console.log('Prisma schemas are in sync.');
}

if (require.main === module) main();
