# Kallos Distri

Business management for one cosmetics distribution company: markets (customer shops) and
visits, products and stock, orders from submission to delivery, invoices, payments and debts,
financial reports, and live location of field employees.

Three clients share one API:

| Folder | What | Stack |
|---|---|---|
| [`server/`](server) | REST API, business rules, offline sync | Node.js, TypeScript, Express 5, Prisma (SQLite locally, PostgreSQL in production), zod |
| [`web/`](web) | dashboard for every role, phone to desktop | Vite, React 19, TypeScript, react-router, i18next |
| [`android/`](android) | offline-first field app | Kotlin, Jetpack Compose, Room, WorkManager, Retrofit |
| [`shared/`](shared) | money test vectors used by all three | JSON |

Languages: French, English, Arabic (right to left). Money is stored as integer centimes and
shown as `1,250.50 DA`.

## Roles

| Role | In short |
|---|---|
| **CEO** | sees everything, including money and reports; manages accounts and roles; creates orders and payments (approving, preparing and delivering stay with the stocker) |
| **Superviser** | employee accounts, markets, visits, live locations; sees no money |
| **Stocker** | products, prices, stock; approves, rejects, prepares and delivers orders |
| **Employee** | markets and notes; own visits, orders, payments and debts; works offline on Android |

Only the CEO and supervisers can create accounts (supervisers: employees only). Every rule is
checked by the server; hiding buttons in the apps is only for convenience. Full matrix:
[docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md#permission-matrix).

## Documentation

| Document | Contents |
|---|---|
| [Business rules](docs/BUSINESS_RULES.md) | what the system enforces: permissions, order life cycle, stock, money, sync |
| [Decisions](docs/DECISIONS.md) | where the specification was ambiguous and what was chosen (the conservative reading) |
| [Server](docs/SERVER.md) | configuration, scripts, code layout, security, tests |
| [API](docs/API.md) | every endpoint, who may call it, error codes, sync protocol |
| [Web](docs/WEB.md) | running, structure, navigation, pages |
| [Android](docs/ANDROID.md) | build requirements, flavors, how offline work and sync behave |
| [Deployment](docs/DEPLOY.md) | Neon + Render + Cloudflare Pages + staging APK, step by step |
| [Testing](docs/TESTING.md) | what is tested and the latest results |

## Run it locally

Requirements: Node.js 20.19 or newer. For the Android app: JDK 17 and the Android SDK (see
[docs/ANDROID.md](docs/ANDROID.md)).

**1. API** on http://localhost:4000, with a local SQLite database:

```powershell
cd server
npm ci
Copy-Item .env.example .env
npm run db:setup
npm run dev
```

`db:setup` creates the database and the first CEO account and prints its temporary password
**once**. Optional demo data (one account per role, products, stock, markets around Algiers):

```powershell
npm run db:seed:demo
```

It also prints each temporary password once. Keep them in a local note: files named
`*.local.md` are git-ignored.

**2. Web dashboard** on http://localhost:5173, in a second terminal:

```powershell
cd web
npm ci
npm run dev
```

Vite forwards `/api` and `/uploads` to port 4000, so no CORS setup is needed locally.

**3. Android app:** build the `emulator` flavor (it talks to the PC's port 4000 from the
Android emulator) or the `lan` flavor for a phone on the same Wi-Fi:

```powershell
cd android
.\gradlew.bat assembleEmulatorDebug
```

**First sign-in:** every new account must replace its temporary password and accept the
Terms of Service and the Privacy Policy before using the app.

## Deployment

API on Render, database on Neon (PostgreSQL), web on Cloudflare Pages, and a debug-signed
staging APK for phones. [`render.yaml`](render.yaml) describes the API service; the steps
and the settings for each platform are in [docs/DEPLOY.md](docs/DEPLOY.md).

Secrets are environment variables only. `.env` files (except `.env.example`), local
databases, keystores and local notes are git-ignored.
