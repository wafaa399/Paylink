# FR-24 — editing fees and limits from the admin side

## What exists today

- `fee_config` (migration `1796925748647_add-fee-config.js`) holds `fee_config_id`, `biller_id`, `fee_type`, `fee_value`, `is_active` and the promotion columns; migration `1797320000000_fee-config-min-max-audit-log.js` adds `min_fee`, `max_fee` with check constraints (`min_fee >= 0`, `max_fee >= 0`, `max_fee >= min_fee`) and creates the `audit_log` table.
- `limit_config` (migrations `1796926267764_add-limit-config.js`, `1796928715273_add-biller-to-limit-config.js`) holds the daily and per-transaction limits.
- Read path only: `src/modules/fees/fees.routes.js` exposes `GET /api/fees/quote`.
- The admin surface (`src/app.js` lines 23-25) mounts `createAdminAuthRoutes`, `createAccountsRoutes` and `createBillerAdminRoutes`. `billerAdmin.routes.js` has five endpoints — create biller, update biller, create service, update service, add input field — and none of them touches `fee_config` or `limit_config`.

So FR-24 has tables, constraints and an audit table, but no way for an admin to change a fee or a limit.

## The gap to close

Two endpoints, both behind `createRequireAdmin(["ADMIN"])` like the existing biller admin routes:

| Method and path | Body | Effect |
| --- | --- | --- |
| `PATCH /api/admin/fee-configs/:feeConfigId` | `fee_value`, `min_fee`, `max_fee`, `is_active`, `effective_from`, `effective_to` (all optional, at least one required) | Updates one `fee_config` row inside a transaction and writes one `audit_log` row |
| `PATCH /api/admin/limit-configs/:limitConfigId` | `daily_limit`, `per_transaction_limit` (optional, at least one required) | Updates one `limit_config` row and writes one `audit_log` row |

Rules worth agreeing before either is written:

1. Money columns are `NUMERIC(12,4)`; the API accepts strings and never floats, matching the existing fee and wallet code.
2. `min_fee <= max_fee` and both `>= 0` are already database constraints — return 400 rather than letting a constraint error reach the client as a 500.
3. A fee change must not rewrite history: existing payments keep their recorded fee. The new row applies from `effective_from`, so an edit to a live config sets `effective_to` and inserts a new row if the team wants an audit trail of prices, not just of edits.
4. Every write records `admin_id`, `action`, the old and new values and a timestamp in `audit_log`, so an admin edit is as traceable as a money movement.
5. `per_transaction_limit` must stay within the wallet tier limits already enforced (BASIC 5000 per day, VERIFIED 30000 per day, 10000 per transaction) or the admin edit can create a configuration the payment path rejects.

## Coordination with Person C

Person C owns the limit and fee checks in the payment path. Before the endpoints are written, agree:

- which table is the source of truth when `limit_config` and the wallet tier disagree;
- whether the audit row is written by the route or inside the same repository transaction as the update (the ledger does the latter);
- who writes the integration test — a `PATCH` followed by a `/api/fees/quote` that returns the new fee is the smallest honest test.
