# Deployment (free tier)

Target: **Neon** (PostgreSQL) + **Render** (API) + **Cloudflare Pages** (web dashboard) +
a debug-signed **Android staging APK**. All four have free plans; no secret ever goes into the
repository.

```
 Android app ──HTTPS──┐
                      ├──▶ Render: kallos-distri-api (/api/v1) ──▶ Neon PostgreSQL
 Browser ──▶ Cloudflare Pages (web/dist) ──HTTPS──┘
```

Do the steps in this order: the API needs the database, the web app needs the API's address,
and the API needs the web app's address for CORS.

## 0. GitHub (code)

Render and Cloudflare Pages build from a Git repository. Create an **empty private**
repository (no README, `.gitignore` or licence), then push this project to its `main`
branch. Every later push to `main` redeploys the API and the web app automatically.

## 1. Neon (database)

1. Create a project in **AWS Europe Central 1 (Frankfurt)**, the same region as the Render
   service in `render.yaml`. The default database `neondb` is fine.
2. Copy **two** connection strings from *Connection details*:
   - **pooled** (host contains `-pooler`) → `DATABASE_URL`, used by the running API;
   - **direct** (no `-pooler`) → `DIRECT_DATABASE_URL`, used by `prisma migrate deploy`.

   Both end with `?sslmode=require`.

The tables are created by the migrations in `server/prisma/migrations/`, applied
automatically every time the API starts (`npm start` runs `prisma migrate deploy` first).

## 2. Render (API)

**With the Blueprint** (recommended): *New → Blueprint*, choose the repository. Render reads
[render.yaml](../render.yaml) (free plan, Frankfurt) and asks for the values marked
`sync: false`: the two Neon connection strings, `CORS_ORIGINS` and `SEED_CEO_PASSWORD`.

**By hand:** *New → Web Service*, then:

| Setting | Value |
|---|---|
| Root directory | `server` |
| Runtime | Node |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |

`--include=dev` is needed because `NODE_ENV=production` would otherwise skip TypeScript,
which the build uses. `npm run build` generates the PostgreSQL Prisma client and compiles;
`npm start` applies migrations, then starts the server.

Environment variables:

| Variable | Value |
|---|---|
| `NODE_VERSION` | `24` |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Neon **pooled** connection string |
| `DIRECT_DATABASE_URL` | Neon **direct** connection string |
| `JWT_SECRET` | 32+ random characters (the Blueprint generates one). Changing it signs everyone out. |
| `CORS_ORIGINS` | the exact web origin, e.g. `https://kallos-distri.pages.dev` (no trailing slash; several separated by commas; never `*`) |
| `TRUST_PROXY` | `1` |
| `REQUIRE_HTTPS` | `true` |
| `UPLOAD_DRIVER` | `db` (images in PostgreSQL: Render's free disk is wiped on every deploy) |
| `COMPANY_TIMEZONE` | `Africa/Algiers` |
| `SEED_CEO_PASSWORD` | temporary password of the first `ceo` account (see below) |

Check: `https://<service>.onrender.com/api/health` answers `{"ok":true,"db":"up"}`.

> The free plan sleeps after about 15 minutes without traffic; the first request then takes
> up to a minute. Background jobs (closing visits left open at midnight) catch up when the
> service wakes, and record the right closing time. When the team depends on it, switch the
> service to a paid instance in the Render dashboard.
>
> Photos (delivery proofs, products, notes) are stored in the database. Neon's free plan has
> a small storage limit: watch the storage figure in the Neon console.

### First CEO account

Set `SEED_CEO_PASSWORD` on Render to a temporary password: at least 12 characters, with
letters and digits. When the API starts and the database has **no account at all**, it
creates the company settings and the `ceo` account with that password. The log says
`First CEO account created`.

1. Open the web app and sign in as `ceo` with that password.
2. Choose your own password (required) and accept the terms.
3. Delete `SEED_CEO_PASSWORD` on Render (*Environment*). Once any account exists it is
   ignored anyway.

Forgot to set it? Add it under *Environment* and save; Render restarts the service, and the
account is created at that start. A password that is too short is refused, and the log says
why.

Never run `npm run db:seed:demo` against production: it adds demo accounts and data.

## 3. Cloudflare Pages (web)

*Workers & Pages → Create → Pages → Connect to Git*, then:

| Setting | Value |
|---|---|
| Framework preset | None (or Vite) |
| Root directory | `web` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variable `VITE_API_BASE` | the API origin, e.g. `https://kallos-distri-api.onrender.com` (origin only, no path) |
| Environment variable `NODE_VERSION` | `24` |

Deep links such as `/orders/123` work without any configuration: when a project has no
`404.html`, Cloudflare Pages serves `index.html` for unknown paths. **Do not add a
`_redirects` file** (a `/* /index.html 200` rule makes the deploy fail) and do not add a
`404.html`.

Then put the Pages origin (e.g. `https://kallos-distri.pages.dev`, or your own domain) in
Render's `CORS_ORIGINS` and let Render redeploy.

## 4. Android staging APK

```powershell
cd android
Copy-Item staging-api-url.properties.example staging-api-url.properties
# edit it: apiUrl=https://kallos-distri-api.onrender.com
.\gradlew.bat assembleStagingDebug
```

The APK is `android/app/build/outputs/apk/staging/debug/app-staging-debug.apk`. It accepts
only HTTPS. Send it to the phones and install it (allow installing unknown apps). See
[ANDROID.md](ANDROID.md) for the build requirements.

## Checklist after deploying

- [ ] `/api/health` is up and the web app signs in.
- [ ] `CORS_ORIGINS` contains exactly the web origin(s).
- [ ] The CEO changed the temporary password and created the other accounts (each gets its
      own temporary password, shown once).
- [ ] Company name, address, phone and logo set in *Settings* (they appear on invoices).
- [ ] The staging APK signs in over HTTPS.
- [ ] Backups: check Neon's restore window for your plan, and keep regular `pg_dump` exports
      of the database.

## Local development (no cloud)

See the [README](../README.md#run-it-locally): SQLite file database, API on
`http://localhost:4000`, web on `http://localhost:5173` (Vite proxies `/api` and `/uploads`
to the API).
