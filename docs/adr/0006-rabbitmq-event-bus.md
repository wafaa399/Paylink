# ADR 0006: RabbitMQ Event Bus for Phase 2 Integration

- Status: Accepted
- Date: 2026-12-17
- Owners: Admin / Support / Phase 2 (Person C)

## Context

Person B's ADR 0002 keeps fees, fraud, wallet and billers in-process and calls `notifier.notify` after commit. Phase 2 asks for a broker so Notifications and Reconciliation can be triggered by events without changing Payment Processing internals. A broker also needs safe failure handling: retries for transient handler failures, a dead-letter queue for poison messages, and idempotent consumption because RabbitMQ delivers at least once.

`amqplib` was approved as the only new dependency for this purpose. The event bus had to wait until Notifications and Reconciliation were implemented and tested independently.

## Decision

1. **Library**: `amqplib` (channel API) is used in `src/modules/events/rabbitmq.bus.js`; the connection factory is injectable so tests use a fake channel without a broker.
2. **Topology** (configurable through `RABBITMQ_*` environment variables):
   - topic exchange `paylink.events` (durable),
   - durable main queue `paylink.events.main` bound to the event routing keys (`payment.completed`, `payment.failed`; the worker also binds `settlement.received`),
   - durable retry queue `paylink.events.retry` with `x-message-ttl = RABBITMQ_RETRY_DELAY_MS` that dead-letters back to the main queue through the default exchange,
   - durable dead-letter queue `paylink.events.dlq`.
3. **Events**: JSON envelope `{ id, type, occurredAt, data }`; `id` is a UUID generated when absent. Routing key equals `type`. Known types are `payment.completed`, `payment.failed` and `settlement.received`. Published messages are persistent with `contentType: application/json`, `messageId = id` and header `x-retry-count: 0`.
4. **Consumption**: the consumer parses and validates the envelope, skips duplicate `id`s using an idempotency store, ignores event types without a registered handler, and runs the matching handler.
   - On handler success the message is acknowledged and the id is marked processed.
   - On handler failure, if `x-retry-count < RABBITMQ_MAX_RETRIES` (default 3) the message is republished to the retry queue with an incremented header and `x-last-error`, and the original is acknowledged. Once retries are exhausted it is published to the dead-letter queue with error metadata and acknowledged.
   - Malformed JSON/envelopes are dead-lettered directly and acknowledged.
5. **Idempotency store**: `createProcessedEventStore({ maxEntries })` is an in-memory FIFO-bounded store (default 10000 processed ids). It is an interface that can later be replaced by a persistent store; no new database table is introduced in Phase 2.
6. **Worker**: `npm run worker` (`src/worker.js`) subscribes to the main queue and wires `createEventHandlers` to the notification service (`payment.completed` → `notify("COMPLETED", payment)`, `payment.failed` → `notify("FAILED", payment)`) and the reconciliation service (`settlement.received` → `reconcileSettlementFile(data)`).
7. **Integration**: Person B's payment flow is not modified. `src/server.js` builds the payment service through `src/compose-payments.js` and supplies a RabbitMQ bus when `RABBITMQ_URL` is set, so post-commit payment results are published through `createEventNotifier`; if publishing fails it falls back to the direct notifier (ADR 0002). The worker consumes `payment.completed` / `payment.failed` and calls the notification service. The reconciliation HTTP endpoint remains synchronous and does not publish `settlement.received`; the worker's `settlement.received` handler exists, and switching the endpoint to publishing would change its response contract and is left as a later decision.

## Consequences

- Notifications and reconciliation can be triggered asynchronously without modifying their domain logic.
- The HTTP server still runs without a broker; only the worker requires RabbitMQ, so existing tests and `/health` are unaffected.
- Payment events are published by the API when `RABBITMQ_URL` is set (with direct-notifier fallback on publish failure); settlement events are not published automatically because the HTTP endpoint remains synchronous, and the worker handler is registered for event-driven input.
- The in-memory idempotency store does not survive worker restarts and is per-process; duplicate protection across restarts would need a persistent store.
- There is no transactional outbox: a crash after a payment commit but before publishing still loses that event. Person B's ADR 0002 lists the same limitation.
- Broker connectivity, retry TTL and dead-lettering were unit-tested with a fake channel; a live RabbitMQ round-trip was not run locally (no Docker/RabbitMQ on the dev machine).
