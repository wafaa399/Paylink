# PayLink

PayLink is a bill-payment and wallet backend for Egypt. Customers pay utility bills (electricity, water, mobile top-up, internet) from a digital wallet, through an app or at agents' shops. The system keeps balances exact, handles biller failures and timeouts safely, and makes it easy to add new billers.

This repository is our year-work project: from requirements to a locally deployed CI/CD pipeline, using AI at every step.

## Team

- wafaa399
- mfsawaf
- maromarwanadel1-cpu

## Technology

- JavaScript (Node.js / Express & NestJS)
- PostgreSQL
- Docker and Docker Compose
- GitHub Actions (CI/CD)
- Mermaid / PlantUML (diagrams)

## Project status: Phase 1 (requirements, design, DevOps foundation)

| Item | Location |
|---|---|
| Requirements | [`docs/requirements.md`](docs/requirements.md) |
| Domain class diagram | [`docs/design/domain-class-diagram.puml`](docs/design/domain-class-diagram.puml) |
| Payment state diagram | [`docs/design/payment-state.puml`](docs/design/payment-state.puml) |
| Other diagrams (use-case, sequence, ER) | `docs/design/` |
| Prompt log | [`docs/prompt-log.md`](docs/prompt-log.md) |

## How to run

> Coming soon: the Docker setup is being finished by the DevOps part of the team.

Once ready, the system will start with:

```
git clone https://github.com/wafaa399/Paylink.git
cd Paylink
docker compose up
```

Then check that the application is running at `http://localhost:8080/actuator/health`.

## Working rules

- No direct pushes to `main`: work on a branch and open a pull request.
- A teammate reviews every pull request before it is merged.
- If AI wrote more than half of a change, the tool is named in the commit message.# Paylink
