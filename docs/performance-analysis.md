
### Result on the development sandbox (2026-12-18)
Setup: **1 CPU core** shared by the application, PostgreSQL, the mock biller and the load generator;
RabbitMQ publishing enabled; 10-second runs at 100 payments per second over 400 wallets.

| Metric | Result |
|---|---|
| Payments sent | 1000 at 100 per second |
| Completed (HTTP 201, COMPLETED) | 1000 (100%) |
| Failed or errors | 0 |
| Negative wallet balances | 0 |
| Payment rows created | 1000 (one per request, no double charge) |
| Throughput | about 44 completed per second |
| Latency p50 / p95 | about 17 s / 20 s (requests queue because the system is saturated) |

**The 100 payments per second target is not met on this machine.** Raising the connection pool from
10 to 30 (`DB_POOL_MAX`) did not change the result (43.6 to 46.0 per second). During the run the
database connections were waiting for the application (`idle in transaction`, `ClientRead`), so the
limit is the single Node.js process on one shared core, not PostgreSQL.

I did not run the full 60 seconds, because at this throughput the queue only grows.

### Result on the team laptop
Run the same script on the laptop that will be used for the demo and fill this in:

| Metric | Result |
|---|---|
| Machine (CPU cores, RAM) | |
| Throughput (completed per second) | |
| Latency p50 / p95 | |
| Negative balances / duplicate payments | |

### If the laptop is also below 100 per second
- Run two or more application containers behind the same database. State changes use row locks, so
  this is safe (see Availability).
- Reduce work per payment. Each payment writes three ledger entries (hold, debit, fee), an audit row
  for each, and several `payment_event` rows. Batching or removing a redundant read is the next step.
- Notifications already leave the request path when RabbitMQ is configured (the API only publishes).

## Availability
- The biller call holds no transaction, so a slow biller does not lock the database.
- A timeout gives UNKNOWN with funds held; re-queries run after 1, 5 and 15 minutes.
- Each biller has its own adapter, so one outage does not stop payments to the others.
- If RabbitMQ is down, the API sends the notification directly, so a payment never fails because of it
  (`src/modules/payments/payment.events.js`, tested).
- Not covered: there is no circuit breaker, and the retry job checks due payments one at a time, so many
  slow billers would delay it.
- Two application instances are safe for state changes (row locks), though both may re-query.

## Modifiability
A new biller needs one adapter, one line in the factory, its settings and a database row. Payment
Processing does not change (hard case 8, and the ElectroCo v2 change in `docs/change-request-electroco-v2.md`).
The biller name in the database must match the factory key.