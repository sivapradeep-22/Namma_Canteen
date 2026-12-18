# Environment Setup & Track A Migration Guide

## 1. Local / Cloud SQL Environment Variables

Set the following variables in `.env` (never commit secrets; use `.env.example` as reference):

| Variable | Purpose |
|---|---|
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | PostgreSQL connection parameters used by `src/db/index.ts` and `drizzle.config.ts` (`ssl: false` on local Cloud SQL Auth Proxy / private socket). |
| `SESSION_SECRET` | Optional HMAC signing secret for Track B session tokens and `NCQR:...` signatures (defaults safely to deterministic dev secret only if omitted locally). |
| `VITE_FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`, etc. | Configured via `/firebase-applet-config.json` for optional Google Sign-In verification (`/api/auth/firebase`). |

## 2. Running & Verifying Track B

1. **Install dependencies**: `npm install`
2. **Push schema & apply Track B SQL migration**:
   - `npx drizzle-kit push`
   - Run `src/db/migrations/0001_track_b_functions_and_rls.sql` (append-only trigger, SQL functions, RLS policies)
3. **Start server (API + Vite dev middleware on port 3000)**: `npm run dev`
4. **Typecheck, Build & Integration Tests**:
   - `npm run lint` (`tsc --noEmit`)
   - `npm run build` (`vite build`)
   - `npm test` (`tsx --test tests/*.test.ts`)

## 3. Track B -> Track A Compatibility Path (Spring Boot 3 + MySQL 8)

The frontend is completely decoupled from PostgreSQL/Express through the REST contract under `src/services/`:

- **Transport Layer (`src/services/client.ts` & domain services)**: Moving from Track B (Express + PostgreSQL + SSE) to Track A (Spring Boot 3 + Spring Security + MySQL 8 + Flyway + STOMP WebSocket) only requires swapping the HTTP base URL / token refresh interceptor and mapping `RealtimeService` from `EventSource('/api/realtime/stream')` to STOMP `/topic/*` subscriptions.
- **Database & Business Rules Preserved**:
  - `orders` stores `unit_price` snapshots in `order_items` (`BR-08`), `prep_started` flags (`BR-04`), and `idempotency_key` + `cart_hash` (`BR-17`).
  - Sequential daily tokens (`fn_next_daily_token`) map directly to a MySQL `SELECT ... FOR UPDATE` counter table inside a Spring `@Transactional` service.
  - RBAC permission codes (18 Blueprint permissions) map cleanly to `SimpleGrantedAuthority` checks (`@PreAuthorize("hasAuthority('PRICE_EDIT')")`).
  - Track A-annotated UI workflows (`FR-13..16`, `FR-83..107`) remain cleanly labeled via `ScopeNote` while sharing the exact DTO models in `src/types/domain.ts`.
