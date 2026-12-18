# ADR 0003: Mock Billers, Local Stack and CI Validation

- Status: Accepted
- Date: 2026-12-17
- Owners: Admin / Support / Phase 2 (Person C)

## Context

Payment Processing and Biller Integration expect three external billers: ElectroCo (REST JSON, v1 and v2), AquaCo (SOAP-style XML over HTTP) and TopUpNet (REST JSON with asynchronous callback). Phase 2 needs deterministic sandbox billers that can exercise success, rejection, timeout, no-response and callback flows without depending on real providers.

The development machines do not have Docker or PostgreSQL installed. Database migrations and container configuration therefore have to be validated in GitHub Actions rather than claimed as locally verified.

## Decision

1. **Mock billers** live in `src/mock-billers/` as three independent Express apps (`electroco.js`, `aquaco.js`, `topupnet.js`) with shared deterministic helpers (`fixtures.js`, `scenarios.js`, `money.js`). Each matches the contracts already expected by Person B's biller adapters; no production contract was changed.
2. **Deterministic scenarios** are selected by a prefix on the account reference (or phone number): `SUCCESS-`, `FAIL-`, `NOTFOUND-`, `TIMEOUT-`, `NORESP-`, `PENDING-`, `CALLBACK-`, `CBFAIL-` / `CALLBACKFAIL-`. Without a prefix the mock behaves as `SUCCESS`. `TIMEOUT` delays the response by `MOCK_TIMEOUT_DELAY_MS` but still records the operation so a later status query can resolve an `UNKNOWN` payment. `NORESP` never answers. TopUpNet also exposes `POST /__mock/callbacks/:paymentReference` for the `PENDING` scenario.
3. **Mock state is in-memory** per process. Requests are idempotent by payment reference and `GET /health` is exposed by every mock service.
4. **Dockerfile** installs all dependencies with `npm ci` (so `node-pg-migrate` is available in the image) and copies both `src/` and `migrations/`.
5. **Docker Compose** defines `db`, `rabbitmq`, a one-shot `migrate` service (`npm run migrate -- up`), `app`, `worker`, and the three mock biller services. `db`, `rabbitmq`, `app` and the three mock billers have healthchecks; `app` and `worker` wait for PostgreSQL and RabbitMQ health and for successful migration completion.
6. **CI** keeps the PostgreSQL 16 service container, runs all migrations up, verifies that `admin_user` and the Person C tables exist, builds, lints, and runs tests with coverage (`npm run test:coverage`, minimum 70% line coverage). A separate CI job validates `docker compose config -q` and builds the Docker image. Compose runtime is not started in CI and was not run locally.

## Consequences

- Mock billers can be tested with plain `supertest` and `node:test`; no external network is required for tests.
- Scenario prefixes are part of the test/demo contract and must remain documented in the README.
- Mock state is lost when the service restarts, which is acceptable for Phase 2 sandbox use.
- Moving `node-pg-migrate` into the runtime image slightly increases image size; the alternative was duplicating migration logic.
- The Docker image build and compose syntax are verified only in CI; runtime container health is not asserted yet by an automated integration job.
