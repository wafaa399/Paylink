function setLedgerChecks(pgm, includeFee) {
  const feeType = includeFee ? ", 'FEE_INCOME'" : "";
  const feeRule = includeFee
    ? "OR (entry_type = 'FEE_INCOME' AND payment_id IS NOT NULL AND available_delta = 0 AND held_delta < 0)"
    : "";

  pgm.sql(`
    ALTER TABLE ledger_entry
      DROP CONSTRAINT ledger_entry_type_check,
      DROP CONSTRAINT ledger_entry_delta_sign_check,
      ADD CONSTRAINT ledger_entry_type_check CHECK (
        entry_type IN ('HOLD', 'RELEASE', 'DEBIT', 'REFUND', 'CREDIT', 'COMMISSION'${feeType})
      ),
      ADD CONSTRAINT ledger_entry_delta_sign_check CHECK (
        (entry_type = 'HOLD' AND available_delta < 0 AND held_delta = -available_delta)
        OR (entry_type = 'RELEASE' AND available_delta > 0 AND held_delta = -available_delta)
        OR (entry_type = 'DEBIT' AND available_delta = 0 AND held_delta < 0)
        OR (entry_type IN ('CREDIT', 'REFUND', 'COMMISSION') AND available_delta > 0 AND held_delta = 0)
        ${feeRule}
      )
  `);
}

export const up = (pgm) => setLedgerChecks(pgm, true);
export const down = (pgm) => setLedgerChecks(pgm, false);
