/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.createTable("admin_user", {
    admin_id: {
      type: "BIGSERIAL",
      primaryKey: true
    },
    full_name: {
      type: "VARCHAR(150)",
      notNull: true
    },
    email: {
      type: "VARCHAR(255)",
      notNull: true,
      unique: true
    },
    role: {
      type: "VARCHAR(30)",
      notNull: true
    },
    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()")
    }
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropTable("admin_user");
};