# Testing

A check below is marked **PASS** only if it was actually run and passed. What was not run is
listed at the end.

## How to run

| Part | Command (from the folder) | Notes |
|---|---|---|
| Server, SQLite | `npm test` (`server/`) | fresh `prisma/test.db` each run |
| Server, PostgreSQL | `npm run test:pg` (`server/`) | needs `TEST_DATABASE_URL` to a new, empty database whose name contains `test` ([SERVER.md](SERVER.md#postgresql)) |
| Server types | `npm run typecheck` (`server/`) | |
| Web | `npm run check` (`web/`) | types, translations, money tests |
| Web build | `npm run build` (`web/`) | |
| Android unit tests | `.\gradlew.bat testEmulatorDebugUnitTest` (`android/`) | JVM, no device needed |
| Android lint | `.\gradlew.bat lintEmulatorDebug` (`android/`) | fails the build on any error |

On Windows, stop `npm run dev` before `npm test` / `npm run test:pg` (they regenerate the
Prisma client, whose engine file a running server locks), or use `npx vitest run`.

## What is covered

### Server (Vitest + supertest, 261 tests in 16 files)

| File | Tests | Covers |
|---|---|---|
| `roles.test.ts` | 100 | the role matrix endpoint by endpoint (default deny), stocker-only order processing, stock quantities never sent to employees or supervisers |
| `unit.test.ts` | 40 | money (shared vectors), company time zone, name / phone normalisation, password hashing, unique-violation classification, image sniffing, both Prisma schemas identical |
| `orders.test.ts` | 11 | creation, editing rules, full life cycle, visibility |
| `concurrency.test.ts` | 11 | two edits with one version → one 200 + one 409; 8 simultaneous creations with one `clientUuid` → 1 order, 1 invoice, no 500; cross-account `clientUuid` race; simultaneous check-ins → one open visit; simultaneous payments never overpay |
| `sync.test.ts` | 11 | push results, replay, op-id reuse, dependent operations, pull paging and permissions |
| `users.test.ts` | 11 | who may create which role (stocker / employee → 403), management, password reset |
| `http.test.ts` | 11 | health, error format (no stack traces), CORS allowlist, security headers, HTTPS enforcement |
| `payments.test.ts` | 10 | payments, corrections (same day, recorder only, audited), debts, receipts, statements |
| `markets.test.ts` | 10 | duplicate detection, archiving, editing scope, assignment, notes |
| `inventory.test.ts` | 9 | movement types and signs, reasons, no negative stock, batches and expiry, prices |
| `auth.test.ts` | 8 | login (generic errors, rate limit), access tokens, password-change and terms gates, refresh rotation and reuse detection |
| `uploads.test.ts` | 8 | type by magic bytes, size limit, authenticated serving, product photos |
| `visits.test.ts` | 7 | check-in / check-out, history, corrections, automatic close after company midnight |
| `misc.test.ts` | 6 | location sharing, settings, search, activity feed |
| `reports.test.ts` | 5 | financial reports by type and period, PDF / Excel exports, dashboards per role |
| `bootstrap.test.ts` | 3 | first `ceo` account at the first start of a deployment: only while there is no account, never with a weak password |

### Web

- TypeScript strict check of the whole app.
- `check-i18n`: every key exists in French, English and Arabic with the same placeholders,
  every `t()` call uses an existing key, every server error code has a message.
- Money formatting and parsing against `shared/money-vectors.json` (7 tests).

### Android (26 JVM tests + lint)

- `MoneyMathTest` (8): shared vectors, overflow, amounts typed by people.
- `SyncEngineTest` (10): every push result, held-back dependents, batch cutting, offline and
  expired session, paged pull and resume point.
- `PayloadsTest` (8): versions always sent with order edits, coordinates as a pair, positive
  payment amounts.
- Android lint with `abortOnError`, which includes the check that every text exists in all
  three languages.

## Latest results — 16 December 2026

Windows 11, Node.js 26.14.0.

| Check | Result |
|---|---|
| Server type check (`npx tsc --noEmit`) | **PASS** |
| Server tests on SQLite (`npx vitest run`) | **PASS** — 261 / 261, 16 files |
| Server tests on PostgreSQL 17, fresh local database (`npm run test:pg`) | **PASS** — 258 / 258, 15 files (run before the 3 first-account tests were added) |
| Web `npm run check` | **PASS** — 654 keys × 3 languages; 7 / 7 money tests |
| Web `npm run build` | **PASS** |
| Android unit tests | **PASS** — 26 / 26 |
| Android lint | **PASS** — no issues |
| Android `assembleEmulatorDebug` | **PASS** — APK built |
| Android `assembleStagingDebug` | **PASS** as a build check, with a placeholder HTTPS address (that APK was deleted; build the real one with your API address) |

## Not run / not covered

- **Nothing has been deployed.** Render, Neon and Cloudflare Pages are prepared
  (`render.yaml`, [DEPLOY.md](DEPLOY.md)) but were not used, and Render has not validated
  `render.yaml`.
- The PostgreSQL run used a local PostgreSQL 17, not Neon or its pooled connections.
- **The Android app has not been run on a phone or an emulator.** There are no on-device
  (instrumented) tests, so screens, GPS location sharing, the camera and offline sync on a
  real network were not exercised.
- The web app has no automated browser tests; its pages were checked by hand in a browser
  during development.
- No load testing and no external security review.
