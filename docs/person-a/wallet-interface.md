# Wallet / Money Core interface (for Person B — Payment & Integration)

Implements the wallet side of ADR 0002: **in-process interface**, and every call can
join **your** open `pg` client so the payment state change and the money entry commit
or roll back together.

## How to get it

```js
const createWalletModule = require("./src/modules/wallet");

const walletModule = createWalletModule(pool); // pool = your pg Pool
const wallet = walletModule.money;
```

`wallet` exposes: `hold`, `release`, `debit`, `credit`, `refund`, `commission`,
`getWalletByCustomerId`, `keys`.

## Methods

All six money methods take the same input:

```js
wallet.hold({
  walletId,            // required, positive integer
  amount,              // required, "200.00" (string or number, max 2 decimals, > 0)
  idempotencyKey,      // required, <= 150 chars, use wallet.keys.* below
  paymentId,           // optional, integer (stored on ledger_entry.payment_id)
  refundRequestId,     // optional, integer (stored on ledger_entry.refund_request_id)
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
   description, paymentId, refundRequestId) returns the original entry; same key +
   anything different throws `"Idempotency key already used"`.
5. **Do not pass a client you did not open with `BEGIN`.**

### Example: pay a bill (hold → biller call → debit / release)

```js
const client = await pool.connect();
try {
  await client.query("BEGIN");

  // 1. hold funds inside the payment transaction
  await wallet.hold({
    walletId,
    amount: totalAmount,                 // "200.00"
    idempotencyKey: wallet.keys.hold(paymentId),
    paymentId,
    description: `Hold for payment ${paymentId}`,
    client,
  });

  // 2. move payment to FUNDS_HELD (your own tables, same client)
  //    ... INSERT/UPDATE payment ...

  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}

// 3. biller call happens AFTER commit, outside any transaction
const billerResult = await billerAdapter.pay(...);

// 4a. success -> capture the held money in a new transaction
//     wallet.debit({ walletId, amount, idempotencyKey: wallet.keys.debit(paymentId), paymentId, client })

// 4b. failure -> release the hold in a new transaction
//     wallet.release({ walletId, amount, idempotencyKey: wallet.keys.release(paymentId), paymentId, client })
```

## Errors

Errors are plain `Error` with these messages (keep matching on the message for now):

- `Invalid wallet ID`
- `Invalid idempotency key`
- `Invalid ledger entry type`
- `Invalid amount` (non-numeric / more than 2 decimals / negative)
- `Amount must be greater than zero`
- `Invalid description`
- `Invalid payment ID` / `Invalid refund request ID`
- `Idempotency key already used`
- `Wallet not found`
- `Wallet is not active`
- `Insufficient wallet balance`

## Resolving a wallet

```js
const walletRow = await wallet.getWalletByCustomerId(customerId); // throws "Wallet not found"
```

## Not in this module (owned by the wallet HTTP module)

`GET /api/wallets/:customerId` and `POST /api/wallets/` stay in
`src/modules/wallet/wallet.routes.js`.
