/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.createTable("notification_attempt", {
    attempt_id: {
      type: "BIGSERIAL",
      primaryKey: true
    },
    notification_id: {
      type: "BIGINT",
      notNull: true,
      references: "notification(notification_id)",
      onDelete: "CASCADE"
    },
    attempt_number: {
      type: "INTEGER",
      notNull: true
    },
    result: {
      type: "VARCHAR(20)",
      notNull: true
    },
    error_message: {
      type: "TEXT"
    },
    attempted_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()")
    }
  });

  pgm.addConstraint("notification_attempt", "notification_attempt_number_check", {
    check: "attempt_number BETWEEN 1 AND 3"
  });

  pgm.addConstraint("notification_attempt", "notification_attempt_result_check", {
    check: "result IN ('SUCCESS', 'FAILED')"
  });

  pgm.addConstraint("notification_attempt", "notification_attempt_unique_number", {
    unique: ["notification_id", "attempt_number"]
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropTable("notification_attempt");
};
