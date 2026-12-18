/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.createTable("notification", {
    notification_id: {
      type: "BIGSERIAL",
      primaryKey: true
    },
    customer_id: {
      type: "BIGINT",
      notNull: true,
      references: "customer(customer_id)",
      onDelete: "RESTRICT"
    },
    payment_id: {
      type: "BIGINT",
      notNull: true,
      references: "payment(payment_id)",
      onDelete: "RESTRICT"
    },
    channel: {
      type: "VARCHAR(20)",
      notNull: true
    },
    event_type: {
      type: "VARCHAR(50)",
      notNull: true
    },
    message: {
      type: "TEXT",
      notNull: true
    },
    status: {
      type: "VARCHAR(20)",
      notNull: true,
      default: "PENDING"
    },
    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()")
    }
  });

  pgm.addConstraint("notification", "notification_channel_check", {
    check: "channel IN ('SMS', 'EMAIL', 'PUSH')"
  });

  pgm.addConstraint("notification", "notification_status_check", {
    check: "status IN ('PENDING', 'SENT', 'UNDELIVERED')"
  });

  pgm.createIndex("notification", "customer_id");
  pgm.createIndex("notification", "payment_id");
  pgm.createIndex("notification", ["status", "created_at"]);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropTable("notification");
};
