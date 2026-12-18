# ADR 0005: Settlement Reconciliation Is Report-Only

- Status: Accepted
- Date: 2026-12-17
- Owners: Admin / Support / Phase 2 (Person C)

## Context

Requirement US-26 asks for a daily reconciliation report that compares a biller's settlement file with PayLink payment records and flags differences. Person B's `payment.service` does not persist the biller transaction reference returned by adapters, so matching must rely on `payment_reference`, which is unique in `payment`. The ERD defines `settlement_file`, `reconciliation_report` and `reconciliation_item`, with at most one report per settlement file.

In Phase 2 reconciliation must not change payment or ledger state; resolving differences is a later manual/support workflow.

## Decision

1. **Formats**: settlement files may be CSV or JSON (format detected from the file name or passed explicitly).
   - CSV header columns: `payment_reference`, `biller_txn_ref`, `amount` (case-insensitive, `_`/`-`/spaces ignored; quoted fields supported).
   - JSON: an array of records or `{ "records": [...] }` with `payment_reference`, `biller_txn_ref` and `amount` keys (same aliases accepted).
   - A row is rejected if the amount is not a non-negative decimal with at most 2 fraction digits or if both references are empty. Amounts are normalized to 2-decimal strings and compared in integer cents.
2. **Matching**: system payments are the `COMPLETED` payments for the settlement biller whose `created_at` falls on the settlement date (UTC date range). The comparison uses `payment.bill_amount` — the amount the biller receives — not `total_amount`, which includes PayLink's fee.
3. **Results** (`reconciliation_item.result`): `MATCHED`, `AMOUNT_MISMATCH`, `MISSING_IN_SETTLEMENT` (system payment absent from file), `MISSING_IN_SYSTEM` (file reference not found in system), `DUPLICATE_IN_SETTLEMENT` (second or later occurrence of a reference), `UNMATCHED` (file row without a payment reference).
4. **Report summary**: `matched_count` counts `MATCHED`; `mismatched_count` counts `AMOUNT_MISMATCH`, `DUPLICATE_IN_SETTLEMENT` and `UNMATCHED`; `missing_count` counts `MISSING_IN_SETTLEMENT` and `MISSING_IN_SYSTEM`; `total_discrepancy` sums absolute amount differences, using the settlement amount for missing/duplicate/unmatched rows and the system amount for `MISSING_IN_SETTLEMENT`.
5. **Persistence**: the service runs in one transaction that inserts `settlement_file`, `reconciliation_report` and all `reconciliation_item` rows. The unique constraint on `reconciliation_report.settlement_file_id` enforces one report per file. The module never issues `UPDATE` or `DELETE` on `payment`, `ledger_entry` or any other module's tables.
6. **Interfaces**: service functions `reconcileSettlementFile(input)` and `getReport(reportId)`, plus HTTP routes `POST /api/reconciliation/settlements` and `GET /api/reconciliation/reports/:reportId`.

## Consequences

- Differences are highlighted without mutating money-related data, satisfying the Phase 2 report-only constraint.
- Matching depends on settlement files containing PayLink's `payment_reference`; files without it can only be flagged `UNMATCHED`.
- Payments created on a different UTC date than the settlement date are not compared in that daily report.
- Manual resolution and any state changes remain out of scope for Phase 2.
