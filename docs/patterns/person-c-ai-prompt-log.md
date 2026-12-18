# Observer Pattern — Person C AI Assistance Note

This note is based only on repository history and the recorded OpenCode session
`ses_d7b226365ffeJd5SNdBztyuU78` (tool/provider `opencode`, model `deepseek-v4.1-flash-free`,
variant `default`) in the local OpenCode database. Missing records are stated explicitly rather
than reconstructed.

## 1. Problem

Payment results must reach the customer over SMS, email and push channels without making Payment
Processing know how each channel is implemented. The initial Person C assignment required a
Notification Service with attempt tracking, retry handling, the Observer Pattern and TDD, with new
providers addable without changing business logic (`session seq=5`, Task 4: Notifications).
Requirements US-22 asks for SMS and push on completed/failed payments, and US-23 asks for up to 3
retry attempts and an undelivered status when they fail (`docs/requirements.md:267-285`).

Recorded user decisions (`session seq=373`):

- Use 3 total attempts only; after the third failure the notification becomes `UNDELIVERED`.
- Attempt `result` values are `SUCCESS` and `FAILED`.
- Apply the same design to SMS, EMAIL and PUSH.
- RabbitMQ was approved in principle, but only after Notifications and Reconciliation were
  implemented and tested independently.

## 2. Code before

**No code-before record found.** The notification module did not exist at the start of the
recorded work: `src/modules/notifications/` is first added in commit `534b3f2`
(`Complete Person C Phase 2 implementation`), and no notification files are present at the
preceding baseline `cf740c4`. No earlier implementation or pre-Observer version is recorded in the
repository history or the OpenCode session, so no code-before snippet is invented here.

## 3. AI prompt and AI answer

**Recorded prompt** (`session seq=5`, Arabic original; excerpt):

> ## المهمة الرابعة: Notifications
> ...
> - إنشاء Notification Service.
> - إنشاء Notification Attempts Tracking.
> - دعم أكثر من نوع Notification حسب متطلبات المشروع.
> ...
> - تنفيذ Retry Mechanism.
> المطلوب الالتزام بـ 3 محاولات Retry عند فشل الإرسال، طبقًا للـ Requirements الموجودة.
> استخدم Observer Pattern.
> خلي نظام الإشعارات منفصل عن الـ Business Logic، بحيث تقدر تضيف Notification Provider جديد
> من غير ما تضطر تعدّل أجزاء كبيرة من النظام.
> استخدم TDD قدر الإمكان...
> - اختبر Success.
> - اختبر Failure.
> - اختبر Retry.
> - اختبر الحالات الحدية.

The concrete retry rules were fixed by the user in `session seq=373`:

> اعتمد 3 محاولات إجمالية فقط، وبعد فشل المحاولة الثالثة تتحول الحالة إلى UNDELIVERED.
> قيم result تكون SUCCESS وFAILED.
> طبّق نفس التصميم على SMS وEMAIL وPUSH مع مراعاة الـ Requirements الموجودة.

**Recorded AI answer** (`session seq=1092`): OpenCode reported implementing Observer +
SMS/EMAIL/PUSH providers + 3 attempts + `UNDELIVERED` + the
`notify(event, payment)` port, with 13 notification tests. It also listed
`migrations/1797527200000_create-notification.js`,
`migrations/1797527201000_create-notification-attempt.js`,
`src/modules/notifications/`, `tests/notifications.test.js` and ADR 0004 as part of the
Phase 2 implementation.

## 4. Critique

**Owner's own critique: No record found.** The available OpenCode history and repository contain no
written personal critique of the Observer implementation by Person C. The repository checklist says
the critique must come from the owner's own review and must not be copied from someone else
(`docs/patterns/README.md`). No critique is invented here.

**Recorded review output (OpenCode review at `session seq=1764`, not the owner's personal
critique):**

- **H1**: duplicate-notification risk because there is no idempotency key / unique protection.
- **H2**: recording the notification and its attempts is not atomic.
- **M1**: ambiguous wording between 3 total attempts and 3 retries.
- **M2**: the database constraint ties `maxAttempts` to 3 while the service allows a configurable
  value.
- Related Event Bus review findings (C1/C2/H3) were also recorded separately.

After that review, the user changed priority and stopped the architecture/hardening plan
(`session seq=1902`), and the final readiness report confirmed that the hardening items remained
unimplemented (`session seq=2228`). Commit `534b3f2` contains the implementation with these review
findings unresolved. Passing tests alone was not recorded as acceptance of every AI suggestion.

## 5. Final code

The implementation is in `src/modules/notifications/` (commit `534b3f2`):

- `notification.subject.js` — `NotificationSubject`: stores observers, validates `update()`,
  dispatches by channel.
- `notification.observer.js` — `createChannelObserver({ channel, provider })`: adapts a provider
  with `send(notification)` to the subject's `update(notification)` method.
- `providers/simulated.provider.js` — simulated SMS/EMAIL/PUSH provider.
- `notification.repository.js` — `notification` and `notification_attempt` persistence.
- `notification.service.js` — creates notification rows, attempts delivery up to
  `MAX_ATTEMPTS = 3`, records `SUCCESS`/`FAILED`, ends as `SENT` or `UNDELIVERED`, and exposes
  `notify(event, payment)`. Default channels for `COMPLETED` and `FAILED` are SMS and PUSH;
  EMAIL is also supported by the service/module.
- `index.js` — registers SMS, EMAIL and PUSH observers on the subject when the module is built.
- `tests/notifications.test.js` — success, failure, retry, undelivered, EMAIL, new-provider and
  validation tests, including Hard Case #5.

Core observer contract (actual code):

```js
// notification.subject.js
async dispatch(notification) {
  const observers = this.observersFor(notification.channel);
  if (observers.length === 0) {
    throw new Error(`No notification provider registered for channel ${notification.channel}`);
  }
  for (const observer of observers) {
    await observer.update(notification);
  }
}

// notification.observer.js
async update(notification) {
  await provider.send(notification);
}
```

### Observer versus message broker

The Observer Pattern is the in-process delivery mechanism inside a notification service call:
`NotificationSubject` dispatches to its registered channel observers. The RabbitMQ event bus in
`src/modules/events/` is a separate process boundary: the API publishes events, and
`src/worker.js` consumes them and calls the notification/reconciliation services. The broker does
not replace the internal Observer mechanism.

## 6. Folder (pattern table)

Pattern row: **Observer** in `docs/patterns/README.md` (owner: Person C). Code:
`src/modules/notifications/notification.subject.js` and
`src/modules/notifications/notification.observer.js`.
