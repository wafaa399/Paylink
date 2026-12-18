# ADR 0001: Data Ownership

- Status: Accepted
- Date: 2026-12-17
- Owners: Money Core (Person A), Payment & Integration (Person B), Admin / Support / Phase 2 (Person C)

## Context

PayLink is split across three work streams that share one PostgreSQL database. Without clear ownership, modules read and write each other's tables directly, which breaks invariants (for example the ledger immutability trigger or the wallet row lock) and makes concurrency fixes unsafe. [ADR 0002](0002-module-communication.md) proposes that modules talk through in-process interfaces and share the caller's open `pg` client when one operation must commit atomically across modules.

## Decision

Each business table has one writer module. The shared audit log is the exception. Modules may append records for actions they perform. Other modules read the owner's data through the owner's interface or read-only repository methods, never with ad-hoc writes.

### Ownership map

| Table | Owner | Notes |
|---|---|---|
| `customer` | Money Core (A) | Includes verification level, account status, `blocked_until`, `password_hash`. |
| `wallet` | Money Core (A) | Cached balances are updated only by the ledger repository under `SELECT ... FOR UPDATE`. |
| `ledger_entry` | Money Core (A) | Append-only. Immutability trigger refuses UPDATE/DELETE/TRUNCATE. |
| `top_up` | Money Core (A) | Card and agent-cash top-ups. Linked from `ledger_entry.top_up_id`. |
| `biller` | Money Core (A) — Catalog | Seeded by migration and managed through the admin catalog service. |
| `biller_service` | Money Core (A) — Catalog | Includes `min_amount` / `max_amount`. |
| `service_input_field` | Money Core (A) — Catalog | Ordered by `display_order`. |
| `fee_config` | Money Core (A) — Fees | Includes `min_fee` / `max_fee` and promotion columns. |
| `fee_tier` | Money Core (A) — Fees | Non-overlapping tiers per fee config. |
| `commission_rate` | Money Core (A) — Fees | Non-overlapping per biller. |
| `limit_config` | Money Core (A) — Fraud | Global per customer type/level, optional per-biller override. |
| `money_core_seed` | Money Core (A) — Migrations | Records inserted rows on new installations. Rollback stops if the record table is absent, seed rows have changed or deletion would remove dependent data. |
| `audit_log` | Shared append-only | Admin and ledger repositories insert events. The trigger rejects updates and deletes. |
| `admin_user` | Admin / Support (C) | Admin login reads it; Money Core only adds `password_hash` for authentication. |
| `payment`, `payment_event` | Payment (B) | Money Core reads payment rows for holds, fraud checks, audit attribution and history. |
| `refund_request` | Payment (B) | Money Core stores the reference and reads the customer's refund status for history. |

### Cross-module contracts

Payment Processing calls the following [Money Core interfaces](../person-a/wallet-interface.md) with the transaction's open PostgreSQL client.

1. **Wallet.** Payment Processing calls `wallet.hold(client, request)` before sending the bill. A successful result from the biller leads to `wallet.capture(client, payment)` after the status changes to `COMPLETED`. A definitive failure leads to `wallet.release(client, payment)`. An uncertain result leaves the hold in place.
2. **Ledger references.** Payment Processing supplies payment and refund IDs. These are plain `BIGINT` columns without foreign keys because deleting a parent must never rewrite an immutable ledger entry. Money Core owns the foreign key from `ledger_entry.top_up_id` to `top_up`.
3. **Fees.** `fees.calculate(client, { billerId, billAmount, agentId })` returns the fee, commission and configuration IDs. Payment Processing persists the quote. Capture posts the bill and any fee separately and credits any agent commission in the same transaction.
4. **Fraud.** After inserting one matching `INITIATED` payment, Payment Processing calls `fraud.check(client, { customerId, walletId, totalAmount })`. Fraud reads the bill amount before fees, locks the customer with `FOR NO KEY UPDATE` to serialize limit checks and excludes this payment from the prior attempt count. It can update `customer.blocked_until`.
5. **Catalog.** Payment Processing checks biller availability through its read-only `findBiller` query. Catalog owns the service definitions and input fields. Adding a payable biller also requires fee configuration and an adapter registered in Biller Integration (Hard Case #8).
6. **Admin actions (A/C):** Customer verification and block/unblock are performed by the accounts service after admin authentication; each change writes an `audit_log` row in the same transaction. Biller CRUD writes `biller`, `biller_service`, `service_input_field` and its audit row in the same transaction. `audit_log` rows are never edited or deleted.

## Consequences

- Table ownership is enforceable in review: a PR that writes another module's table is rejected unless it goes through the owning module's interface.
- Cross-module operations stay atomic by passing the open `pg` client; each module still owns validation and locks for its own tables.
- Both logs reject updates and deletes. The ledger also rejects truncation. Restrict database privileges to prevent truncation of the audit log.
- SQL-level schema changes to an owned table must be coordinated with its owner.
