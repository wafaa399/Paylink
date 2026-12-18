# PayLink deployment comparison

**Use local Docker Compose for the Phase 2 demonstration.** It runs the API, background worker, PostgreSQL 16, RabbitMQ and three mock billers on existing hardware. The [Compose configuration](../docker-compose.yml) requires the migration job to finish successfully before the API and worker start.

## Cost, scaling and risk

Costs assume the same demo workload. Cloud rates vary by region and capacity.

| Option | Cost | Scaling | Main risk and mitigation |
| --- | --- | --- | --- |
| Local Docker Compose | No cloud bill. The team supplies the computer, power and maintenance. | All services compete for CPU, memory and disk. A larger machine raises the limit. | Sleep or host failure stops the demo. Keep a separate backup and rehearse restoration before the presentation. |
| Single cloud VM running Compose | Pay for VM hours, persistent disk, snapshots and outbound traffic. The team handles patching. | Resize the VM first. Multiple API instances require changes to fixed container names and port bindings, plus a load balancer. | One host still runs both the API and ledger. Restrict database and broker access to private networking and keep backups off the VM. |
| Managed containers | Pay for API and worker resources, managed PostgreSQL and RabbitMQ, storage and traffic. Stateful services add a recurring cost even at low traffic. | Scale API and worker replicas separately. Cap combined connection pools to protect PostgreSQL. | More replicas can exhaust connections or repeat background work. Coordinate retries, retain idempotency checks and verify database support for `btree_gist`. |

## When to move to the cloud

Choose a VM if the team needs a shared demo independent of a laptop. Choose managed services for independent scaling and managed recovery. The [sandbox benchmark](performance-analysis.md) submitted 100 payments per second for 10 seconds and completed about 44 per second overall. Repeat the test for the full 60 seconds required by NFR-2 and measure database lock waits before adding replicas. Requests that update the same wallet still serialize on its row lock.

## Release and recovery

Back up PostgreSQL before migration. After deployment, check `GET /health` for API and database connectivity, then run a mock payment and verify its ledger entries and worker processing. If the release fails, restore the previous API and worker images only if the schema remains compatible. Pause writes during database recovery and reconcile payments before resuming.
