# Decisions log

The specification says: *"where ambiguous, choose the conservative interpretation and log
it."* This file is that log, plus the few places where the build deliberately goes beyond or
departs from the literal text. Each entry says what was decided and why.

## Money and orders

1. **Debt means delivered orders only.** The unpaid balance of an order becomes debt when
   the goods are handed over. Money received on approved or prepared orders is shown as an
   advance. *Why:* an undelivered order can still fail; counting it as debt would overstate
   what shops owe.
2. **Payments start at `approved`.** Submitted or rejected orders can still be edited or
   cancelled, so they cannot receive money (`ORDER_NOT_PAYABLE`). *Why:* a payment against
   an order whose total can still change, or that can disappear, breaks the balance.
3. **"Owner" of a payment = the person who recorded it.** Only they may correct it, on the
   same company-local day.
4. **Employees collect for their own orders and for markets they are responsible for**, not
   for any order. *Why:* the spec gives employees payment rights without saying over what;
   the narrower scope protects the cash trail.
5. **Preparation checks stock but does not reserve it; delivery does not deduct it.** The
   deduction is a manual `out_delivery` movement, as the spec requires. *Consequence:* two
   orders can both pass preparation against the same stock; the second stock movement is then
   refused with `INSUFFICIENT_STOCK`, never allowed to go negative.
6. **Invoice snapshot:** regenerated on every change while the order is still editable
   (submitted / rejected), because its totals change; frozen once the order is approved.
   *Why:* reconciles "snapshot regenerated when items change" with "invoice snapshot
   immutable".
7. **Document numbers use the company-local month** (`COMPANY_TIMEZONE`, default
   `Africa/Algiers`), so an order placed at 00:30 on the 1st belongs to the new month.
8. **`expectedVersion` is optional on the REST API** (as specified), but both clients always
   send it when editing, and the Android app cannot even build an `order.update` without it.

## Markets, notes, visits

9. **Employees edit only markets they created or are responsible for**, and may assign a
   market only to themself.
10. **Duplicate distance: 50 m.** The spec asks for a geographic duplicate check without a
    threshold. 50 m catches the same shop entered twice and rarely flags a neighbour.
11. **Deleting a note:** the author, the CEO or a superviser (any employee may still *edit*
    any note, the approved rule). Deletion is soft.
12. **Supervisers see no money.** No payments, debts or financial reports, and their activity
    feed leaves out financial entities. *Why:* the spec says they cannot see financial
    reports; payments and debts are the same information.

## Offline sync

13. **Records created offline keep the id the phone gave them** (markets, notes, visits,
    payments; orders already did). The server stores `id = clientUuid`. *Why:* one push can
    then contain a new market *and* the visit and order that refer to it. If that id already
    belongs to another record, the request is refused with `403`.
14. **Batches are cut before an operation that needs a record created or changed earlier in
    the same batch**; the next round sends it. *Why:* every result in a batch is then
    independent of the others.
15. **Operations that depend on a refused one are held back**, not sent, and marked
    `DEPENDS_ON_FAILED_OP`. Retrying the refused operation re-queues the whole chain.
16. **A retry gets a new operation id.** The server remembers the result of every operation id
    and answers a re-sent id with the stored result, so re-sending a refused operation under
    the same id would only repeat the refusal.
17. **After a refusal the app fetches the record from the server at once**, so the screen
    shows the server's version without waiting for the next full pull.
18. **Pull window:** `since` advances only after a complete pull, to the server time of its
    first page, so changes made during the pull are fetched again next time. A record with
    operations still queued is not overwritten by a pull until they are sent.
19. **Dismissing a refused operation keeps it in a local conflict log**; money operations
    need an explicit confirmation first.
20. **A phone's local data belongs to one account.** Signing in with another account is
    refused while operations are still waiting to be sent (`DEVICE_HAS_UNSYNCED_DATA`).

## Android app

21. **Stockers process orders on the web.** Approve / reject / prepare / deliver have no sync
    operations in the spec and delivery needs a photo upload, so on Android a stocker sees
    orders read-only, with a notice.
22. **Debts and inventory are online screens with an offline copy** of the last answer. They
    are not part of `/sync/pull`.
23. **French is the default Android language** (`values/` = French, plus `values-en/` and
    `values-ar/`), instead of the literal `values/{,fr,ar}`. *Why:* a phone set to any other
    language falls back to French, the company's working language and the server's default
    preference. All three languages are complete.
24. **Location sharing reports `unavailable`** when the phone has had no fix for two minutes,
    instead of resending an old position.

## Web app (additions beyond the spec)

25. **Market account statement** (`/markets/:id/statement`, API
    `GET /markets/:id/statement`): printable, period filter, running balance.
26. **Payment receipt** (`/payments/:id/receipt`, API `GET /payments/:id/receipt`):
    printable, reference `PAY-XXXXXXXX`; the app opens it right after a payment is recorded.
27. **Reorder:** start a new order from a previous one. Lines are re-priced at today's prices;
    deactivated products are skipped with a message.
28. **Debt age:** debts unpaid for 60 days or more are highlighted.
29. **Unsaved-changes warning** on forms before leaving the page.
30. **24-hour clock** in every language.
31. **Lazy-loaded pages** to keep the first load small on mobile connections.

## Deployment

32. **Uploads are stored in the database by default** (`UPLOAD_DRIVER=db`): Render's free disk
    is wiped on every deploy. Files are served only to signed-in users.
33. **Migrations run at start** (`npm start` = `prisma migrate deploy` + server), against
    Neon's direct (non-pooled) URL, `DIRECT_DATABASE_URL`.
34. **First CEO account at the first start**, from `SEED_CEO_PASSWORD`, and only while the
    database has no account at all. Nothing has to be run against the production database
    from a computer. Because the account is reachable from the internet before its owner
    signs in, the password needs 12+ characters (the normal minimum is 8), and it must be
    changed at the first sign-in.
35. **Frankfurt, free plan:** Render's Frankfurt region and Neon's AWS Europe Central 1 are the
    closest to Algeria, and the free plan costs nothing while the team tries the app. Upgrading
    is a dashboard setting.
