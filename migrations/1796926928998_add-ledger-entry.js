export const up = (pgm) => {
  pgm.createTable("ledger_entry", {
    ledger_entry_id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },

    wallet_id: {
      type: "BIGINT",
      notNull: true,
      references: "wallet(wallet_id)",
      onDelete: "RESTRICT",
    },

    idempotency_key: {
      type: "VARCHAR(150)",
      notNull: true,
      unique: true,
    },

    entry_type: {
      type: "VARCHAR(30)",
      notNull: true,
    },

    available_delta: {
      type: "NUMERIC(14,2)",
      notNull: true,
      default: 0,
    },

    held_delta: {
      type: "NUMERIC(14,2)",
      notNull: true,
      default: 0,
    },

    description: {
      type: "TEXT",
    },

    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()"),
    },
  });

  pgm.addConstraint("ledger_entry", "ledger_entry_type_check", {
    check:
      "entry_type IN ('HOLD', 'RELEASE', 'DEBIT', 'REFUND', 'CREDIT', 'COMMISSION')",
  });

  pgm.addConstraint("ledger_entry", "ledger_entry_non_zero_check", {
    check: "available_delta <> 0 OR held_delta <> 0",
  });

  pgm.createIndex("ledger_entry", "wallet_id");
  pgm.createIndex("ledger_entry", "created_at");
};

export const down = (pgm) => {
  pgm.dropTable("ledger_entry");
};
