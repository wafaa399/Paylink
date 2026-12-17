# Performance, availability and modifiability

## Measurement
Command: `node scripts/perf-payments.js`, run on 2026-12-16.

| Metric | Result |
|---|---|
| Payments sent | 6000 over 60 s |
| Failed | 0 |
| Sustained rate | 100.0 per second (target: 100) |
| Latency p50 / p95 | 4.6 ms / 7.4 ms |

Setup: 1 CPU core, PostgreSQL 16 on the same machine, 200 wallets.

Limits of this measurement: the service is called directly (no HTTP layer), the biller is an
in-process fake with no delay, fees and fraud are fixed values, and the wallet writes no ledger entries.
It shows the payment orchestration and database can keep up, not that the finished system will.
Repeat it over HTTP against the mock billers with the real modules before the final report.

## Availability
- The biller call holds no transaction, so a slow biller does not lock the database.
- A timeout gives UNKNOWN with funds held; re-queries run after 1, 5 and 15 minutes.
- Each biller has its own adapter, so one outage does not stop the others.
- Not covered: there is no circuit breaker, and the retry job checks due payments one at a time,
  so many slow billers would delay it.
- Running two application instances is safe for state changes (row locks), though both may re-query.

## Modifiability
A new biller needs one adapter, one line in the factory, its settings and a database row.
Payment Processing does not change. The biller name in the database must match the factory key.