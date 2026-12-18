# ADR 0002: How modules communicate

Status: accepted. Date: 2026-12-16, updated 2026-12-18.

## Context
Payment Processing needs fees, fraud checks, wallet operations, billers and notifications.
Money changes must be atomic. A biller may take 10 seconds. A notification failure must not fail a payment.
Phase 2 also asks for Notifications and Reconciliation to run through a message broker.

## Options
| Option | Good | Bad |
|---|---|---|
| A. Direct imports of other modules' code and tables | Least code | Tight coupling, hard to test, changes spread |
| B. In-process interfaces passed into the service | One transaction for money, easy fakes in tests | Modules deploy together |
| C. Message broker for every call | Independent deployment and scaling | No single transaction, needs outbox and compensation |
| D. B for money-critical calls, events for side effects | Money stays atomic; notifications scale and fail separately | Two styles to explain; events can be lost without an outbox |

## Decision
D.
- Fees, fraud, wallet and billers are in-process interfaces (B). The service receives them as constructor
  arguments, and `src/compose-payments.js` is the only place that builds the real ones.
- Wallet calls receive the open database client, so the payment state and the money change commit together.
- The biller call runs outside any transaction, so a slow biller holds no database connection or row lock.
- Notifications are a side effect. Payment Processing still calls `notifier.notify(event, payment)` after commit
  and catches errors. With `RABBITMQ_URL` set, the notifier is `createEventNotifier`, which publishes
  `payment.completed` or `payment.failed` on the bus. The worker consumes the event and sends the SMS and push
  message (ADR 0006). Without a broker, or if publishing fails, the notification is sent directly.
- Payment Processing did not change for this: only the notifier implementation behind the port changed.

## Consequences
- A crash between commit and publish loses that event. A transactional outbox would fix this (not built).
- A crash while calling the biller leaves SENT_TO_BILLER; the retry job turns it into UNKNOWN.
- The API process publishes events; the worker process must run for notifications to be sent when a broker is used.
- `src/compose-payments.js` imports several modules' internal files. Module `index.js` files are the intended public
  interface; this composition root is the one allowed exception.
