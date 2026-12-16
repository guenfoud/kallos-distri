# API reference

Base URL: `https://<api-host>/api/v1` (local: `http://localhost:4000/api/v1`). JSON in and out;
amounts are integer **centimes**; timestamps are UTC ISO-8601.

**Authentication:** `Authorization: Bearer <accessToken>` on everything except
`/auth/login`, `/auth/refresh`, `/legal/*` texts and `/api/health`. Until a temporary password is
changed, only `/auth/*` works (`403 MUST_CHANGE_PASSWORD`); until the current legal documents
are accepted, only `/auth/*` and `/legal/*` work (`403 LEGAL_ACCEPTANCE_REQUIRED`).

**Errors:** `{ "error": { "code": "VERSION_CONFLICT", "message": "…", "details": { … } } }`.
Codes are stable; messages are English and meant for logs. Validation errors are
`400 VALIDATION` with `details: [{ path, message }]`.

**Lists** take `page` and `pageSize` and return `{ items, total, page, pageSize }`.

Roles in the tables: **C** ceo, **S** superviser, **K** stocker, **E** employee.
"own" means the employee's own records (or, for payments and debts, the markets they are
responsible for).

## Health

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ ok: true, db: "up" }` or `503 { ok: false, db: "down" }`; no authentication, outside `/api/v1` |

## Auth and legal

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/login` | public | `{ login \| phone, password }` → tokens, user, `mustChangePassword`, legal status, preferences. Rate limited. |
| POST | `/auth/refresh` | public | `{ refreshToken }` → new pair; the old refresh token stops working |
| POST | `/auth/logout` | any | `{ refreshToken? }`: revokes that session and stops location sharing; works with an expired access token |
| POST | `/auth/change-password` | any | `{ currentPassword, newPassword }`; revokes every other session and returns a fresh one |
| GET | `/auth/me` | any | current user, legal status, preferences |
| GET | `/legal/terms`, `/legal/privacy` | public | `?lang=fr\|en\|ar` (default `en`) → `{ document, version, language, title, content }` |
| GET | `/legal/status` | any | what the account has accepted |
| POST | `/legal/accept` | any | `{ document, version }`; an old version → `409 LEGAL_VERSION_OUTDATED` |

## Users

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/users` | C, S | search, role, active filters |
| POST | `/users` | C, S (employees only) | returns `temporaryPassword` **once**; `409 USERNAME_TAKEN` / `PHONE_TAKEN`; S creating another role → `403 FORBIDDEN_ROLE` |
| GET | `/users/employees` | C, S | active employees (pickers) |
| GET / PATCH | `/users/:id` | C, S (employees only) | role changes C only (`CANNOT_MANAGE_ROLES`); `CANNOT_CHANGE_SELF`, `LAST_CEO` |
| POST | `/users/:id/reset-password` | C, S (employees only) | new temporary password, shown once; signs the user out |
| PATCH | `/users/me/profile` | any | display name, phone, profile photo |

## Markets and notes

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/markets` | all | `search, wilaya, municipality, responsibleEmployeeId, assignedToMe, includeArchived` (archived: C, S) |
| POST | `/markets` | C, S, E | `409 DUPLICATE_WARNING` with `details.duplicates` unless `confirmDuplicate: true`; optional `clientUuid` (kept as id) |
| GET | `/markets/duplicates/check` | all | `name, phone, lat, lng, excludeId` → similar markets |
| GET / PATCH | `/markets/:id` | all / C, S, E (own) | |
| POST | `/markets/:id/archive`, `/reactivate`, `/assign` | C, S | |
| GET / POST | `/markets/:id/notes` | all / C, S, E | |
| PATCH / DELETE | `/market-notes/:id` | C, S, E (any note) / author, C, S | soft delete |
| GET | `/markets/:id/prices` | all | market price adjustments |
| PUT / DELETE | `/markets/:id/prices/:productId` | C, K | `{ priceCentimes }` |
| GET | `/markets/:id/debt` | C, E (own) | delivered, unpaid invoices of the market |
| GET | `/markets/:id/statement` | C, E (own) | `from, to` (company-local days, `to` inclusive) → opening balance, lines with running balance, closing balance (= debt), advances |

## Visits

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/visits/checkin` | E | `{ marketId, lat?, lng?, clientUuid? }`; `409 VISIT_ALREADY_OPEN` |
| GET | `/visits/active` | E | the open visit, if any |
| GET | `/visits` | C, S, E (own) | `employeeId, marketId, status, from, to` |
| GET | `/visits/:id` | C, S, E (own) | |
| POST | `/visits/:id/checkout` | E (own) | `{ result?, notes? }`; `409 VISIT_NOT_OPEN` |
| POST | `/visits/:id/cancel` | E (own) | `{ reason }` (required) |
| PATCH | `/visits/:id` | C, S | times and result, audited; `400 INVALID_VISIT_TIMES` |

## Products, categories, inventory

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/products` | all | `search, categoryId, includeInactive (C, K), ids=a,b,c`; stock fields only for C, K |
| POST | `/products` | C, K | |
| GET / PATCH / DELETE | `/products/:id` | all / C, K / C, K | delete only without history (`409 PRODUCT_HAS_HISTORY`) |
| POST | `/products/:id/photo` | C, K | multipart field `file` (same checks as `/uploads/image`) |
| GET | `/products/:id/price-history` | C, K | |
| PATCH | `/products/:id/price` | C, K | `{ basePriceCentimes }`, writes price history |
| GET / POST | `/products/:id/batches` | C, K | batches with expiry dates |
| GET / POST | `/categories` | all / C, K | `409 CATEGORY_EXISTS` |
| PATCH / DELETE | `/categories/:id` | C, K | `409 CATEGORY_IN_USE` |
| GET | `/inventory` | C, K | per product: on hand, low stock, nearest expiry |
| GET | `/inventory/levels` | C, K | per product and batch |
| GET / POST | `/inventory/movements` | C, K | `{ productId, batchId?, qty (signed), type, reason?, clientUuid? }`; `409 INSUFFICIENT_STOCK`, `400 REASON_REQUIRED`, `400 INVALID_MOVEMENT_SIGN` |
| GET | `/inventory/expiring` | C, K | `?days=30` |

## Orders and invoices

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/orders` | C, E | `{ marketId, paymentMethod, discountType?, discountValue?, items: [{ productId, qty, unitPriceCentimes? }], notes?, clientUuid? }` → `201` order with invoice; same `clientUuid` again → same `201`; another account's `clientUuid` → `403` |
| GET | `/orders` | all (E own) | `status=a,b, marketId, employeeId, mine, search, from, to` |
| GET | `/orders/:id` | all (E own) | lines, status history, invoice summary |
| PATCH | `/orders/:id` | see rules | `{ paymentMethod?, discountType?, discountValue?, items?, notes?, expectedVersion? }`; `409 VERSION_CONFLICT` (with `currentVersion`), `409 ORDER_NOT_EDITABLE`, `403 CANNOT_EDIT_ITEMS` |
| POST | `/orders/:id/submit` | E (owner), C | rejected → submitted |
| POST | `/orders/:id/cancel` | E (owner), C | `{ reason?, expectedVersion? }`, while submitted / rejected |
| POST | `/orders/:id/approve` | K | submitted → approved |
| POST | `/orders/:id/reject` | K | `{ note }` (required) |
| POST | `/orders/:id/prepare` | K | `409 INSUFFICIENT_STOCK` with `details.missing` |
| POST | `/orders/:id/deliver` | K | `{ deliveryPhotoPath }` (required, from `/uploads/image`) |
| GET | `/orders/:id/invoice` | all (E own) | invoice with immutable snapshot, payments, `paidCentimes`, `balanceCentimes` |
| POST | `/orders/:id/invoice/print` | all (E own) | counts a print (later prints are copies) |

Every transition accepts `expectedVersion`; a wrong state gives
`409 INVALID_STATUS_TRANSITION`.

## Payments, debts, reports

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/payments` | C, E (own) | `invoiceId, marketId, userId, method, from, to` |
| POST | `/payments` | C, E (own) | `{ invoiceId, amountCentimes, method, note?, clientUuid? }`; `409 OVERPAYMENT` (with `balanceCentimes`), `409 INVOICE_ALREADY_PAID`, `409 ORDER_NOT_PAYABLE` |
| GET | `/payments/:id` | C, E (own) | |
| PATCH | `/payments/:id` | the recorder | same company-local day only (`409 PAYMENT_EDIT_WINDOW_CLOSED`); audited |
| GET | `/payments/:id/receipt` | C, E (own) | company, market, invoice, balance after payment: everything a printed receipt needs |
| GET | `/payments/:id/audit` | C, E (own) | before / after of every correction |
| GET | `/debts` | C, E (own) | per market: invoices, total, paid, balance, oldest delivery |
| GET | `/reports/dashboard` | all | figures for the caller's role (no money for S and K) |
| GET | `/reports/financial` | C | `type` (required: `sales, sales_employee, sales_market, top_products, payments, debts, debt_total, paid, unpaid, partial`), `period` (`today, yesterday, week, month, year, custom, all`), `from, to`; missing type → `400 INVALID_REPORT_TYPE` |
| GET | `/reports/financial/export` | C | same parameters + `format=pdf\|xlsx` |

## Locations

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/locations/start` | E | `{ lat?, lng?, accuracy? }` → `{ sessionId, location }` |
| POST | `/locations/update` | E | `{ sessionId, lat?, lng?, accuracy?, status: live\|unavailable }`; `409 LOCATION_SESSION_MISMATCH`; `429 LOCATION_THROTTLED` with `details.retryAfterSec` |
| POST | `/locations/stop` | E | deletes the position (no history is kept) |
| GET | `/locations/mine` | E | |
| GET | `/locations` | C, S | live positions; coordinates omitted while unavailable; stale after 2 minutes |

## Settings, activity, search, uploads

| Method | Path | Who | Notes |
|---|---|---|---|
| GET / PATCH | `/settings/me` | any | `language (fr\|en\|ar), theme (light\|dark\|system), navOrder, favorites` |
| GET / PATCH | `/settings/company` | any / C | name, address, phone, logo, timezone |
| GET | `/activity` | C (all), S (non-financial) | audit feed |
| GET | `/search` | any | `?q=` across what the role may see |
| POST | `/uploads/image` | any | multipart field `file`: JPEG / PNG / WebP, ≤ 5 MB → `{ path }`; `413 FILE_TOO_LARGE`, `400 UNSUPPORTED_FILE_TYPE`, `400 EMPTY_FILE` |
| GET | `/uploads/files/:name` | any | the image; token in the header or `?access_token=`. Stored image paths look like `/uploads/files/<name>` and are also served at that path on the API origin, outside `/api/v1` |

## Sync (offline clients)

### `POST /sync/push`

```json
{ "ops": [ { "clientOpId": "uuid", "type": "order.create", "payload": { … }, "clientTs": "2026-12-16T09:30:00Z" } ] }
```

1–100 operations, processed in order. Each result:

```json
{ "clientOpId": "uuid", "status": "applied | duplicate | rejected | conflict", "serverId": "…",
  "error": { "code": "…", "message": "…", "details": { }, "retryable": false } }
```

- `duplicate`: this `clientOpId` was already applied; nothing is done again.
- `conflict`: `VERSION_CONFLICT`; pull the record and let the user decide.
- `rejected` with `retryable: true`: a temporary server problem; send the same operation again
  later. Other rejections are final for that `clientOpId` (re-sending it returns the stored
  result; reusing the id for different content gives `OP_ID_REUSED`).

Operation types and their REST equivalents (same permissions and validation):

| Type | Payload | Same as |
|---|---|---|
| `market.create` | market fields, `clientUuid`, `confirmDuplicate?` | `POST /markets` |
| `market.update` | `id` + fields | `PATCH /markets/:id` |
| `market_note.create` | `marketId, content, clientUuid` | `POST /markets/:id/notes` |
| `market_note.update` / `.delete` | `id` (+ `content`) | `PATCH` / `DELETE /market-notes/:id` |
| `visit.checkin` | `marketId, clientUuid, lat?, lng?` | `POST /visits/checkin` |
| `visit.checkout` / `.cancel` | `id` + `result?, notes?` / `reason` | `POST /visits/:id/checkout` / `cancel` |
| `order.create` | as `POST /orders`, with `clientUuid` | `POST /orders` |
| `order.update` | `id, expectedVersion` (**required**) + fields | `PATCH /orders/:id` |
| `order.submit` / `.cancel` | `id, expectedVersion` (+ `reason?`) | `POST /orders/:id/submit` / `cancel` |
| `payment.create` | as `POST /payments`, with `clientUuid` | `POST /payments` |
| `payment.correct` | `id` + fields | `PATCH /payments/:id` |
| `product.photo` | `productId, imagePath` | `POST /products/:id/photo` |

Records created offline keep the id given by the phone (`clientUuid`), so one batch can
create a market and then a visit and an order for it.

### `GET /sync/pull`

`?entities=markets,notes,visits,products,categories,market_prices,orders,invoices,payments`
(default: all) `&since=<serverTime of the previous complete pull>&cursors=<opaque>&limit=500`.

```json
{ "serverTime": "…", "hasMore": false, "cursors": "…",
  "entities": { "orders": { "rows": [ … ], "hasMore": false }, … } }
```

Rows are what the account may see, ordered by `updatedAt` with keyset cursors. The server
re-reads a 60-second window before `since`, so changes committed while a previous pull was
running are not missed. While `hasMore` is true, call again with the returned `cursors`.

### `GET /sync/status`

Server time and the account's refused / conflicting operations of the last 7 days.
