# Server (`server/`)

REST API for the web dashboard and the Android app: Node.js (≥ 20.19) + TypeScript,
Express 5, Prisma 6, zod, argon2id, JWT. Base path `/api/v1`; the endpoints are listed in
[API.md](API.md), the rules they enforce in [BUSINESS_RULES.md](BUSINESS_RULES.md).

## Run it locally

```powershell
cd server
npm ci
Copy-Item .env.example .env      # local defaults: SQLite, port 4000
npm run db:setup                 # creates prisma/dev.db and the first CEO account
npm run dev                      # http://localhost:4000, restarts on changes
```

`db:setup` prints the CEO's temporary password once (or uses `SEED_CEO_PASSWORD`). It must be
changed at the first sign-in.

### Demo data

`npm run db:seed:demo` adds demo accounts (one per role: `superviser1`, `stocker1`,
`employee1`, `employee2`), a catalogue with stock and batches, and markets around Algiers.
Each account gets a random temporary password, printed once. Never run it against
production.

## Configuration

All settings are environment variables; `server/.env` is read in development only and is
git-ignored. [.env.example](../server/.env.example) documents each one. The important ones:

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | `production` turns on the strict checks below |
| `PORT` | `4000` | |
| `DATABASE_URL` | `file:./dev.db` | PostgreSQL in production (Neon pooled URL) |
| `DIRECT_DATABASE_URL` | – | PostgreSQL direct URL, used by migrations |
| `JWT_SECRET` | random in dev | **required** in production, 32+ characters |
| `ACCESS_TOKEN_TTL_SEC` / `REFRESH_TOKEN_TTL_DAYS` | `900` / `7` | |
| `CORS_ORIGINS` | localhost:5173 in dev | comma-separated exact origins; empty in production means no browser access |
| `TRUST_PROXY` | – | `1` behind Render's proxy (correct client IP for rate limits) |
| `REQUIRE_HTTPS` | `true` in production | refuses plain-HTTP requests (health check excepted) |
| `UPLOAD_DRIVER` | `db` | `db` (PostgreSQL / SQLite) or `fs` (`UPLOAD_DIR`, outside the web root) |
| `COMPANY_TIMEZONE` | `Africa/Algiers` | company-local days, months and midnight |
| `LOGIN_RATE_LIMIT` / `LOGIN_RATE_LIMIT_PER_IP` | `10` / `100` | attempts per minute |
| `LOCATION_MIN_INTERVAL_SEC` | `10` | minimum time between two location updates |
| `TERMS_VERSION` / `PRIVACY_VERSION` | built-in | raise to make everyone accept again |
| `JSON_BODY_LIMIT` | `1mb` | larger JSON bodies get `413 PAYLOAD_TOO_LARGE` |
| `LOG_LEVEL` | `info` | `silent`, `error` or `info` (one JSON line per request, no bodies) |
| `SCHEDULER_ENABLED` | `true` | visit auto-close and token clean-up (off in tests) |
| `SEED_CEO_PASSWORD` | – | temporary password of the first `ceo` account: used by `db:seed`, and at server start while the database has no account (12+ characters; see [DEPLOY.md](DEPLOY.md#first-ceo-account)) |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | development server with reload (SQLite) |
| `npm test` | full test suite on a fresh SQLite test database |
| `npm run test:pg` | the same suite on PostgreSQL (see below) |
| `npm run typecheck` | TypeScript check |
| `npm run build` | PostgreSQL Prisma client + compile to `dist/` (production) |
| `npm start` | `prisma migrate deploy`, then `node dist/index.js` (production) |
| `npm run db:setup` | SQLite schema + extra indexes + first CEO account |
| `npm run db:seed` / `db:seed:demo` | first CEO account / demo data |
| `npm run db:pg:migrate` | apply PostgreSQL migrations |
| `npm run schema:check` / `schema:sync` | keep `schema.postgres.prisma` identical to `schema.prisma` except the datasource |

## Code layout

```
server/
  prisma/
    schema.prisma            SQLite (development, tests)
    schema.postgres.prisma   PostgreSQL (production) — same models
    migrations/              PostgreSQL migrations (applied by npm start)
    sqlite-extra-indexes.sql partial / null-safe unique indexes Prisma cannot express in SQLite
    seed.ts
  src/
    index.ts                 starts HTTP server + scheduler
    app.ts                   middleware order, routers, health check
    config.ts                environment → typed config (fails fast in production)
    routes/                  thin Express routers: parse request, call a service, send JSON
    services/                all business logic; each function authorizes, validates (zod),
                             runs its own transaction
    lib/                     permissions, errors, money, sequences, audit, jwt, password, time
    middleware/              auth, rate limits, security headers, HTTPS, CORS, errors, logging
    jobs/scheduler.ts        auto-close visits after midnight, purge old refresh tokens
    storage/                 upload drivers (database or filesystem)
    legal/                   Terms of Service and Privacy Policy texts (fr / en / ar)
  test/                      Vitest + supertest
```

**One code path per action.** Routes and `/sync/push` operations call the same service
functions, so offline operations get exactly the same permission checks, validation and
transactions as the web app.

## Data integrity

- Money is integer centimes everywhere (`src/lib/money.ts`, shared test vectors).
- Every write that touches money or stock runs in a transaction. On PostgreSQL, rows that must
  not change concurrently are locked (`SELECT … FOR UPDATE`); SQLite serializes writers.
  Transactions that hit a write conflict are retried.
- Optimistic locking for orders: `UPDATE … WHERE id = ? AND version = ?`; zero rows updated
  means `409 VERSION_CONFLICT`.
- Idempotent creation: `clientUuid` is looked up before the transaction, and a unique-key race
  inside it is caught and resolved by re-reading; only the same account gets the existing
  record back.
- Order and invoice numbers come from `DocumentSequence`, incremented inside the order
  transaction.
- Append-only history tables: `AuditEvent`, `OrderStatusEvent`, `PaymentAudit`,
  `StockMovement`, `PriceHistory`.

## Security

- argon2id password hashes; generic login errors with equal timing for unknown accounts.
- Access tokens 15 min; refresh tokens 7 days, rotated, stored hashed, revoked on password
  change (a token version in the access token invalidates old ones immediately).
- Default-deny permissions (`src/lib/permissions.ts`) checked in every service function.
- zod validation on every input; Prisma parameterized queries only.
- Errors are `{ "error": { "code", "message", "details"? } }`; stack traces and database
  details are logged server-side only. Unknown routes → 404 `NOT_FOUND`, malformed JSON →
  400 `INVALID_JSON`, oversized body → 413 `PAYLOAD_TOO_LARGE`.
- Uploads: JPEG / PNG / WebP recognised by their magic bytes, at most 5 MB, random names,
  served only with a valid token (`Authorization: Bearer` or `?access_token=`).
- Security headers on every response, CORS with an explicit allowlist, HTTPS enforced behind
  the proxy in production, login rate limits.

## Tests

```powershell
npm test            # SQLite
```

The suite creates a fresh `prisma/test.db` for each run (schema push + extra indexes). It
covers authentication and sessions, the full role matrix, the order life cycle, stock, money,
visits, markets, uploads, sync, and the concurrency regressions required by the
specification (two simultaneous edits → exactly one wins; eight simultaneous creations with
one `clientUuid` → one order and one invoice; simultaneous check-ins → at most one open
visit).

### PostgreSQL

The production engine has real row locks and concurrent connections, so the same suite can
run against it. It needs a **new, empty** database whose name contains `test`:

```powershell
$env:TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/kallos_test_1"
npm run test:pg
```

Migrations are applied with `prisma migrate deploy`; nothing is wiped, so use a fresh
database for every run. The script generates the PostgreSQL Prisma client, runs the suite,
then generates the SQLite client again for local development.

**Windows:** stop `npm run dev` before `npm test` or `npm run test:pg`. Both regenerate the
Prisma client, and a running server locks the engine file (`EPERM … query_engine-windows.dll.node`).
With the server running, `npx vitest run` still works for SQLite.
