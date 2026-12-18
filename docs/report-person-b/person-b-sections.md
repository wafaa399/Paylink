# Person B: sections for the final report

Draft text for the report (Payment Processing, Biller Integration, change request, performance).
Edit it in your own words and keep only what you can explain at the discussion.

## 1. Payment Processing
A payment follows the nine steps of brief section 2.2. The service (`src/modules/payments/payment.service.js`)
works in three parts:
1. **One transaction** checks the idempotency key, calculates the fee, inserts the payment, runs the fraud
   chain, holds the money and moves the payment to SENT_TO_BILLER. If any step refuses, the payment becomes
   REJECTED and nothing is held.
2. **The biller call** runs outside any transaction, so a slow biller keeps no database connection.
3. **`applyResult`** is the only place where a biller result changes a payment. It locks the row and checks the
   state machine, so a repeated result (a second TopUpNet callback) is ignored and logged.

Only the transitions of section 2.5 exist (`paymentStateMachine.js`, State pattern). UNKNOWN is never refunded
automatically: a retry job re-queries after 1, 5 and 15 minutes, then the payment waits for reconciliation.

## 2. Idempotency (hard case 1)
`Idempotency-Key` plus a hash of the request. The same key and the same request returns the first result (HTTP 200);
the same key with a different request returns 409. Two requests at the same moment are protected by a unique
constraint, and the loser reads the winner's result (`tests/payment.hardcases.test.js`, case 1).

## 3. Biller Integration
One adapter per biller (`src/modules/billers/adapters/`): ElectroCo (REST JSON, v1 and v2), AquaCo (XML),
TopUpNet (asynchronous with callback). The factory chooses the adapter. A definite refusal fails the payment;
anything doubtful (timeout, network error) leaves it UNKNOWN with the money held.

## 4. Change request: ElectroCo v2
See `docs/change-request-electroco-v2.md`. Only the Biller Integration module and configuration changed.

## 5. Notifications through events
The API publishes `payment.completed` and `payment.failed`; the worker sends the messages (ADR 0002 and 0006).
If the broker is down, the API sends directly, so the payment never fails because of notifications.

## 6. Tests
Hard cases 1, 2, 3 and 6: `tests/payment.hardcases.test.js`. Real modules together, hard case 4 and events:
`tests/payment.integration.test.js`, `tests/payment.events.test.js`.
Coverage: copy the number from the CI run on the `final` tag.

## 7. Performance
See `docs/performance-analysis.md`. State the measured numbers and the machine, and say plainly if the
100 payments per second target was not met and what you would do next.

## 8. AI lessons (your part)
Use numbers from `docs/prompt-log.md`: how many entries you wrote, how many answers were accepted, fixed or
rejected, and two concrete examples where the AI was wrong and what you changed.
