# Chain of Responsibility — payment fraud checks (FR-18 and FR-19)

## Problem

A request can violate several rules at once. A blocked customer attempting an oversized payment should receive the account decision immediately. Running every rule could also extend the block through a later velocity check. Each [handler](../../src/modules/fraud/handlers/) decides whether to stop or pass the request on.

| Order | Handler | Decision |
| --- | --- | --- |
| 1 | BlockedAccountHandler | Reject a blocked account or an unexpired temporary block. |
| 2 | DailyLimitHandler | Check the single-payment range and the customer’s remaining allowance for the Cairo calendar day. |
| 3 | VelocityHandler | With five previous payments in the last 60 seconds, reject the sixth and set a ten-minute block. |

## Earlier code

Commit `67b6961` already included the chain. Before `90654a3`, the velocity handler supplied the time window without identifying the payment being evaluated.

```js
const recentCount = await this.repository.countPaymentsSince(
  {
    customerId,
    since,
    until: at,
  },
  context.client,
);
```

If the fifth payment is already visible in the transaction, the query can count it alongside the four earlier payments. A threshold of five then blocks the fifth attempt.

## AI review and critique

The original refactoring prompt and response could not be verified. The following is a review of the committed change.

Raising the threshold to six would only work when the current row is already included. A standalone check with five prior payments would allow another attempt. Explicitly excluding the current ID keeps the same rule for both callers. Handler order also matters because the velocity handler can write a block. Moving it ahead of the limit check would change which requests can trigger that side effect.

## Final code and verification

The [fraud service](../../src/modules/fraud/fraud.service.js) builds the chain once.

```js
const blockedAccountHandler = new BlockedAccountHandler(fraudRepository);
blockedAccountHandler
  .setNext(new DailyLimitHandler(fraudRepository))
  .setNext(new VelocityHandler(fraudRepository));
```

The [velocity handler](../../src/modules/fraud/handlers/velocity.handler.js) now passes `currentPaymentId: context.currentPaymentId` in the query options. The [repository](../../src/modules/fraud/fraud.repository.js) applies the exclusion in PostgreSQL.

```sql
WHERE customer_id = $1
  AND created_at > $2
  AND created_at <= $3
  AND payment_id IS DISTINCT FROM $4::BIGINT
```

A null fourth parameter keeps every non-null payment ID. A supplied ID excludes only that payment. On success the handler delegates or returns approval at the end of the chain.

```js
return this.next ? this.next.handle(context) : { allowed: true };
```

[Unit tests](../../tests/fraud.test.js) check the ten-minute block and Cairo time boundaries. The [payment integration test](../../tests/ledger.balance.integration.test.js) submits five successful payments, checks the sixth rejection and verifies that the next request encounters the temporary block.
