# Deployment Comparison — PayLink

- Date: 2026-12-17
- Scope: options for running the PayLink Node.js API + PostgreSQL backend

## Requirements driving the choice

- Node.js 24 + Express 5 API in this repository.
- PostgreSQL with `btree_gist`, exclusion constraints, triggers and `node-pg-migrate` migrations.
- Money correctness depends on transactions, row locks and advisory locks, so the API and database must be close (low latency, stable connections).
- Environment secrets (`DATABASE_URL`, `AUTH_SECRET`) must not be committed.
- CI already runs lint, build, migrations and the full test suite against a PostgreSQL service on GitHub Actions.
- Phase 1 is a small team project: cost and operational simplicity matter, but the deployment must still run migrations safely and persist data.

## Options considered

| Criterion | Docker Compose on a single VM | Managed PaaS (API + managed Postgres) | Kubernetes (managed cluster) |
|---|---|---|---|
| Setup effort | Low: one compose file with `api` and `postgres` services, plus a volume. | Low: push repo, add managed Postgres add-on, set env vars. | High: cluster, manifests/Helm, ingress, secret management, probes. |
| Operational control | High: full control of Postgres version, extensions, logs and backups. | Medium: Postgres version/extensions depend on provider; backups managed. | High, but requires dedicated ops work. |
| Cost | Lowest: one small VM. | Low to medium: API instance plus managed DB. | Highest: cluster nodes plus managed DB. |
| Migrations | Run `npm run migrate -- up` in a release step or one-off container before starting the API. | Run migrations as a pre-deploy/release command or a one-off job. | Run as an init job/Helm hook. |
| Scaling | Vertical only unless Postgres is moved out; no zero-downtime deploys by default. | Easy horizontal API scaling; DB scales with plan. | Best horizontal scaling and rolling updates. |
| Database features | Full PostgreSQL control, `btree_gist` installable in the compose image. | Usually fine for `btree_gist`; verify provider supports required extensions. | Full control if self-managed Postgres or supported managed plan. |
| Availability / backups | Depends on VM snapshots and manual `pg_dump` schedule. | Automated backups, point-in-time recovery on paid plans. | High availability possible, more configuration. |
| Secret handling | `.env` on the server or Docker secrets; `.env` stays gitignored. | Provider environment variables / secret store. | Kubernetes Secrets plus external secret manager. |
| Local parity | Highest: local machine runs the same compose stack. | Medium: API runs locally against remote DB or provider CLI. | Low: local dev differs from cluster. |
| CI/CD fit | GitHub Actions builds image, pushes to registry, SSH deploy or pull on VM. | GitHub Actions deploy step or provider Git integration. | GitHub Actions updates manifests/image tags. |

## Recommendation

Use **Docker Compose on a single VM** for Phase 1, with a managed PostgreSQL instance if budget allows, and keep the API stateless so it can move to a managed PaaS later without code changes.

Reasoning:

1. The repository already assumes Docker and PostgreSQL with custom constraints and triggers; a single VM with Docker Compose keeps full control over PostgreSQL extensions and migration ordering.
2. Money operations rely on database locks and transactions; keeping API and database in the same region/network keeps latency low and avoids connection issues.
3. The team is small and the grading focus is money correctness, not infrastructure. Compose gives a reproducible environment for demos and tests at the lowest operational cost.
4. The deployment steps are simple and match the existing scripts:
   - build image, start PostgreSQL with a persistent volume;
   - run `npm run migrate -- up` once per release;
   - start the API with `DATABASE_URL` and a strong `AUTH_SECRET` from environment variables (never commit `.env`);
   - back up the database daily with `pg_dump` and test restore;
   - run the CI test suite against PostgreSQL before deploying.

When traffic grows or the team needs zero-downtime releases, move the API to a managed PaaS or Kubernetes while keeping the same PostgreSQL schema and migration scripts. The API has no local file state, so the move is mostly configuration and deployment pipeline work.
