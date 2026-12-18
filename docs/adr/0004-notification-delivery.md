# ADR 0004: Notification Delivery, Observer Pattern and Retries

- Status: Accepted
- Date: 2026-12-17
- Owners: Admin / Support / Phase 2 (Person C)

## Context

Requirements US-22 and US-23 ask PayLink to notify customers about completed and failed payments (SMS and push) and to retry failed deliveries before marking them undelivered. Payment Processing (Person B) calls a `notifier.notify(event, payment)` port after the payment transaction commits and catches its errors so a notification failure can never fail a payment.

Real SMS, email and push gateways are out of scope and simulated. The module also needs to be easy to extend with a real provider later.

## Decision

1. **Observer pattern**: `NotificationSubject` keeps registered channel observers; each observer wraps a provider with a `send(notification)` method. Business code calls the notification service, which persists the notification and dispatches it to the subject for the matching channel. Adding a provider only requires subscribing a new observer.
2. **Channels**: `SMS`, `EMAIL`, `PUSH`. `COMPLETED` and `FAILED` payment events notify `SMS` and `PUSH` by default (US-22); `EMAIL` is supported by the same flow and can be enabled through configuration.
3. **Retry policy**: each notification gets at most **3 total attempts** (`attempt_number` 1..3). Each attempt writes a `notification_attempt` row with result `SUCCESS` or `FAILED` (and `error_message` on failure). After a successful attempt the notification status becomes `SENT`; after the third failed attempt it becomes `UNDELIVERED`. Statuses are `PENDING`, `SENT`, `UNDELIVERED`.
4. **Persistence**: tables `notification` and `notification_attempt` are owned by this module. `notification` links to `customer` and `payment` with `RESTRICT` foreign keys; `notification_attempt` links to `notification` with `CASCADE` and is unique on `(notification_id, attempt_number)`.
5. **Payment port**: `notifier.notify(event, payment)` accepts Person B's short event names (`COMPLETED`, `FAILED`) or the full names (`PAYMENT_COMPLETED`, `PAYMENT_FAILED`). The message is rendered from the payment reference, amount and failure reason. Unknown events create no notifications.
6. **Phase 2 providers** are simulated in-process providers (`simulated.provider.js`) that record deliveries and log; delays between retries are controlled by `NOTIFICATION_RETRY_DELAY_MS` (default 0 for tests, configurable in Compose).

## Consequences

- Delivery attempts and final status are fully auditable per notification.
- Retries run synchronously inside `notify` when called directly; when invoked from the RabbitMQ worker the same retry policy applies per event.
- A missing provider observer is treated as a failed attempt, so misconfiguration ends as `UNDELIVERED` with a clear error message instead of silently succeeding.
- Switching to a real gateway means implementing `send(notification)` and subscribing the provider; no service or table change is required.
