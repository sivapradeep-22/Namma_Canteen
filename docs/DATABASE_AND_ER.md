# Database Schema & Entity-Relationship Architecture (Track B)

## 1. Overview

Namma Canteen Track B persists all operational, financial, identity, menu, inventory, and audit records in PostgreSQL (Cloud SQL PostgreSQL instance in `asia-south1`, managed with Drizzle ORM in `src/db/schema.ts` and SQL functions/triggers/RLS in `src/db/migrations/0001_track_b_functions_and_rls.sql`).

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
  PROFILES ||--o| WALLETS : owns
  PROFILES ||--o{ WALLET_LEDGER : records
  PROFILES ||--o| ID_CARDS : holds
  ID_CARDS ||--o| CARD_PINS : protects
  CANTEENS ||--o{ STALLS : contains
  CANTEENS ||--o{ PICKUP_SLOTS : schedules
  CANTEENS ||--o{ TOKEN_COUNTERS : sequences
  STALLS ||--o{ MENU_ITEMS : serves
  CATEGORIES ||--o{ MENU_ITEMS : classifies
  MENU_ITEMS ||--o{ PRICE_HISTORY : versions
  PROFILES ||--o{ ORDERS : places
  STALLS ||--o{ ORDERS : fulfills
  ORDERS ||--|{ ORDER_ITEMS : contains
  MENU_ITEMS ||--o{ ORDER_ITEMS : referenced_by
  ORDERS ||--o| PAYMENTS : settled_by
  ORDERS ||--o| FEEDBACK : rated_by
  PROFILES ||--o{ COMPLAINTS : files
  MENU_ITEMS ||--o{ WASTAGE_RECORDS : logs
  PROFILES ||--o{ NOTIFICATIONS : receives
```

## 3. Tables (24 Total)

| Group | Tables | Purpose & Constraints |
|---|---|---|
| **Identity & Access** | `profiles`, `id_cards`, `card_pins` | User roles (`student`, `staff`, `admin`), per-staff RBAC `permissions`, 5-attempt login lockout, card UID, freeze state, lunch tap-in timestamp (`last_check_in_at`), hashed card PINs isolated in `card_pins`. |
| **Wallet & Payments** | `wallets`, `wallet_ledger`, `payments` | Non-negative wallet balance (`chk_wallets_balance_nonneg`), positive balance cap (`chk_wallets_max_positive`), optimistic version column, idempotent `wallet_ledger` (`idempotency_key` unique), and `payments` linked to `orders`. |
| **Canteen & Catalog** | `canteens`, `stalls`, `categories`, `pickup_slots`, `menu_items`, `price_history` | Single Track B canteen (`NC`), 5 stalls, 5 categories, timed pickup slots (`chk_slots_booked_nonneg`, `chk_slots_max_positive`), non-negative prices/stock (`chk_menu_price_nonneg`, `chk_menu_stock_nonneg`), and immutable `price_history`. |
| **Orders & Tokens** | `token_counters`, `orders`, `order_items` | Composite key `(canteen_id, token_date)` for daily `NC-001`..`NC-999` sequential tokens, `orders` idempotency (`idempotency_key`), `cart_hash` for 2-minute duplicate detection (BR-17), locked unit price snapshots in `order_items` (`chk_order_items_qty_pos`). |
| **Inventory & Wastage** | `ingredients`, `stock_transactions`, `wastage_records` | Raw ingredient inventory (`chk_ingredients_stock_nonneg`), immutable stock movement ledger, and positive-portion wastage logs (`chk_wastage_portions_pos`). |
| **Support, Ops & Audit** | `notifications`, `announcements`, `feedback`, `complaints`, `system_settings`, `audit_logs` | Single feedback per order (`order_id` unique, rating 1–5), complaint internal notes hidden from students, global Track B thresholds (`demo_mode`, `grace_period_minutes`, `max_wallet_balance`), and append-only `audit_logs`. |

## 4. Append-Only & Row-Level Security Enforcement

- **Append-Only Audit Logs (`trg_audit_logs_append_only`)**: A `BEFORE UPDATE OR DELETE` PostgreSQL trigger executes `fn_prevent_audit_log_mutation()`, raising SQLSTATE `42501` (`audit_logs is append-only`) so audit records cannot be altered or purged.
- **Row-Level Security (`RLS`)**: Enabled on `wallets`, `wallet_ledger`, `id_cards`, `card_pins`, `orders`, and `complaints`, with `card_pins` strictly excluded from client access (`card_pins_strict_policy`). Server bootstrap responses also filter financial/order rows per authenticated actor (`FR-H20`).
