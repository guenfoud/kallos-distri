# Android app (`android/`)

Offline-first field app for employees, with read-mostly views for the other roles.
Kotlin 2.0, Jetpack Compose (Material 3), Room, WorkManager, Retrofit + kotlinx.serialization,
MapLibre with OpenFreeMap tiles. Package `com.sgdl.app`, minSdk 24, targetSdk 35.

## Build requirements

- **JDK 17** (`JAVA_HOME`).
- **Android SDK** with platform 35 and build-tools 34 or newer. The simplest way is Android
  Studio; its SDK path goes in `android/local.properties` (git-ignored):

  ```properties
  sdk.dir=C\:\\Users\\you\\AppData\\Local\\Android\\Sdk
  ```

- Gradle comes with the wrapper (`gradlew` / `gradlew.bat`, Gradle 8.7, AGP 8.6.1).

## Flavors (dimension `target`)

| Flavor | API base URL | Network security |
|---|---|---|
| `emulator` | `http://10.0.2.2:4000` (the PC seen from the Android emulator) | cleartext to `10.0.2.2` only |
| `lan` | `apiUrl` in `android/lan-api-url.properties`, or `SGDL_LAN_API_URL` | cleartext to that host only (generated config) |
| `staging` | `apiUrl` in `android/staging-api-url.properties`, or `SGDL_STAGING_API_URL` | HTTPS only, system certificates |

The URL is validated at build time (scheme, host, no path, no credentials; `https://`
required for staging). A missing or invalid URL fails only the builds of that flavor, with a
clear message. Copy the `.example` files to start:

```properties
# android/staging-api-url.properties  (git-ignored)
apiUrl=https://kallos-distri-api.onrender.com
```

The URL is baked into `BuildConfig.API_BASE_URL`; the app adds `/api/v1/`.

## Commands

Run from `android/`:

```powershell
.\gradlew.bat testEmulatorDebugUnitTest      # unit tests
.\gradlew.bat assembleEmulatorDebug          # APK for the emulator
.\gradlew.bat lintEmulatorDebug              # Android lint
.\gradlew.bat assembleStagingDebug           # APK for phones, against the deployed API
```

APKs land in `app/build/outputs/apk/<flavor>/debug/`. They are debug-signed, for
sideloading (Settings → allow installing unknown apps). Each flavor has its own application
id suffix (`.emulator`, `.lan`, `.staging`), so they can be installed side by side.

### Trying it against the local API

1. Start the server (`server/`, `npm run dev`) on port 4000.
2. Start an Android emulator and install `app-emulator-debug.apk`.
3. Sign in with one of the demo accounts (see [SERVER.md](SERVER.md#demo-data)).

For a real phone on the same Wi-Fi, use the `lan` flavor with the PC's address, e.g.
`apiUrl=http://192.168.1.20:4000`, and allow port 4000 in the PC's firewall.

## How it works

### Offline first

- Room mirrors what the account may see: markets, notes, visits, products, categories,
  market prices, orders with lines, invoices and payments. Employees' product rows never
  contain stock.
- Every change is written locally **and** queued in `sync_queue` in one transaction, with its
  own `clientUuid`. New records get their final id on the phone (the server keeps it).
- `SyncWorker` (WorkManager) runs when there is a network: right after a change, and every
  15 minutes otherwise. It pushes queued operations to `POST /sync/push`, then pulls changes
  from `GET /sync/pull`.
- The sync engine (`sync/SyncEngine.kt`) is plain Kotlin behind two interfaces, so it is
  unit-tested without Android. Its rules are in [DECISIONS.md](DECISIONS.md#offline-sync):
  dependent operations are never sent in the same batch, operations depending on a refused one
  are held back, a version conflict is never retried silently, and money operations are never
  dropped without the user confirming.

### Screens

| Screen | Who | Notes |
|---|---|---|
| Sign in, forced password change, terms gate | all | language picker on the sign-in screen |
| Home | all | sync summary, open visit, location sharing (employees), shortcuts |
| Markets: list / map | all | search, "mine", List ⇄ Map (MapLibre + OpenFreeMap) |
| Market: create | ceo, superviser, employee | location picker on the map, "use my location", duplicate warning |
| Market: detail | all | call, directions, check in, new order, notes, recent orders and visits |
| Visits | employee (own), ceo / superviser (all) | check out with a result, cancel with a reason |
| Products | all | stock shown to ceo / stocker only |
| Orders: list / detail | all | status filter, search, totals, payments, balance |
| Order: create / edit / reorder | ceo, employee | cart, market prices, discount, conflict banner with Refresh |
| Payments | ceo, employee | full-balance shortcut, confirmation before queuing |
| Debts | ceo, employee | online, with the last answer kept for offline use; 60+ days in red |
| Inventory | ceo, stocker | online with offline copy, low-stock filter |
| Sync | all | "Sync errors", "Pending operations: n", retry / dismiss, conflict log |
| Settings | all | language, password, location sharing, about, legal, sign out |

Stockers see orders read-only: processing (approve, reject, prepare, deliver with photo) is
done on the web dashboard.

### Location sharing

Employees switch it on from Home or Settings. The app asks for location permission (and the
notification permission on Android 13+), then starts a **foreground service** of type
`location` with a permanent notification and a Stop action. It sends a position about every
30 seconds; without a fix for two minutes it reports "unavailable". Stopping, signing out or
the Stop action delete the position on the server. It never starts by itself, also not after a
reboot.

### Adaptive layout, languages

- Bottom navigation bar below 600 dp width, navigation rail from 600 dp; content is at most
  840 dp wide.
- French (default), English and Arabic (right-to-left). The language follows the account's
  preference and can be changed in Settings (per-app language on Android 13+).
- Money is formatted as `1,250.50 DA` and kept left-to-right inside Arabic text.

## Tests

- `MoneyMathTest`: the shared vectors in `shared/money-vectors.json` (the same ones the
  server and the web app use), overflow, and parsing of amounts typed by people
  (`1 250,50`, `1,250.50 DA`, …).
- `SyncEngineTest`: applied / duplicate / retryable / refused / conflict results, held-back
  dependents, batch cutting, offline and expired-session handling, paged pull and its resume
  point.
- `PayloadsTest`: `order.update`, `order.submit` and `order.cancel` always carry
  `expectedVersion`; coordinates only as a pair; payment amounts positive.
