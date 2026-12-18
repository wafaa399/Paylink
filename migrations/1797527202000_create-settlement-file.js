/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.createTable("settlement_file", {
    settlement_file_id: {
      type: "BIGSERIAL",
      primaryKey: true
    },
    biller_id: {
      type: "BIGINT",
      notNull: true,
      references: "biller(biller_id)",
      onDelete: "RESTRICT"
    },
    settlement_date: {
      type: "DATE",
      notNull: true
    },
    file_name: {
      type: "VARCHAR(255)",
      notNull: true
    },
    record_count: {
      type: "INTEGER",
      notNull: true,
      default: 0
    },
    total_amount: {
      type: "NUMERIC(14,2)",
      notNull: true,
      default: 0
    },
    received_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()")
    }
  });

  pgm.addConstraint("settlement_file", "settlement_file_record_count_check", {
    check: "record_count >= 0"
  });

  pgm.addConstraint("settlement_file", "settlement_file_total_amount_check", {
    check: "total_amount >= 0"
  });

  pgm.createIndex("settlement_file", "biller_id");
  pgm.createIndex("settlement_file", "settlement_date");
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropTable("settlement_file");
};
