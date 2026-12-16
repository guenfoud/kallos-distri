# Business rules

Every rule below is enforced by the **server**. The web and Android apps hide what a role
cannot do, but that is only cosmetic: the API checks every permission itself (default-deny,
`server/src/lib/permissions.ts`), and REST routes and offline sync operations call the same
service functions, so they follow exactly the same rules.

Where the specification was ambiguous, the conservative reading was chosen and recorded in
[DECISIONS.md](DECISIONS.md).

## 1. Roles

| Role | What it is for |
|---|---|
| `ceo` | Everything, including creating accounts of any role and financial reports. |
| `superviser` | Manages **employee** accounts only (create, edit, reset password). Sees markets, visits, orders and live locations. Never sees stock quantities, payments, debts or financial reports. |
| `stocker` | Warehouse: products, categories, prices, batches, stock movements; approves, rejects, prepares and delivers orders. |
| `employee` | Field work: registers markets, visits them, places and edits their own orders before approval, records payments, may share their location. |

`stocker` and `employee` cannot create users (403). A superviser who tries to create a
non-employee account gets 403 `FORBIDDEN_ROLE`; only the CEO changes roles
(`CANNOT_MANAGE_ROLES`). Nobody can deactivate themselves or change their own role
(`CANNOT_CHANGE_SELF`), and the last active CEO cannot be removed (`LAST_CEO`).

### Permission matrix

| Action | ceo | superviser | stocker | employee |
|---|:-:|:-:|:-:|:-:|
| Create / edit users | ✓ | employees only | – | – |
| Read markets | ✓ | ✓ | ✓ | active only |
| Create markets | ✓ | ✓ | – | ✓ |
| Edit markets | ✓ | ✓ | – | ones they created or are responsible for |
| Archive / reactivate / assign markets | ✓ | ✓ | – | – |
| Write notes | ✓ | ✓ | – | ✓ (any note) |
| Delete notes | ✓ | ✓ | – | own notes |
| Check in / out of visits | – | – | – | ✓ |
| Read visits | all | all | – | own |
| Edit visits (times, result) | ✓ | ✓ | – | – |
| Read products | ✓ | ✓ | ✓ | ✓ (never stock fields) |
| Manage products, prices, stock | ✓ | – | ✓ | – |
| Create orders | ✓ | – | – | ✓ |
| Read orders | all | all | all | own |
| Change order items | ✓ | – | – | own orders |
| Approve / reject / prepare / deliver | – | – | ✓ | – |
| Cancel orders | any editable | – | – | own, while editable |
| Record payments | ✓ | – | – | own orders or markets they are responsible for |
| Read payments and debts | all | – | – | own scope |
| Financial reports and exports | ✓ | – | – | – |
| Activity feed | all | non-financial | – | – |
| Share location | – | – | – | ✓ |
| See live locations | ✓ | ✓ | – | – |
| Company settings | ✓ | – | – | – |

## 2. Accounts and sessions

- Passwords are hashed with **argon2id** (19 MiB, t=2, p=1).
- Sign-in with username **or** phone. A wrong login and a wrong password give the same
  `401 INVALID_CREDENTIALS`, and an unknown login costs the same hashing time, so accounts
  cannot be discovered.
- Sign-in is rate limited: 10 attempts a minute per IP and login, 100 a minute per IP
  (`429 RATE_LIMITED` with `Retry-After`).
- Access token: JWT, **15 minutes**. Refresh token: **7 days**, rotated on every use, stored
  only as a SHA-256 hash. Re-using an already rotated token is refused (`REFRESH_RACE`).
- Changing a password revokes every refresh token and every access token of that account.
- New accounts and reset passwords get a 12-character temporary password shown **once**.
  Until it is changed the account can only use `/auth/*` (`403 MUST_CHANGE_PASSWORD`).
- Password policy: 8–128 characters, at least one letter and one digit, not the username,
  not the current password.
- The current Terms of Service and Privacy Policy must be accepted before anything else
  (`403 LEGAL_ACCEPTANCE_REQUIRED`). Raising `TERMS_VERSION` / `PRIVACY_VERSION` makes
  everyone accept again.

## 3. Markets and notes

- A market needs a name (2–120 characters). Optional: owner, phone, address, wilaya,
  municipality, GPS position (latitude and longitude always together).
- **Duplicate warning**: creating (or renaming / re-numbering) a market that has the same
  name (case- and space-insensitive), the same phone (`+213…` / `00213…` count as `0…`) or a
  position within **50 m** of an existing market returns `409 DUPLICATE_WARNING` with the
  similar markets. Sending again with `confirmDuplicate: true` creates it anyway.
- An employee may make themself the responsible employee of a market they create, never
  someone else.
- Archived markets disappear for employees (404). They cannot receive new orders or notes
  (`409 MARKET_ARCHIVED`) or visits (404).
- **Any employee may edit any note** (approved rule). Only the author, the CEO or a
  superviser may delete one; deletion is soft (kept in the database, hidden).

## 4. Visits

- Only employees check in. **One open visit per employee**: a second check-in gets
  `409 VISIT_ALREADY_OPEN`. This is enforced inside a transaction and by a partial unique
  index, so two simultaneous check-ins cannot both succeed.
- Check-out takes an optional result: `order_placed`, `no_order`, `market_closed`,
  `owner_absent`, `owner_refused`, `other`. Cancelling needs a reason (1–500 characters).
- Visits still open after **midnight company time** (`Africa/Algiers` by default) are closed
  automatically with status `auto_closed`.
- The CEO and supervisers may correct times and results; check-out must come after
  check-in. Every correction is audited.

## 5. Products, prices and stock

- Employees never receive stock quantities, in any response.
- A product with history (order lines, stock movements, batches, price changes or market
  prices) cannot be deleted, only deactivated (`PRODUCT_HAS_HISTORY`). Lines already on an
  order keep a deactivated product; new lines cannot use it. A category that still has products cannot be deleted.
- Every base price change writes an append-only `PriceHistory` row.
- **Per-market prices** (`MarketPriceAdjustment`) override the base price for one market.
- Stock is a ledger: every change is a `StockMovement` (signed quantity) and the cached
  `StockLevel` is updated in the **same transaction**.
  - Entries only (`qty > 0`): `in_manual`, `in_production`.
  - Exits only (`qty < 0`): `out_delivery`, `deduction`, `damaged`, `missing`,
    `expiry_writeoff`.
  - Either sign: `correction`, `return_adjustment`.
  - A reason is required for every exit and every correction or return adjustment.
  - Stock can never go below zero: `409 INSUFFICIENT_STOCK`.
- Expiry is tracked per batch; `/inventory/expiring?days=30` lists batches that still hold
  stock and expire soon.

## 6. Orders

### Lifecycle

```
submitted ──approve──▶ approved ──prepare──▶ prepared ──deliver──▶ delivered
    │  ▲
 reject │ resubmit
    ▼  │
 rejected
submitted / rejected ──cancel──▶ cancelled
```

- Approve, reject, prepare and deliver: **stocker only**.
  - Reject needs a note.
  - Prepare checks that enough stock is on hand (all batches together); otherwise
    `409 INSUFFICIENT_STOCK` with the missing quantities.
  - Deliver needs a proof photo (an uploaded image).
  - **Neither preparation nor delivery deducts stock.** The stocker records the exit as a
    stock movement (`out_delivery`).
- Resubmit a rejected order: the employee who placed it, or the CEO.
- Cancel: the employee who placed it while it is still editable, or the CEO for any
  editable order.
- Every transition writes an append-only `OrderStatusEvent`.

### Editing and concurrency

- Orders can be edited only while `submitted` or `rejected` (`ORDER_NOT_EDITABLE`).
  Only the employee who placed the order or the CEO can change its items
  (`403 CANNOT_EDIT_ITEMS`).
- Every order has a `version`. An edit or transition that sends `expectedVersion` is applied
  with a single `UPDATE … WHERE id = ? AND version = ?`: if someone else changed the order
  first, the request gets `409 VERSION_CONFLICT` and nothing is written. The apps never
  retry silently; they show the conflict and let the user reload.
- Creating with a `clientUuid` is idempotent: sending the same order twice (or eight times at
  once) creates exactly one order and one invoice; every call gets the same `201`. The same
  `clientUuid` from another account is refused with `403`.

### Prices and totals

- Price of a line: an explicit unit price sent with the line, else the market's price, else
  the product's base price.
- Line prices are **snapshotted**: once on an order, a line keeps its price even if the
  product price changes later, unless a new explicit price is sent.
- Totals are computed by the server, in integer centimes:
  - `fixed` discount: an amount, at most the subtotal (`DISCOUNT_EXCEEDS_SUBTOTAL`).
  - `percent` discount: basis points (1250 = 12.50 %), at most 100 %, rounded half-up to
    the centime.
- Order payment terms: `cash_on_delivery`, `credit`, `partial`.

### Numbers and invoices

- `ORD-YYYYMM-NNNNN` and `INV-YYYYMM-NNNNN`, from a `DocumentSequence` row incremented
  inside the order's transaction: numbers are sequential per month and a failed order does
  not consume one.
- The invoice is created **with** the order, in the same transaction. Its snapshot (company,
  market, employee, lines, totals) is regenerated when the items change while the order is
  still editable, and frozen after that. Each print is counted; prints after the first are
  marked as copies.

## 7. Payments and debts

- A payment belongs to an invoice; methods: `cash`, `credit_terms`, `partial`.
- Payments can be recorded once the order is `approved`, `prepared` or `delivered`
  (`ORDER_NOT_PAYABLE` otherwise), for more than zero and **at most the remaining balance**
  (`409 OVERPAYMENT`; a fully paid invoice gives `409 INVOICE_ALREADY_PAID`).
- Employees record payments for their own orders or for markets they are responsible for.
- A payment can be corrected only by the person who recorded it, and only on the **same
  company-local day** (`PAYMENT_EDIT_WINDOW_CLOSED`). Every correction writes a
  `PaymentAudit` row with the values before and after.
- Each payment has a printable receipt (reference `PAY-` + the first 8 characters of its
  id, upper case).
- **Debt** = unpaid balance of **delivered** orders. Money received on approved or prepared
  orders is an advance, not a reduction of debt yet.
- The account statement of a market lists delivered invoices (dated at delivery) and their
  payments with a running balance; its closing balance equals the market's debt. Advances
  are listed apart. Period bounds are company-local days, `to` inclusive.
- Debts unpaid for **60 days or more** are highlighted in the apps.

## 8. Money

- All amounts are integer **centimes** (`*Centimes`); there is no floating point anywhere in
  the money path.
- Display format: `1,250.50 DA` (negative amounts get a leading `-`).
- The server, the web app and the Android app are tested against the same vectors:
  [shared/money-vectors.json](../shared/money-vectors.json).

## 9. Location sharing

- Employees only, and only when they switch it on. It never starts by itself.
- The Android app runs a foreground service with a permanent notification and sends a
  position about every **30 seconds** with the session id it got from `/locations/start`.
- The server accepts at most one update per `LOCATION_MIN_INTERVAL_SEC` (10 s) per
  employee (`429 LOCATION_THROTTLED` with `retryAfterSec`) and refuses updates for a session
  that is no longer active (`409 LOCATION_SESSION_MISMATCH`).
- Only the latest position is kept, **no history**. Stopping deletes it. Signing out stops
  sharing. A position older than 2 minutes is shown as stale.
- The CEO and supervisers see live positions; coordinates are omitted while the device
  reports `unavailable`.

## 10. Offline sync (Android)

- The app works without a network. Every change goes into a local queue (`sync_queue`) with
  its own `clientUuid` and is pushed to `POST /sync/push` later.
- The server answers each operation with `applied`, `duplicate` (already applied earlier),
  `rejected` or `conflict`. Sending the same operation again never applies it twice.
- `order.update`, `order.submit` and `order.cancel` **always** carry `expectedVersion`. A
  conflict marks the operation failed, later edits of the same order are held back, and the
  next pull replaces the local copy with the server's.
- Refused operations stay visible on the Sync screen ("Sync errors", "Pending operations: n")
  until the user retries or dismisses them. Money operations are never dropped silently:
  dismissing one needs an explicit confirmation.

## 11. Audit and integrity

- Append-only records: `AuditEvent`, `OrderStatusEvent`, `PaymentAudit`, `StockMovement`,
  `PriceHistory`, visit corrections (`editedById` / `editedAt`).
- All money and stock operations run in database transactions.
- Error responses never contain stack traces or database internals:
  `{ "error": { "code": "…", "message": "…" } }`. Codes are stable strings; the apps translate
  them.
