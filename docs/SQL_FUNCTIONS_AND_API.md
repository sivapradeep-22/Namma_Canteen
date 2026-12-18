# SQL Functions, Security Primitives & REST API Specification

## 1. PostgreSQL Stored Functions (`0001_track_b_functions_and_rls.sql`)

| Function | Purpose | Key Logic |
|---|---|---|
| `fn_next_daily_token(p_canteen_id, p_token_date)` | Atomic sequential daily pickup token generator (`FR-H10`) | Checks active canteen, performs `INSERT ... ON CONFLICT DO UPDATE` on `token_counters`, enforces daily limit (`LEAST(daily_token_limit, 999)`), returns `NC-001`..`NC-999`. |
| `fn_estimate_wait_minutes(p_stall_id)` | Queue wait-time estimator (`FR-H13`) | `(COUNT(*) FILTER (WHERE status IN ('received','accepted','preparing')) * 4) + 3` minutes. |
| `fn_is_lunch_checkin_valid(p_student_id)` | Campus ID card lunch window check (`FR-H02`, `BR-22`) | Verifies card is not frozen and `last_check_in_at >= NOW() - lunch_check_in_window_hours`. |
| `fn_prevent_audit_log_mutation()` | Append-only audit protection (`FR-107`) | Rejects `UPDATE` and `DELETE` on `audit_logs` with `ERRCODE = '42501'`. |

## 2. Cryptographic & Auth Controls (`src/lib/security.ts`, `src/middleware/auth.ts`)

- **Password & PIN Hashing**: `scryptSync` with 16-byte random salt and `timingSafeEqual`.
- **Session Tokens**: HMAC-SHA256 signed payload (`sub`, `email`, `role`, `exp`) verified in `optionalAuth` / `requireAuth` middleware. Stored strictly in JavaScript memory (`getInMemorySessionToken` / `setInMemorySessionToken`), never in `localStorage`.
- **QR Token Payloads**: Signed as `NCQR:<orderId>:<token>:<canteenId>:<hmac16>` so counter scans verify cryptographic integrity before transitioning orders to `collected`.
- **Error Envelope**: All API failures return `{ code, message, details? }` mapped from `AppError`.

## 3. REST & SSE Endpoints (`src/backend/apiRouter.ts`)

| Endpoint | Method | Auth / RBAC | Description |
|---|---|---|---|
| `/api/health` | `GET` | Public | Verifies PostgreSQL connectivity (`SELECT 1`). |
| `/api/realtime/stream` | `GET` | Optional | Server-Sent Events (SSE) live stream scoped by role/user. |
| `/api/bootstrap` | `GET` | Optional | Public catalog when signed out; role-isolated operational snapshot when signed in. |
| `/api/auth/login` | `POST` | Public | Email/password login with 5-attempt lockout (`423 LOGIN_LOCKED`). |
| `/api/auth/demo-login` | `POST` | Public (`demoMode`) | Quick role/account switch; blocked with `403 DEMO_MODE_REQUIRED` when Demo Mode is off. |
| `/api/auth/register` | `POST` | Public | Student registration creating profile, starter wallet, ID card, and hashed PIN. |
| `/api/auth/firebase` | `POST` | Firebase ID Token | Exchanges verified Firebase Google ID token for app profile. |
| `/api/auth/me` | `GET` | Authenticated | Returns resolved server actor & permissions. |
| `/api/profile` | `PATCH` | Authenticated | Updates student name, department, dietary tags, and preferences. |
| `/api/cards/tap-in` | `POST` | `student` | Verifies card PIN (5 failures -> 10m `PIN_LOCKED`) and records lunch check-in. |
| `/api/cards/freeze` | `POST` | `student` | Freezes student campus ID card immediately. |
| `/api/cards/unfreeze` | `POST` | `student` | Verifies PIN before unfreezing card. |
| `/api/wallet/top-up` | `POST` | `student` | Idempotent wallet top-up enforcing `max_wallet_balance` (`FR-51`). |
| `/api/orders` | `POST` | `student` | Atomic transaction: `BR-03` (max 3 active), `BR-17` (2m duplicate guard), `BR-22` (lunch tap-in), stock deduction, wallet debit, `fn_next_daily_token`, SSE emit. |
| `/api/orders/:id/cancel` | `POST` | `student` / `staff` (`ORDER_CANCEL`) / `admin` | Cancels order, refunds wallet if paid, restocks if `!prepStarted` or logs wastage if `prepStarted`. |
| `/api/staff/orders/walk-in` | `POST` | `staff`/`admin` (`ORDER_ON_BEHALF`) | Counter walk-in order creation with immediate payment settlement. |
| `/api/staff/orders/:id/status` | `PATCH` | `staff`/`admin` (`ORDER_STATUS`) | Validates transition graph (`accepted -> ready` allowed directly only for all-snack orders). |
| `/api/staff/orders/:id/expire` | `POST` | `staff`/`admin` (`ORDER_STATUS`) | Applies missed-pickup policy (80% wallet refund, snack restock or wastage); `forceDemo` requires `demoMode`. |
| `/api/staff/tokens/verify` | `POST` | `staff`/`admin` (`ORDER_STATUS`) | Verifies `NCQR:...` HMAC signature or token number and transitions `ready -> collected`. |
| `/api/staff/payments/:id/record` | `POST` | `staff`/`admin` (`CASH_RECORD`) | Marks pending counter cash/card payment as `paid`. |
| `/api/menu-items` (+ `/:id`, `/availability`, `/stock`, `/price`) | `POST`/`PATCH`/`DELETE` | `MENU_EDIT`, `AVAILABILITY_TOGGLE`, `STOCK_EDIT`, `PRICE_EDIT` | Separates item detail edits from immutable `price_history` updates (`BR-08`). |
| `/api/inventory/ingredients` (+ `/:id/adjust`, `/wastage`) | `POST` | `STOCK_EDIT` | Updates ingredient levels and logs `stock_transactions` / `wastage_records`. |
| `/api/admin/*` | `POST`/`PATCH` | `admin` (`USER_MANAGE`, `SETTINGS_EDIT`) | Stalls, pickup slots, staff creation, stall assignments, 18 permissions matrix, wallet adjustments, complaints, announcements, system settings, and demo DB reset. |
| `/api/complaints`, `/api/feedback`, `/api/notifications/*` | `POST`/`PATCH` | Authenticated | Student complaints, 1-per-order verified ratings (`BR-11`), and notification read markers. |
