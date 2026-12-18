# Deployment Comparison — PayLink

- Date: 2026-12-17
- Scope: options for running the PayLink Node.js API + PostgreSQL backend

## Requirements driving the choice

- Node.js 24 + Express 5 API in this repository.
- PostgreSQL with `btree_gist`, exclusion constraints, triggers and `node-pg-migrate` migrations.
- Money correctness depends on transactions, row locks and advisory locks, so the API and database must be close (low latency, stable connections).
- Environment secrets (`DATABASE_URL`, `AUTH_SECRET`) must not be committed.
- GitHub Actions runs migrations, build, lint and tests against PostgreSQL 16.
  The workflow sets `DB_NAME=paylink` but omits `DB_TEST_NAME`. Suites guarded by
  `tests/helpers/test-db.js` skip their database tests in that configuration.
- NFR-2 requires 100 payments per second for 60 seconds. The [existing benchmark](performance-analysis.md)
  used a simulated wallet and skipped HTTP. Repeat it through the deployed API
  with real ledger writes and mock billers before claiming this throughput.
- Phase 1 is a small team project: cost and operational simplicity matter, but the deployment must still run migrations safely and persist data.

## Options considered

| Criterion | Docker Compose on a single VM | Managed PaaS (API + managed Postgres) | Kubernetes (managed cluster) |
|---|---|---|---|
| Setup effort | The repository defines `app`, `db` and a persistent `postgres_data` volume. | Provision an application and a database in the same region. | Configure workloads, ingress, network policy and a database. |
| Operating cost | One VM plus off-host storage. The team maintains the host and database. | Separate application and database charges. The provider handles database maintenance. | Cluster, worker and database charges plus administration time. |
| Migrations | Run once from a release checkout on the VM. | Use a release job with the migration files and tooling. | Run one migration Job per release before rolling out API pods. |
| Scaling | Start with one API instance. The fixed container name and host port limit replication. | Add instances within the database connection budget. | Scale pods independently and cap total database connections. |
| Database features | Control PostgreSQL 16 and extension privileges. | Verify `btree_gist` availability and installation rights. | Verify the same permissions on the selected database service. |
| Availability and backups | VM failure interrupts both services. Schedule off-host backups and restore drills. | Select a plan with suitable failover and recovery options. | Multiple pods tolerate worker failures. Database failover still needs separate planning. |
| Secrets | Inject runtime secrets on the host. | Use provider-managed secrets. | Restrict access to Secrets and enable encryption at rest. |
| CI/CD | Build and deploy the image after checks pass. | Trigger a release from a tested revision. | Roll out a tested image with readiness checks. |

## Recommendation

Use **Docker Compose on one VM for the Phase 1 demonstration**. It reuses the
checked-in stack and gives the team control over PostgreSQL extensions. The team
accepts downtime during a host failure. Choose managed PostgreSQL and a managed
API platform when recovery targets exceed what the team can support on one VM.
Kubernetes adds operational work without a demonstrated need for independent
scaling at this stage.

## Release and recovery

1. Run the build, tests and lint against a disposable PostgreSQL 16 database.
   Set `DB_NAME` and `DB_TEST_NAME` to `paylink_test` and point `DATABASE_URL` at
   that same database for migrations. Check the skipped count. Never run the
   test suite against the deployment database.
2. Start the deployment database with `docker compose up -d db`. Wait for its
   health check and restrict access to published port 5432. Back up existing
   data before migration and store encrypted backups off the VM.
3. From a checkout of the release revision, run `npm ci --include=dev` and
   `npm run migrate -- up` once with the deployment `DATABASE_URL`. The current
   Dockerfile copies only the package files and `src` and omits development
   dependencies, including `node-pg-migrate`. The app image cannot run this step.
4. Supply `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_PASSWORD` to the API
   as read by `src/db.js`. Compose uses `db` as the database host. Pass a strong
   `AUTH_SECRET` through a deployment override or secret store. The checked-in
   Compose configuration omits it, so the token module falls back to a development key.
5. Start the app and check `GET /health` for database connectivity. Payment routes
   currently require `PAYMENT_USE_STUBS=true` in `src/server.js`. This mode moves
   no money. Before a live release, connect the real services and verify capture,
   duplicate requests, timeout recovery and an unaffected biller during an outage.
   Coordinate retry workers before adding replicas to avoid duplicate re-queries.
6. If the release fails, restore the last compatible app image. Stop writes before
   database recovery and reconcile any payments since the backup. Test restoration
   on an isolated database. The Money Core seed rollback requires its original
   tracking records and stops if data has changed or dependent rows are at risk.
