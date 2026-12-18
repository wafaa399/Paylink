/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.createTable("reconciliation_report", {
    report_id: {
      type: "BIGSERIAL",
      primaryKey: true
    },
    settlement_file_id: {
      type: "BIGINT",
      notNull: true,
      unique: true,
      references: "settlement_file(settlement_file_id)",
      onDelete: "RESTRICT"
    },
    report_date: {
      type: "DATE",
      notNull: true
    },
    matched_count: {
      type: "INTEGER",
      notNull: true,
      default: 0
    },
    mismatched_count: {
      type: "INTEGER",
      notNull: true,
      default: 0
    },
    missing_count: {
      type: "INTEGER",
      notNull: true,
      default: 0
    },
    total_discrepancy: {
      type: "NUMERIC(14,2)",
      notNull: true,
      default: 0
    },
    generated_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()")
    }
  });

  pgm.addConstraint("reconciliation_report", "reconciliation_report_matched_count_check", {
    check: "matched_count >= 0"
  });

  pgm.addConstraint("reconciliation_report", "reconciliation_report_mismatched_count_check", {
    check: "mismatched_count >= 0"
  });

  pgm.addConstraint("reconciliation_report", "reconciliation_report_missing_count_check", {
    check: "missing_count >= 0"
  });

  pgm.addConstraint("reconciliation_report", "reconciliation_report_total_discrepancy_check", {
    check: "total_discrepancy >= 0"
  });

  pgm.createIndex("reconciliation_report", "report_date");
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropTable("reconciliation_report");
};
