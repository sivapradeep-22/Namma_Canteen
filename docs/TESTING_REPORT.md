# Testing & Verification Report

## 1. Automated Integration Test Suite (`npm test` -> `tsx --test tests/*.test.ts`)

Executed against live Cloud SQL PostgreSQL (`asia-south1`) and Express `/api` router:

| # | Test Suite | Result | Verified Behaviors |
|---|---|---|---|
| 1 | Health & idempotent database seeding | PASS | `GET /api/health` returns `200 { ok: true, track: 'track-b' }`, idempotent seeding initializes 12 menu items, unauthenticated `/api/bootstrap` isolates `orders` & `students` while returning catalog + `demoAccounts`. |
| 2 | Auth, lockout, registration & RBAC | PASS | Student registration (`201`) creates profile + starter wallet + card UID; valid login (`200`); 5 consecutive wrong passwords trigger `423 LOGIN_LOCKED`; `student` and `staff` lacking `PRICE_EDIT`/`ORDER_CANCEL` receive `403`. |
| 3 | Card security & PIN lockout | PASS | PIN check-in (`200`); freezing ID card blocks wallet checkout (`403 CARD_FROZEN`); invalid unfreeze PIN rejected (`401`); 5 failed PIN attempts lock tap-in (`423 PIN_LOCKED`). |
| 4 | Atomic checkout & business rules | PASS | Sequential `NC-007` token generated via `fn_next_daily_token`; exact wallet debit & stock decrement; `idempotencyKey` deduplication (`200`); `BR-03` max 3 active orders (`409`); `BR-17` 2-min duplicate guard + `confirmDuplicate`; `BR-22` lunch tap-in guard (`403 CHECKIN_REQUIRED`). |
| 5 | Order lifecycle & missed pickup | PASS | Snack direct `accepted -> ready` preserves `prepStarted = false`; `DEMO_MODE_REQUIRED` (`403`) blocks `forceDemo` when Demo Mode is off; `expireReadyOrder` refunds 80% & restocks snack; cancelling prepped order refunds wallet & logs wastage. |
| 6 | QR signature verification | PASS | Tampered `NCQR:...` rejected (`state: 'invalid'`); valid QR transitions `ready -> collected`; duplicate scan returns `state: 'already_used'`. |
| 7 | Append-only `audit_logs` trigger | PASS | Direct PostgreSQL `DELETE` and `UPDATE` statements on `audit_logs` fail against `trg_audit_logs_append_only`. |

**Summary**: `7 passed, 0 failed`.

## 2. Typecheck & Production Build

- **`npm run lint` (`tsc --noEmit`)**: Exit code `0` (0 TypeScript errors).
- **`npm run build` (`vite build`)**: Build succeeded cleanly.

## 3. Live Dev Server Verification (`http://localhost:3000`)

| Request | Status | Observed Output |
|---|---|---|
| `GET /api/health` | `200` | `{"ok":true,"service":"namma-canteen-api","track":"track-b"}` |
| `GET /api/bootstrap` | `200` | Returns seeded `canteen`, `stalls`, `categories`, `pickupSlots`, `menuItems`, `settings`, `demoAccounts` |
| `POST /api/auth/demo-login` (`{"emailOrRole":"student"}`) | `200` | Returns signed HMAC session token (`nc1....`) for `stu-1` (`ananya.k@campus.edu`) |
| `GET /` | `200` | Serves SPA HTML entrypoint |
