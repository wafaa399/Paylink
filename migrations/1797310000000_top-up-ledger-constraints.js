export const up = (pgm) => {
  pgm.createTable("top_up", {
    top_up_id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },
    customer_id: {
      type: "BIGINT",
      notNull: true,
      references: "customer(customer_id)",
    },
    wallet_id: {
      type: "BIGINT",
      notNull: true,
      references: "wallet(wallet_id)",
    },
    agent_id: {
      type: "BIGINT",
      references: "customer(customer_id)",
    },
    amount: {
      type: "NUMERIC(14,2)",
      notNull: true,
    },
    method: {
      type: "VARCHAR(20)",
      notNull: true,
    },
    status: {
      type: "VARCHAR(20)",
      notNull: true,
    },
    idempotency_key: {
      type: "VARCHAR(150)",
      notNull: true,
      unique: true,
    },
    ledger_entry_id: {
      type: "BIGINT",
      references: "ledger_entry(ledger_entry_id)",
    },
    failure_reason: {
      type: "TEXT",
    },
    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()"),
    },
  });

  pgm.addConstraint("top_up", "top_up_amount_check", {
    check: "amount > 0",
  });

  pgm.addConstraint("top_up", "top_up_method_check", {
    check: "method IN ('CARD', 'AGENT_CASH')",
  });

  pgm.addConstraint("top_up", "top_up_status_check", {
    check: "status IN ('COMPLETED', 'DECLINED')",
  });

  pgm.addConstraint("top_up", "top_up_agent_cash_check", {
    check:
      "(method = 'AGENT_CASH' AND agent_id IS NOT NULL) OR (method = 'CARD' AND agent_id IS NULL)",
  });

  pgm.createIndex("top_up", "customer_id");
  pgm.createIndex("top_up", "wallet_id");
  pgm.createIndex("top_up", "agent_id");

  pgm.addColumn("ledger_entry", {
    top_up_id: {
      type: "BIGINT",
    },
  });

  pgm.addConstraint("ledger_entry", "ledger_entry_delta_sign_check", {
    check: `
      (
        entry_type = 'HOLD'
        AND available_delta < 0
        AND held_delta > 0
        AND available_delta + held_delta = 0
      )
      OR (
        entry_type = 'RELEASE'
        AND available_delta > 0
        AND held_delta < 0
        AND available_delta + held_delta = 0
      )
      OR (
        entry_type = 'DEBIT'
        AND available_delta = 0
        AND held_delta < 0
      )
      OR (
        entry_type IN ('CREDIT', 'REFUND', 'COMMISSION')
        AND available_delta > 0
        AND held_delta = 0
      )
    `,
  });
};

export const down = (pgm) => {
  pgm.dropConstraint("ledger_entry", "ledger_entry_delta_sign_check");
  pgm.dropColumn("ledger_entry", "top_up_id");
  pgm.dropTable("top_up");
};
