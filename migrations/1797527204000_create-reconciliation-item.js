/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.createTable("reconciliation_item", {
    item_id: {
      type: "BIGSERIAL",
      primaryKey: true
    },
    report_id: {
      type: "BIGINT",
      notNull: true,
      references: "reconciliation_report(report_id)",
      onDelete: "CASCADE"
    },
    payment_id: {
      type: "BIGINT",
      references: "payment(payment_id)",
      onDelete: "RESTRICT"
    },
    biller_txn_ref: {
      type: "VARCHAR(100)"
    },
    settlement_amount: {
      type: "NUMERIC(14,2)"
    },
    system_amount: {
      type: "NUMERIC(14,2)"
    },
    result: {
      type: "VARCHAR(30)",
      notNull: true
    }
  });

  pgm.addConstraint("reconciliation_item", "reconciliation_item_settlement_amount_check", {
    check: "settlement_amount IS NULL OR settlement_amount >= 0"
  });

  pgm.addConstraint("reconciliation_item", "reconciliation_item_system_amount_check", {
    check: "system_amount IS NULL OR system_amount >= 0"
  });

  pgm.addConstraint("reconciliation_item", "reconciliation_item_result_check", {
    check: [
      "result IN (",
      "'MATCHED',",
      "'AMOUNT_MISMATCH',",
      "'MISSING_IN_SETTLEMENT',",
      "'MISSING_IN_SYSTEM',",
      "'DUPLICATE_IN_SETTLEMENT',",
      "'UNMATCHED'",
      ")"
    ].join(" ")
  });

  pgm.createIndex("reconciliation_item", "report_id");
  pgm.createIndex("reconciliation_item", "payment_id");
  pgm.createIndex("reconciliation_item", "result");
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropTable("reconciliation_item");
};
