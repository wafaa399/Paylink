# ADR 0001: Data Ownership

- Status: Accepted
- Date: 2026-12-17
- Owners: Money Core (Person A), Payment & Integration (Person B), Admin / Support / Phase 2 (Person C)

## Context

PayLink is split across three work streams that share one PostgreSQL database. Without clear ownership, modules read and write each other's tables directly, which breaks invariants (for example the ledger immutability trigger or the wallet row lock) and makes concurrency fixes unsafe. Person B's ADR 0002 already defines that modules talk through in-process interfaces and share the caller's open `pg` client when one operation must commit atomically across modules.

## Decision

Each table has exactly one owning module. The owner is the only module allowed to write the table. Other modules read the owner's data through the owner's interface or read-only repository methods, never with ad-hoc writes.

### Ownership map

| Table | Owner | Notes |
|---|---|---|
| `customer` | Money Core (A) | Includes verification level, account status, `blocked_until`, `password_hash`. |
| `wallet` | Money Core (A) | Cached balances are updated only by the ledger repository under `SELECT ... FOR UPDATE`. |
| `ledger_entry` | Money Core (A) | Append-only. Immutability trigger refuses UPDATE/DELETE/TRUNCATE. |
| `top_up` | Money Core (A) | Card and agent-cash top-ups. Linked from `ledger_entry.top_up_id`. |
| `biller` | Money Core (A) — Catalog | Written through admin catalog service only. |
| `biller_service` | Money Core (A) — Catalog | Includes `min_amount` / `max_amount`. |
| `service_input_field` | Money Core (A) — Catalog | Ordered by `display_order`. |
| `fee_config` | Money Core (A) — Fees | Includes `min_fee` / `max_fee` and promotion columns. |
| `fee_tier` | Money Core (A) — Fees | Non-overlapping tiers per fee config. |
| `commission_rate` | Money Core (A) — Fees | Non-overlapping per biller. |
| `limit_config` | Money Core (A) — Fraud | Global per customer type/level, optional per-biller override. |
| `audit_log` | Shared append-only | Written by the module performing the action; immutable via trigger. |
| `admin_user` | Admin / Support (C) | Admin login reads it; Money Core only adds `password_hash` for authentication. |
| `payment`, `payment_event` | Payment (B) | Money Core reads payment rows for limits/velocity; never writes them. |
| `refund_request` | Payment (B) | Money Core receives `refund_request_id` as a reference value. |

### Cross-module contracts

1. **Money movement (A -> B):** Person B calls the wallet interface (`src/modules/wallet/wallet.interface.js`) with `hold`, `release`, `debit`, `credit`, `refund`, `commission`. Every method accepts `{ client }` so the payment state change and the ledger entry commit in the same transaction (ADR 0002). The wallet module owns validation, sign mapping, idempotency and locking.
2. **Ledger references (B -> A):** `ledger_entry.payment_id` and `ledger_entry.refund_request_id` are plain `BIGINT` values without foreign keys. This is deliberate: `RESTRICT` would block payment cleanup, and `SET NULL` would fire the ledger immutability trigger. The referencing module is responsible for passing valid ids.
3. **Fees and commission (B -> A):** Person B calls `feeService.calculateForPayment({ billerId, amount, at, client })` or `feeService.quote(...)`. The service resolves active `fee_config`, promotion, tiers and commission in exact BigInt cents. Fee/commission amounts are returned as 2-decimal strings.
4. **Limits and velocity (B -> A):** Person B calls `fraudService.checkPayment({ customerId, amount, billerId, at, client })`. It returns `{ allowed, reason, code }`. The fraud module reads `customer` (Money Core) and `payment` (Payment module) read-only, and updates only `customer.blocked_until`.
5. **Catalog (B -> A):** Person B calls `catalogService.assertBillerAvailable(billerId)` and `catalogService.getService(serviceId)` to validate a biller or read its required input fields before calling the biller adapter. Adding a biller is a data change (admin API or SQL insert), not a code change (Hard Case #8).
6. **Admin actions (A/C):** Customer verification and block/unblock are performed by the accounts service after admin authentication; each change writes an `audit_log` row in the same transaction. Biller CRUD writes `biller`, `biller_service`, `service_input_field` and its audit row in the same transaction. `audit_log` rows are never edited or deleted.

## Consequences

- Table ownership is enforceable in review: a PR that writes another module's table is rejected unless it goes through the owning module's interface.
- Cross-module operations stay atomic by passing the open `pg` client; each module still owns validation and locks for its own tables.
- Audit entries and ledger entries are append-only by database trigger, so history cannot be rewritten.
- SQL-level schema changes to an owned table must be coordinated with its owner.
