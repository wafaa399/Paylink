# Money Core sections for the final report

## 1. Architecture and data ownership

Money Core manages customer accounts, wallets, top-ups, ledger entries, the biller catalogue, fees, commissions and fraud checks. PayLink runs these modules alongside Payment Processing in a modular monolith. They share PostgreSQL and pass the same transaction client through the [wallet interface](../person-a/wallet-interface.md) when a payment and its money movements must commit together.

The [data ownership decision](../adr/0001-data-ownership.md) gives the ledger module responsibility for recording movements. A hold moves the bill plus fee from available to held funds. Settlement consumes the hold, while a release restores the available funds. A refund creates a new credit so the original charge remains traceable. The [ledger repository](../../src/modules/ledger/ledger.repository.js) locks the wallet row and records the movement and its audit entry within the transaction. The wallet read path checks cached balances against ledger totals in one snapshot.

## 2. Pattern catalogue

| Pattern | Decision and consequence |
| --- | --- |
| [Strategy](../patterns/strategy.md) | Inquiry and payment share the fee calculation. The fee service selects fixed, percentage or tiered pricing. A promotion applies a discount to the base fee. For example, a free promotion removes the fee only for the configured biller during its active window. |
| [Chain of Responsibility](../patterns/chain-of-responsibility.md) | A blocked account stops the chain before the Cairo daily limit and velocity checks. The velocity handler excludes the current payment so five earlier payments in 60 seconds trigger rejection on the sixth attempt and a ten-minute block. |

## 3. Test evidence

| Scenario | Observed result |
| --- | --- |
| [Hard Case #4](../../tests/ledger.integration.test.js) | Two concurrent 70 EGP holds with distinct keys competed for 100 EGP. One succeeded and one failed with insufficient balance. Both the ledger and cache showed 30 EGP available and 70 EGP held. Distinct keys rule out duplicate suppression as the reason only one succeeded. |
| [Hard Case #8](../../tests/catalog.integration.test.js) | The test added a biller, service and input fields, then injected a payment adapter. The catalogue returned the ordered fields. Both the new biller and AquaCo processed payments once each using test doubles. A new protocol still requires an adapter. |
| [Fee limits and promotions](../../tests/fees.integration.test.js) | A total of 999,999,999,999.99 EGP passed. One cent more returned HTTP 400. A separate test checked the promotion boundaries and isolation from another biller. |
| [Refund audit](../../tests/ledger.balance.integration.test.js) | Retrying an approved refund preserved the audit record without duplicating the movement. |

The fee limit test came first in `ac19f12`. The implementation in `d516ad9` checked the total after adding the fee. The refactor in `d7b8ec8` shared the capacity check and reused the validated total.

## 4. Coverage and pipeline

At `56cb5b7`, the local Node.js 24.22.3 run of `npm run test:coverage` passed 269 tests with no failures or skips. Across all measured files, including tests, line coverage was 91.50%, branch coverage 80.64% and function coverage 91.83%. These figures cover the whole project.

The [CI workflow](../../.github/workflows/ci.yml) installs dependencies, runs migrations, verifies tables and runs the build, lint and tests with a 70% line coverage threshold. It also checks the Compose configuration and builds the Docker image. The local results above cover the test run only.

## 5. Lessons from AI assistance

The [prompt log](../prompt-log.md) contains three Money Core examples. Two illustrate rejected approaches and one illustrates an accepted test. A plain wallet read can let both requests see the same funds. Picking the first matching fee tier can make pricing depend on row order. The useful test idea was to check both concurrent outcomes and reconcile both balances with the ledger. The examples illustrate review criteria and cannot establish an acceptance rate for actual AI exchanges.
