# Design patterns: where they are in the code

Each pattern solves a real problem in PayLink. The long notes (problem, code before, AI prompt and answer,
our critique, final code) are in the files named in the last column.

| Pattern | Problem it solves | Folder and files | Note (owner) |
|---|---|---|---|
| Adapter | Billers use JSON, XML and callbacks; Payment Processing needs one interface | `src/modules/billers/adapters/`, `src/modules/billers/biller.interface.js` | `person-b-ai-prompt-log.md` (B) |
| Factory | Payment Processing must not know which class serves which biller; a new biller must not change it | `src/modules/billers/biller.factory.js` | `person-b-ai-prompt-log.md` (B) |
| State | Only the transitions in brief section 2.5 are allowed | `src/modules/payments/paymentStateMachine.js` | `person-b-ai-prompt-log.md` (B) |
| Strategy | Fee rules differ per biller (fixed, percentage, tiered, promotion) | `src/modules/fees/strategies/`, `src/modules/fees/fee.service.js` | [Person A](strategy.md) |
| Chain of Responsibility | Fraud checks run in order and the first failing rule stops the payment | `src/modules/fraud/handlers/`, `src/modules/fraud/fraud.service.js` | [Person A](chain-of-responsibility.md) |
| Observer | A payment result must reach SMS, email and push without Payment Processing knowing the channels | `src/modules/notifications/notification.subject.js`, `notification.observer.js` | `person-c-ai-prompt-log.md` (Person C) |

Six patterns are listed; the brief asks for at least five.

## Check before you submit
Every note needs all six parts, written by the person who owns it:
1. the problem, 2. the code before, 3. the AI prompt and the AI answer, 4. **your critique** (what was wrong,
unnecessary or risky), 5. the final code, 6. the folder (this table).

The critique must come from your own review of the AI answer; do not copy it from someone else.

## Not counted as a pattern
`src/modules/payments/payment.events.js` is a small decorator around the notifier port (event first, direct
send as fallback). It is documented in ADR 0002, not in this table.
