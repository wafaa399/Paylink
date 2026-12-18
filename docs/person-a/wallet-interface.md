# Wallet / Money Core interface (for Person B — Payment & Integration)

Payment Processing passes its open PostgreSQL client to Money Core so payment
status and ledger movements commit together. See [data ownership](../adr/0001-data-ownership.md)
and [module communication](../adr/0002-module-communication.md).

## How to get it

```js
const createWalletModule = require("./src/modules/wallet");

const walletModule = createWalletModule(pool); // pool = your pg Pool
const wallet = walletModule.money;
```

`wallet` exposes: `hold`, `capture`, `release`, `debit`, `credit`, `refund`, `commission`,
`getWalletByCustomerId`, `keys`.

## Methods

The six individual ledger operations accept an input object. Payment Processing
uses the transaction methods below for holds, capture and release. Pass positive
PostgreSQL BIGINT IDs as decimal strings when they exceed JavaScript's safe
integer range. Unsafe numeric IDs are rejected.

```js
wallet.hold({
  walletId,            // required, positive integer
  amount,              // required, "200.00" (string or number, max 2 decimals, > 0)
  idempotencyKey,      // required, <= 150 chars, use wallet.keys.* below
  paymentId,           // optional, integer (stored on ledger_entry.payment_id)
  refundRequestId,     // optional, integer (stored on ledger_entry.refund_request_id)
  topUpId,             // optional top-up reference for credit
  description,         // optional string
  client,              // optional: YOUR open pg client inside BEGIN ... COMMIT
});
```

| Method     | entry_type  | Effect on wallet                          | Idempotency key helper        |
|------------|-------------|-------------------------------------------|-------------------------------|
| `hold`     | `HOLD`      | available −x, held +x                     | `keys.hold(paymentId)`        |
| `release`  | `RELEASE`   | available +x, held −x                     | `keys.release(paymentId)`     |
| `debit`    | `DEBIT`     | held −x (captures the hold)               | `keys.debit(paymentId)`       |
| `credit`   | `CREDIT`    | available +x                              | `keys.topUp(topUpId)`         |
| `refund`   | `REFUND`    | available +x                              | `keys.refund(refundRequestId)`|
| `commission` | `COMMISSION` | available +x                            | `keys.commission(paymentId)`  |

`wallet.keys.hold(42)` → `"payment:42:hold"`, `wallet.keys.refund(7)` → `"refund:7"`,
`wallet.keys.topUp("uuid")` → `"topup:uuid"`.

## Transaction rules (important)

1. **Pass `client` when you are inside a transaction.** The wallet entry is then
   written on your client, inside a `SAVEPOINT`, and is **never committed or released
   by the wallet module**. It commits when *you* `COMMIT`, and disappears if *you*
   `ROLLBACK`.
2. **The wallet row stays `FOR UPDATE`-locked until you commit.** Do not keep the
   transaction open while calling the biller over HTTP (ADR 0002: biller call is
   outside the transaction).
3. **Rejections do not poison your transaction.** If a hold is rejected (insufficient
   balance, key reuse, frozen wallet), the wallet rolls back only its own savepoint;
   your transaction is still usable and you decide whether to commit or roll back.
4. **Idempotency is exact.** Same key + same request (wallet, type, amount,
   description, paymentId, refundRequestId, topUpId) returns the original entry; same key +
   anything different throws `"Idempotency key already used"`.
5. **Do not pass a client you did not open with `BEGIN`.**

### Payment transaction sequence

1. In the initiation transaction, insert the payment, run fraud checks and call
   `wallet.hold(client, { walletId, amount: totalAmount, reference })`. Use the
   payment reference and the full bill plus fee. Insufficient funds return
   `false`. On success, record the hold and commit before contacting the biller.
2. Call the adapter outside the database transaction. Keep funds held while
   the outcome is uncertain.
3. Lock the payment in a new transaction. On success, mark it `COMPLETED` and
   call `wallet.capture(client, payment)`. It debits the bill, posts a nonzero
   fee as `FEE_INCOME` with `keys.fee(paymentId)` and credits a nonzero agent
   commission. Roll back the entire transaction if any posting fails.
4. On definitive failure, mark the payment `FAILED`, call
   `wallet.release(client, payment)` and mark it `REFUNDED` in the same transaction.

The integration tests inject these services into Payment Processing.
`src/server.js` currently enables the payment routes only with stubs.

## Errors

Common errors include the following.

- `Invalid wallet ID`
- `Invalid idempotency key`
- `Invalid ledger entry type`
- `Invalid amount` (non-numeric / more than 2 decimals / negative)
- `Amount must be greater than zero`
- `Invalid description`
- `Invalid payment ID` / `Invalid refund request ID` / `Invalid top-up ID`
- `Idempotency key already used`
- `Wallet not found`
- `Wallet is not active`
- `Insufficient wallet balance`
- `Payment does not match hold`
- `Active agent wallet required`
- `Only completed payments can be captured`

## Resolving a wallet

```js
const walletRow = await wallet.getWalletByCustomerId(customerId); // throws "Wallet not found"
```

## Read methods (balance + history)

Use `walletModule.service.getWalletSummary(customerId)` for a consistent snapshot
of cached and ledger balances. Use `getTransactionHistory(customerId, { limit, offset })`
on the same service for customer history. For wallet IDs, use the ledger service.

```js
const { ledgerService } = walletModule;

// Latest balances computed from the ledger (source of truth), strings with 2 decimals
const { available_balance, held_balance } =
  await ledgerService.getBalances(walletId, { client }); // client optional

// Newest-first ledger history, paginated (limit 1..100, default 50; offset >= 0)
const entries = await ledgerService.listEntries(walletId, {
  limit: 50,
  offset: 0,
  client, // optional
});
// each entry: DB row + { amount: "25.00", status: "SENT_TO_BILLER" }
```

## HTTP endpoints

Auth endpoints (owned by `auth.routes.js`, mounted at `/api/auth`):

- `POST /api/auth/register` — body `{ fullName, email, phone, password }` (password
  at least 8 characters, phone unique login). Creates a `BASIC`/`ACTIVE` customer and
  a wallet, returns `201` with `{ customer, wallet, token }`. Duplicate email/phone
  returns `409`, validation errors `400`.
- `POST /api/auth/login` — body `{ phone, password }`, returns `200` with
  `{ customer, token }`. Wrong credentials return `401`, blocked account `403`.

Tokens are signed Bearer tokens (`Authorization: Bearer <token>`, HS256, 24h expiry,
secret from `AUTH_SECRET` env var). Password hashes use scrypt.

Wallet endpoints (owned by `wallet.routes.js`) require `Authorization: Bearer <token>`:

- `GET /api/wallets/:customerId` — returns the wallet with `available_balance` and
  `held_balance` **computed from `SUM(ledger_entry)`** (2-decimal strings). The cached
  wallet columns are checked against the ledger using exact cents; if they differ the
  request fails with `500 { message: "Wallet balance mismatch" }` instead of returning
  a wrong number.
- `GET /api/wallets/:customerId/transactions?limit=50&offset=0` — newest-first
  history: `ledger_entry_id`, `entry_type`, `amount` (absolute, 2 decimals),
  `status`, `available_delta`, `held_delta`, `description`, `payment_id`,
  `refund_request_id`, `top_up_id`, `created_at`. Status follows the linked refund request,
  top-up or payment, so earlier holds reflect later payment outcomes. Missing
  linked records return `UNKNOWN`. Posted commissions and standalone entries
  return `COMPLETED`. Invalid pagination returns `400`
  (`Invalid limit` / `Invalid offset`); unknown wallet returns `404`.
- `POST /api/wallets` — body `{ customerId }`, creates the wallet for the logged-in
  customer if missing.

Ownership: missing/invalid token returns `401`, and a token whose customer differs
from the requested `customerId` returns `403 { message: "Access denied" }`.

## Top-ups (US-4)

Customer endpoints require a Bearer token:

- `POST /api/topups/card` — body `{ amount, cardNumber, simulateDecline?, idempotencyKey }`.
  Use a simulated card number as a string of 16 digits with optional spaces.
  Missing or malformed numbers return `400`. The optional `simulateDecline` must be
  a boolean. Setting it to `true` forces a decline even without a number. Numbers
  ending in `0000` also decline. Success returns `201` with the `top_up` row (`COMPLETED`, `method: "CARD"`,
  `ledger_entry_id`) and credits the wallet with a `CREDIT` ledger entry. Declined,
  zero or negative amounts return `400` with a clear message and do not change the
  balance.
- `POST /api/topups/agent-cash` — called by an agent token, body
  `{ customerId, amount, idempotencyKey }`. Credits the customer wallet with no fee
  and links `agent_id` on the `top_up` row. Non-agent callers receive `403`.

Both endpoints require a nonblank string `idempotencyKey` of at most 144 characters.
Generate a unique key for each new top-up and reuse it on retries. Missing or invalid
keys return `400`. Reusing a key with a different customer, amount, method or agent
returns `409`.

`ledger_entry.top_up_id` links the credit entry to the top-up; `topup:<idempotencyKey>`
is the ledger idempotency key and the `top_up.idempotency_key` is unique, so repeating
the same request returns the original top-up without crediting twice.

## Fees and commission (US-16 / US-17)

`src/modules/fees/fee.service.js` implements the Strategy pattern with `FLAT`,
`PERCENT` (with `min_fee` / `max_fee`), `TIERED` and `PROMOTIONAL` strategies. All
maths uses BigInt cents (`round half up`, never floating point).

- `feeService.quote({ billerId, amount, at?, client? })` returns
  `{ biller_id, amount, fee, base_fee, total, fee_config_id, fee_type, promotion_applied, commission }`.
- Payment Processing calls `feeService.calculate(client, { billerId, billAmount, agentId })`.
  It returns `{ fee, feeConfigId, commission, commissionRateId }`. Without an agent,
  commission is `"0.00"` and the rate ID is `null`.
- `feeService.calculateForPayment({ billerId, amount, at?, client? })` returns
  `{ fee, fee_config_id, fee_type, promotion_applied, commission }`.
- Active config resolution uses `is_active`, `effective_from`/`effective_to` at `at`
  (default now), biller-specific config first then global; active promotions linked
  through `base_fee_config_id` override the base fee (`FREE` → `0.00`).
- Commission is 40% of the service fee by default, or the active `commission_rate`
  row for the biller. Credit it only when an agent's payment completes.
- HTTP: `GET /api/fees/quote?billerId=&amount=` (Bearer token) returns the quote.

Seeded rules: electricity/water `2.50` flat; mobile `1.5%` min `1.00`; internet `2.00`
up to 200 inclusive and `4.00` above 200.

## Fraud checks (US-18 / US-19)

Chain of Responsibility in `src/modules/fraud/fraud.service.js`:
`BlockedAccountHandler` → `DailyLimitHandler` → `VelocityHandler`.

```js
const result = await fraudService.checkPayment({
  customerId,
  amount,
  billerId, // optional for per-biller limit overrides
  at,       // optional Date, defaults to now
  client,   // optional open pg client
});
// { allowed: true } or { allowed: false, reason, code, blocked_until? }
```

- Blocked account: `account_status = 'BLOCKED'` is rejected; an active
  `blocked_until` is rejected until it expires, then cleared.
- Daily limit: single min `5.00`, max `10,000.00`; daily limit `5,000.00` Basic /
  `30,000.00` Verified (from `limit_config`, biller override first). Daily totals count
  `FUNDS_HELD`, `SENT_TO_BILLER`, `UNKNOWN` and `COMPLETED` payments and reset at
  midnight `Africa/Cairo`.
- Velocity: 5 payments in 60 seconds is allowed; the 6th sets
  `customer.blocked_until = at + 10 minutes` and is rejected. After 10 minutes the
  account is allowed again if no other rule applies.
- HTTP: `POST /api/fraud/check` (Bearer token) with `{ amount, billerId? }` returns
  `{ allowed, reason?, code? }`.

## Catalog (US-7 / Hard Case #8)

Public read endpoints:

- `GET /api/catalog/billers` — active billers with active services and ordered
  `input_fields`.
- `GET /api/catalog/billers/:billerId` — one active biller; disabled or unknown → `404`.
- `GET /api/catalog/services/:serviceId` — active service with biller info, required
  fields, `validation_rule`, `min_amount`, `max_amount`; disabled biller/service → `404`.

`catalogService.assertBillerAvailable(billerId)` throws `Error("biller unavailable")`
for disabled or missing billers so payments can be rejected with that reason. To list a biller, configure
`biller`, `biller_service` and `service_input_field` through the admin API or SQL.

For payments, configure an active fee rule and register the adapter in Biller
Integration. `BillerFactory` accepts an `adapters` map keyed by the uppercase biller
name. The Hard Case #8 test in `tests/catalog.integration.test.js` injects a
simulated payment adapter and exercises AquaCo through the same factory. Both
use the existing payment, wallet, fraud and fee services.

## Admin / support endpoints

Admin authentication: `POST /api/admin/auth/login` with `{ email, password }` returns
`{ admin, token }` (HS256 token with `role: "ADMIN" | "SUPPORT"`). Customers cannot
call admin endpoints (`403 { message: "Admin access required" }`).

- Customer accounts (ADMIN or SUPPORT):
  - `POST /api/admin/customers/:customerId/verify` body `{ reason }` — sets
    `verification_level = VERIFIED`, writes `CUSTOMER_VERIFIED` to `audit_log`.
  - `POST /api/admin/customers/:customerId/block` body `{ reason }` — sets
    `account_status = BLOCKED`, writes `ACCOUNT_BLOCKED`.
  - `POST /api/admin/customers/:customerId/unblock` body `{ reason }` — clears
    `blocked_until` and sets `ACTIVE`, writes `ACCOUNT_UNBLOCKED`.
- Biller catalog management (ADMIN only):
  - `POST /api/admin/billers` — creates biller with services and input fields
    (min/max amounts supported), writes `BILLER_CREATED`.
  - `PATCH /api/admin/billers/:billerId` — edit name/category/status (`INACTIVE`
    disables), writes `BILLER_UPDATED`.
  - `POST /api/admin/billers/:billerId/services` — add a service with fields, writes
    `SERVICE_CREATED`.
  - `PATCH /api/admin/services/:serviceId` — edit service name/description/status/
    min/max, writes `SERVICE_UPDATED`.
  - `POST /api/admin/services/:serviceId/fields` — add an input field, writes
    `SERVICE_FIELD_CREATED`.

## Ledger schema additions

- `ledger_entry.top_up_id` (nullable BIGINT) is passed through
  `ledgerService.createEntry`/wallet interface and compared for idempotency.
- `ledger_entry_delta_sign_check` enforces valid delta signs per `entry_type` in the
  database.
- `fee_config.min_fee` / `fee_config.max_fee` bound percentage fee results.
- `audit_log` is append-only via trigger (UPDATE/DELETE refused).
