# ADR 0007: Architecture style

Status: accepted. Date: 2026-12-18.

## Context
PayLink holds customers' money, so correctness matters more than independent deployment. The team has three
people and three weeks. The brief asks for a layered or hexagonal modular monolith first, then an event-driven
evolution for Notifications and Reconciliation.

## Options
| Option | Good | Bad |
|---|---|---|
| A. Microservices from the start (one per module) | Independent deployment and scaling; strong boundaries | Money changes cross service boundaries (no single transaction); much more Docker, CI and testing work; a network failure inside a payment |
| B. One layered application without module boundaries | Fastest to write | Changes spread; adding a biller touches many files; hard to split later |
| C. Modular monolith, layered inside each module, with a separate worker for asynchronous work | Money stays in one database transaction; clear module boundaries; one image runs as `app` or `worker`; easy to extract a module later | One deployable for the money path; discipline needed to keep boundaries |

## Decision
C.
- `src/modules/<name>/` holds one module: routes, controller, service, repository (a layered flow: HTTP, domain, data).
- A module's `index.js` is its public interface. Payment Processing sees the other modules only through ports
  (`fees.calculate`, `fraud.check`, `wallet.hold/capture/release`, `notifier.notify`).
- Billers are behind adapters, so a biller change stays in `src/modules/billers/`.
- The same image runs as the HTTP `app` and as the `worker` (RabbitMQ consumer). Notifications and Reconciliation
  events go through the broker (ADR 0006).

## Consequences
- Wallet and payment changes commit together, so there are no double charges from partial failure.
- Hard case 8 and the ElectroCo v2 change touch only the Biller Integration module and configuration.
- Boundaries are kept by convention and review, not by the compiler. `src/compose-payments.js` is the one file
  that wires modules together.
- If one module needs its own scaling, it can move behind the same port without changing its callers.
