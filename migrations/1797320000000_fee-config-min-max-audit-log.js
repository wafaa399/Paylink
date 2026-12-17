export const up = (pgm) => {
  pgm.addColumns("fee_config", {
    min_fee: {
      type: "NUMERIC(12,4)",
    },
    max_fee: {
      type: "NUMERIC(12,4)",
    },
  });

  pgm.addConstraint("fee_config", "fee_config_min_fee_check", {
    check: "min_fee IS NULL OR min_fee >= 0",
  });

  pgm.addConstraint("fee_config", "fee_config_max_fee_check", {
    check: "max_fee IS NULL OR max_fee >= 0",
  });

  pgm.addConstraint("fee_config", "fee_config_fee_bounds_check", {
    check: "min_fee IS NULL OR max_fee IS NULL OR max_fee >= min_fee",
  });

  pgm.createTable("audit_log", {
    audit_id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },
    actor_type: {
      type: "VARCHAR(20)",
    },
    customer_id: {
      type: "BIGINT",
    },
    admin_id: {
      type: "BIGINT",
    },
    system_process: {
      type: "VARCHAR(100)",
    },
    action: {
      type: "VARCHAR(100)",
      notNull: true,
    },
    reason: {
      type: "TEXT",
    },
    entity_type: {
      type: "VARCHAR(50)",
    },
    entity_id: {
      type: "BIGINT",
    },
    old_value: {
      type: "TEXT",
    },
    new_value: {
      type: "TEXT",
    },
    performed_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()"),
    },
  });

  pgm.createIndex("audit_log", "customer_id");
  pgm.createIndex("audit_log", "entity_type");

  pgm.sql(`
    CREATE FUNCTION audit_log_immutable()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'audit_log entries are immutable';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER audit_log_immutable_trigger
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
  `);
};

export const down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS audit_log_immutable_trigger ON audit_log;
    DROP FUNCTION IF EXISTS audit_log_immutable();
  `);
  pgm.dropTable("audit_log");
  pgm.dropConstraint("fee_config", "fee_config_fee_bounds_check");
  pgm.dropConstraint("fee_config", "fee_config_max_fee_check");
  pgm.dropConstraint("fee_config", "fee_config_min_fee_check");
  pgm.dropColumns("fee_config", ["min_fee", "max_fee"]);
};
