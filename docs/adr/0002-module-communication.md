# ADR 0002: How modules communicate

Status: proposed (needs team review). Date: 2026-12-16.

## Context
Payment Processing needs fees, fraud checks, wallet operations, billers and notifications.
Money changes must be atomic. A biller may take 10 seconds. A notification failure must not fail a payment.

## Options
| Option | Good | Bad |
|---|---|---|
| A. Direct imports of other modules' code and tables | Least code | Tight coupling, hard to test, changes spread |
| B. In-process interfaces passed into the service | One transaction for money, easy fakes in tests | Modules deploy together |
| C. Message broker for every call | Independent deployment and scaling | No single transaction, needs outbox and compensation |

## Decision
B for fees, fraud, wallet and billers. The service receives them as constructor arguments.
Wallet calls receive the open database client, so the payment state and the money change commit together.
The biller call runs outside any transaction, so a slow biller holds no database connection or row lock.
Notifications are called after commit through `notifier.notify`, and errors are caught.
Phase 2 still requires Notifications and Reconciliation to move behind a broker: the notifier
implementation can then publish an event without changing Payment Processing.

## Consequences
- A crash between commit and notify loses that notification. A transactional outbox would fix this.
- A crash while calling the biller leaves SENT_TO_BILLER; the retry job turns it into UNKNOWN.