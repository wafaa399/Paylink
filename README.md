# PayLink

PayLink is a bill-payment and wallet backend for Egypt. Customers pay utility bills (electricity, water, mobile top-up, internet) from a digital wallet, through an app or at agents' shops. The system keeps balances exact, handles biller failures and timeouts safely, and makes it easy to add new billers.

This repository is our year-work project: from requirements to a locally deployed CI/CD pipeline, using AI at every step.

## Team

- wafaa399
- mfsawaf
- maromarwanadel1-cpu

## Technology

- JavaScript (Node.js / Express; the unused NestJS scaffold lives in `backend/`)
- PostgreSQL (`pg`, `node-pg-migrate`)
- RabbitMQ (`amqplib`) for the Phase 2 event bus
- Docker and Docker Compose
- GitHub Actions (CI/CD)
- Mermaid / PlantUML (diagrams)

## Project status

### Phase 1 (requirements, design, DevOps foundation)

| Item | Location |
|---|---|
| Requirements | [`docs/requirements.md`](docs/requirements.md) |
| Domain class diagram | [`docs/design/domain-class-diagram.puml`](docs/design/domain-class-diagram.puml) |
| Payment state diagram | [`docs/design/payment-state.puml`](docs/design/payment-state.puml) |
| Other diagrams (use-case, sequence, ER) | `docs/design/` |
| Prompt log | [`docs/prompt-log.md`](docs/prompt-log.md) |

### Phase 2 — Person C (Admin / Support)

| Area | Status | Location |
|---|---|---|
| Admin User table | `admin_user` migration is integrated; Person A's admin login, password hashing and authorization middleware are also present in the merged tree | `migrations/1797174091176_create-admin-user.js`, `migrations/1797340000000_admin-auth-biller-limits.js`, `src/modules/admin/`, `src/modules/auth/` |
| Migrations: notifications, settlement and reconciliation tables | Implemented (verified in CI with PostgreSQL 16) | `migrations/1797527200000_*.js` … `1797527204000_*.js` |
| Mock billers (ElectroCo, AquaCo, TopUpNet) with deterministic scenarios | Implemented and unit-tested | `src/mock-billers/`, `tests/mock-*.test.js` |
| Notifications (Observer pattern, SMS/EMAIL/PUSH, 3 attempts, `UNDELIVERED`) | Implemented and unit-tested | `src/modules/notifications/`, `tests/notifications.test.js` |
| Reconciliation (CSV/JSON settlement files, report-only, six item results) | Implemented and unit-tested | `src/modules/reconciliation/`, `tests/reconciliation.test.js` |
| RabbitMQ event bus (topic exchange, retries, DLQ, idempotency, worker) | Implemented and unit-tested with a fake channel; API publishes payment events when `RABBITMQ_URL` is set and worker consumes them | `src/modules/events/`, `src/worker.js`, `src/compose-payments.js`, `tests/events.test.js` |
| Dockerfile / Docker Compose (db, RabbitMQ, migrate, app, worker, mock billers) | Updated; not run locally (no Docker on the dev machine), image build and compose config checked in CI | `Dockerfile`, `docker-compose.yml` |
| CI (migrations + table verification, build, lint, tests with coverage threshold, Docker build) | Updated; CI creates and migrates `paylink_test` so database tests run | `.github/workflows/ci.yml` |
| Architecture Decision Records | Written (Person C: ADRs 0003–0006; team ADRs 0001–0002 also present) | `docs/adr/0001-*.md` … `0006-*.md` |

### Hard Cases #5 and #7 (practical interpretation)

The original specifications for Hard Cases #5 and #7 were not present in the available assignment/project files. The implementation and tests for these cases therefore follow a practical interpretation of the existing requirements (US-23 and US-26), not an official definition:

- **Hard Case #5 — permanent SMS delivery failure:** A payment completes successfully and triggers an SMS notification. The SMS provider fails every delivery attempt. The notification is attempted exactly 3 times in total and ends as `UNDELIVERED`. The notification failure does not change the `COMPLETED` payment or its ledger entries.
- **Hard Case #7 — settlement amount discrepancy:** A settlement file contains the same `payment_reference` as a completed PayLink payment but with a different amount. Reconciliation flags the record as `AMOUNT_MISMATCH` and stores the discrepancy in the reconciliation report. Reconciliation remains report-only and does not modify the payment or ledger.

Tests: `tests/notifications.test.js` (`Hard Case #5`) and `tests/reconciliation.test.js` (`Hard Case #7`).

### Implementation notes and limitations

- **Audit Log (US-25)**: coordinated with Person A's shared append-only `audit_log` migration (`migrations/1797320000000_fee-config-min-max-audit-log.js`); admin and ledger services write audit rows and no duplicate Person C migration was added.
- **Live RabbitMQ and Docker runtime**: not executed locally. Unit tests cover the event bus logic with a fake channel; Docker Compose runtime health is not yet asserted by CI.
- **Notifications**: providers are simulated in-process (real SMS/email/push gateways are out of scope).
- **Reconciliation**: report-only; it never changes payment or ledger state. The HTTP endpoint remains synchronous and does not publish `settlement.received`; the worker's handler exists for event-driven input (ADR 0006).

## Architecture

The running application is the Express 5 / CommonJS modular monolith in `src/`:

- `src/app.js` — `createApp(pool)` composes routes.
- `src/server.js` — HTTP server entry point (`npm start`); builds the payment service through `src/compose-payments.js` and attaches a RabbitMQ event bus when `RABBITMQ_URL` is set.
- `src/compose-payments.js` — composition root for Payment Processing with the real Wallet, Fees, Fraud and Notification modules; uses the event notifier when an event bus is supplied.
- `src/worker.js` — event consumer entry point (`npm run worker`).
- `src/db.js` — PostgreSQL pool.
- `src/modules/admin/`, `src/modules/auth/` — Person A admin authentication and authorization.
- `src/modules/wallet/` — wallet module (existing).
- `src/modules/notifications/` — notification subject/observer, providers, repository, service.
- `src/modules/reconciliation/` — amount helpers, settlement parser, reconciliation engine, repository, service, controller, routes.
- `src/modules/events/` — event envelope/types, RabbitMQ bus, processed-event store, handlers.
- `src/mock-billers/` — standalone mock biller services and fixtures.

`backend/` is a NestJS scaffold and is excluded from lint/CI/Docker.

### HTTP endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Application and database health |
| GET | `/api/wallets/:customerId` | Read a customer wallet |
| POST | `/api/wallets` | Create a wallet |
| POST | `/api/reconciliation/settlements` | Reconcile a settlement file and persist the report |
| GET | `/api/reconciliation/reports/:reportId` | Read a reconciliation report with its items |

#### Reconciliation request example

```json
POST /api/reconciliation/settlements
{
  "billerId": 1,
  "fileName": "electroco-2026-12-16.csv",
  "settlementDate": "2026-12-16",
  "content": "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00"
}
```

`format` (`csv` or `json`) can be passed explicitly; otherwise it is derived from the file extension. JSON files may contain an array of records or `{ "records": [...] }`. See [ADR 0005](docs/adr/0005-reconciliation-report-only.md) for matching rules and result values (`MATCHED`, `AMOUNT_MISMATCH`, `MISSING_IN_SETTLEMENT`, `MISSING_IN_SYSTEM`, `DUPLICATE_IN_SETTLEMENT`, `UNMATCHED`).

### Notifications

Person B's Payment Processing expects a `notifier.notify(event, payment)` port where `event` is `COMPLETED` or `FAILED`. The module exposes that port, notifies SMS and PUSH by default, records every attempt in `notification_attempt`, retries up to 3 total attempts, and finishes as `SENT` or `UNDELIVERED`. See [ADR 0004](docs/adr/0004-notification-delivery.md) and the [Observer pattern note](docs/patterns/person-c-ai-prompt-log.md).

### Event bus

`src/modules/events/` exposes the RabbitMQ event bus: it publishes JSON envelopes `{ id, type, occurredAt, data }` to the topic exchange `paylink.events` for event types `payment.completed`, `payment.failed` and `settlement.received`. When `RABBITMQ_URL` is set, `src/server.js` passes a RabbitMQ bus to `src/compose-payments.js`, so post-commit payment results are published as `payment.completed` / `payment.failed`; if publishing fails, `createEventNotifier` falls back to the direct notifier (ADR 0002). The worker consumes all three event types, invokes notification/reconciliation handlers, retries failed handlers through `paylink.events.retry` (TTL back to the main queue) and dead-letters to `paylink.events.dlq`. Duplicate event ids are skipped with an in-memory bounded store. The reconciliation HTTP endpoint remains synchronous and does not publish `settlement.received`; the worker's `settlement.received` handler exists for event-driven input (see ADR 0006).

## Mock billers

Each mock biller is an independent Express app matching the contracts expected by the Biller Integration adapters:

| Service | Run | Default port | Health |
|---|---|---|---|
| ElectroCo (REST JSON v1/v2, HMAC for v2) | `node src/mock-billers/electroco.js` | 4001 | `GET /health` |
| AquaCo (SOAP-style XML over HTTP) | `node src/mock-billers/aquaco.js` | 4002 | `GET /health` |
| TopUpNet (REST JSON + callback) | `node src/mock-billers/topupnet.js` | 4003 | `GET /health` |

Demo accounts: ElectroCo `E-1001`, `E-1002`, `E-1003`; AquaCo `W-2001`, `W-2002`, `W-2003`; TopUpNet accepts Egyptian mobile numbers such as `01012345678`.

Deterministic scenarios are selected with a prefix on the account reference (or phone number):

| Prefix | Behaviour |
|---|---|
| `SUCCESS-` or no prefix | Normal success |
| `FAIL-` | Biller rejection (`FAILED` / SOAP error / refused payment) |
| `NOTFOUND-` | Unknown account |
| `TIMEOUT-` | Delays the response by `MOCK_TIMEOUT_DELAY_MS` but still records the operation so status queries can resolve it |
| `NORESP-` | Never responds |
| `PENDING-` | TopUpNet accepts the top-up and waits for a manual callback |
| `CALLBACK-` / `CBFAIL-` / `CALLBACKFAIL-` | TopUpNet sends a success / failure callback |

TopUpNet callback headers include `X-Callback-Secret` when `TOPUPNET_CALLBACK_SECRET` is set. A manual callback can be triggered with `POST /__mock/callbacks/:paymentReference` and body `{ "status": "SUCCESS" }` or `"FAILED"`.

## Database migrations

Existing migrations create the Person A/B tables, `admin_user`, and the Person C tables added in Phase 2:

- `migrations/1797527200000_create-notification.js`
- `migrations/1797527201000_create-notification-attempt.js`
- `migrations/1797527202000_create-settlement-file.js`
- `migrations/1797527203000_create-reconciliation-report.js`
- `migrations/1797527204000_create-reconciliation-item.js`

Migrations are applied with:

```bash
npm run migrate -- up
```

CI creates `paylink_test` (using `DB_TEST_NAME: paylink_test`), runs migrations against both `paylink` and `paylink_test`, and verifies the created tables, including `admin_user` and the Person C tables listed above.

## How to run with Docker Compose

Prerequisites: Docker and Docker Compose.

```bash
git clone https://github.com/wafaa399/Paylink.git
cd Paylink
cp .env.example .env
docker compose up --build
```

Services in `docker-compose.yml`:

- `db` — PostgreSQL 16 with a healthcheck.
- `rabbitmq` — RabbitMQ 4 management image (`5672` AMQP, `15672` management UI) with a healthcheck.
- `migrate` — one-shot `npm run migrate -- up`; `app` and `worker` wait for it to complete successfully.
- `app` — HTTP API on `http://localhost:3000`.
- `worker` — RabbitMQ event consumer (`npm run worker`).
- `mock-electroco` (`4001`), `mock-aquaco` (`4002`), `mock-topupnet` (`4003`) — mock billers with `/health` checks.

Application health: `http://localhost:3000/health`

```json
{
  "status": "OK",
  "application": "PayLink",
  "database": "Connected"
}
```

Stop the stack:

```bash
docker compose down
```

> Note: Docker and Compose were not executed on the development machine. CI validates `docker compose config` and builds the image; runtime container behaviour still needs a manual `docker compose up --build` run on a machine with Docker.

## Local development

```bash
npm ci
npm start            # HTTP server
npm run worker       # RabbitMQ event worker (requires RABBITMQ_URL)
npm test             # unit tests; DB integration tests run only when DB_TEST_NAME=paylink_test and DB_* are set
npm run test:coverage # coverage report; fails below 70% line coverage
npm run lint
npm run build
```

Database integration tests connect only to `paylink_test` when `DB_TEST_NAME=paylink_test` plus `DB_HOST`, `DB_PORT`, `DB_USER` and `DB_PASSWORD` are set; otherwise they are skipped. CI creates and migrates that test database. The test suite does not require a live RabbitMQ broker.

Environment variables are documented in `.env.example` (database, RabbitMQ, notification retry delay, mock biller URLs/secrets).

## CI / CD

`.github/workflows/ci.yml` contains two jobs:

1. **Build, Lint, Test and Migrations** — starts PostgreSQL 16, installs dependencies, creates `paylink_test`, runs migrations on `paylink` and `paylink_test`, verifies the Phase 2 tables, runs build, lint and the test suite with coverage.
2. **Docker Image and Compose Validation** — validates `docker-compose.yml` and builds the Docker image.

## Integration status with Person A / Person B

The branch contains the merged Phase 2 work from all three work streams. Cross-stream items are recorded below:

| Owner | Integration item |
|---|---|
| Person A | `admin_user` base table is in `migrations/1797174091176_create-admin-user.js`. Person A's `1797340000000_admin-auth-biller-limits.js` adds `password_hash`, and `src/modules/admin/` + `src/modules/auth/` provide admin login and `createRequireAdmin(["ADMIN", "SUPPORT"])`. The `/api/reconciliation` routes do not attach that middleware yet. |
| Person A | Shared append-only `audit_log` migration (`1797320000000_fee-config-min-max-audit-log.js`) is present in the merged tree; admin and ledger services write audit rows. Person C added no competing migration. |
| Person B | `createApp(pool, { paymentService, callbackSecret })` mounts the payment and reconciliation routes. `src/server.js` builds Payment Processing through `src/compose-payments.js` and passes the notification port; with `RABBITMQ_URL` set it uses the event notifier so post-commit `payment.completed` / `payment.failed` events are published via `src/modules/events/`. |
| Person B | Reconciliation `POST /api/reconciliation/settlements` stays synchronous and returns 201 with the saved report. Publishing `settlement.received` instead is a later integration decision because it changes the response contract (ADR 0006); the worker handler is already registered. |
| Team | **Hard Cases #5 and #7**: original specifications were not present in the available project files. Practical interpretations based on US-23 and US-26 are implemented and tested; see [Hard Cases #5 and #7](#hard-cases-5-and-7-practical-interpretation). |

## Architecture Decision Records

- ADR 0003: [Mock Billers, Local Stack and CI Validation](docs/adr/0003-mock-billers-and-local-stack.md)
- ADR 0004: [Notification Delivery, Observer Pattern and Retries](docs/adr/0004-notification-delivery.md)
- ADR 0005: [Settlement Reconciliation Is Report-Only](docs/adr/0005-reconciliation-report-only.md)
- ADR 0006: [RabbitMQ Event Bus for Phase 2 Integration](docs/adr/0006-rabbitmq-event-bus.md)

Team ADRs 0001 (data ownership) and 0002 (module communication) are present in `docs/adr/` alongside Person C's ADRs 0003–0006.

## Working rules

- No direct pushes to `main`: work on a branch and open a pull request.
- A teammate reviews every pull request before it is merged.
- If AI wrote more than half of a change, the tool is named in the commit message.
