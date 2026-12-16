# Web dashboard (`web/`)

Responsive single-page app for every role: Vite + React 19 + TypeScript, react-router 7,
i18next (French, English, Arabic with right-to-left layout). Plain CSS, no UI framework, no
charts: the specification asks for strict functional minimalism.

## Run it locally

```powershell
cd web
npm ci
npm run dev        # http://localhost:5173
```

The API must run on `http://localhost:4000` (see [SERVER.md](SERVER.md)). Vite proxies `/api`
and `/uploads` to it, so the browser sees one origin and no CORS setup is needed. To point the
proxy elsewhere, set `DEV_API_TARGET` (it never reaches the browser bundle).

| Command | What it does |
|---|---|
| `npm run dev` | development server |
| `npm run build` | type check, then production build into `dist/` |
| `npm run typecheck` | TypeScript only |
| `npm run check` | type check + translation check + money tests |
| `npm run check:i18n` | every key present in `en`, `fr`, `ar`, with the same placeholders |
| `npm test` | money formatting / parsing against `shared/money-vectors.json` |
| `npm run preview` | serve `dist/` locally |

Production build: set `VITE_API_BASE` to the API **origin**, e.g.
`https://kallos-distri-api.onrender.com` (no path). Deployment: [DEPLOY.md](DEPLOY.md).

## Structure

```
web/src/
  api.ts            fetch client: base URL, Bearer tokens, one shared refresh on 401, ApiError
  auth.tsx          session, preferences, theme
  permissions.ts    sections per role (mirrors the server; hiding is cosmetic only)
  i18n.ts           i18next setup, direction (rtl for Arabic), 24-hour clock
  App.tsx           routes (pages are loaded on demand)
  components/       Layout (sidebar / bottom bar), Gate (password + terms), pickers, UI pieces
  pages/            one file per module
  lib/              money, formatting, hooks
  locales/          en.json, fr.json, ar.json
```

Tokens are kept in `localStorage` (`sgdl_access`, `sgdl_refresh`). A `401` triggers one refresh,
shared by the requests waiting on it. When another tab rotated the token first, the page picks
up the pair that tab stored instead of signing out; signing out in one tab signs out the
others. If the refresh really fails, the user is signed out. Images are requested with the
access token in the URL (`?access_token=`), because `<img>` cannot send headers.

## Navigation

- **901 px and wider:** sidebar with the user's favorites first, then every section the role
  may open, in the user's chosen order.
- **900 px and narrower:** fixed bottom bar *Dashboard · Markets · Visits · Orders · More*;
  *More* opens a bottom sheet with the other sections and *Logout*. Safe-area padding for
  phones with a notch.

Sections are filtered with the same permissions as the API. A user who types the address of a
page their role cannot use gets a "not allowed" page, and the API refuses anyway.

## Pages

| Route | Page |
|---|---|
| `/` | Dashboard for the role (counts, today's figures; money only for the CEO) |
| `/markets`, `/markets/new`, `/markets/:id`, `/markets/:id/edit` | markets, duplicate warning, notes, prices, debt |
| `/markets/:id/statement` | printable account statement with running balance |
| `/visits`, `/visits/:id/checkout`, `/visits/:id/edit` | visits; corrections by CEO / superviser |
| `/products`, `/products/new`, `/products/:id`, `/products/:id/edit`, `/products/categories` | catalogue, price history, batches, photo |
| `/inventory`, `/inventory/movements/new` | stock levels, movements, expiring batches |
| `/orders`, `/orders/new`, `/orders/:id`, `/orders/:id/edit` | orders, processing for the stocker, reorder |
| `/orders/:id/invoice` | invoice print view ("COPY" after the first print) |
| `/payments`, `/payments/new`, `/payments/:id/edit`, `/payments/:id/receipt` | payments, same-day correction, printable receipt |
| `/debts` | debts by market, age of the oldest unpaid delivery (60+ days highlighted) |
| `/users`, `/users/new`, `/users/:id` | accounts; temporary password shown once |
| `/reports` | financial reports with PDF / Excel export (CEO) |
| `/activity` | audit feed |
| `/search` | global search |
| `/locations` | live employee positions (CEO, superviser) |
| `/settings` | language, theme, navigation order, favorites, password, company (CEO) |
| `/login`, `/terms`, `/privacy` | public pages |

Create and edit screens are full pages (no modal forms). Forms warn before leaving with
unsaved changes.

## Editing an order: conflicts

The edit page loads the order's `version` and sends it as `expectedVersion`. If someone changed
the order meanwhile, the API answers `409 VERSION_CONFLICT` and the page shows a conflict
message with a **Refresh** button that reloads the current order. There is no automatic retry
and nothing is overwritten silently. Creating an order sends no version.

## Hosting

The build is static files. On Cloudflare Pages, deep links work without configuration as
long as there is no `404.html`. Do **not** add a `_redirects` file: a `/* /index.html 200`
rule makes the deploy fail.
