export const up = (pgm) => {
  pgm.createTable("fee_config", {
    fee_config_id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },

    biller_id: {
      type: "BIGINT",
      references: "biller(biller_id)",
      onDelete: "CASCADE",
    },

    fee_type: {
      type: "VARCHAR(30)",
      notNull: true,
    },

    fee_value: {
      type: "NUMERIC(12,4)",
    },

    is_active: {
      type: "BOOLEAN",
      notNull: true,
      default: true,
    },

    effective_from: {
      type: "TIMESTAMPTZ",
      notNull: true,
    },

    effective_to: {
      type: "TIMESTAMPTZ",
    },

    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()"),
    },

    created_by: {
      type: "BIGINT",
    },
  });

  pgm.addConstraint("fee_config", "fee_config_type_check", {
    check: "fee_type IN ('FLAT', 'PERCENT', 'TIERED', 'PROMOTIONAL')",
  });

  pgm.addConstraint("fee_config", "fee_config_value_check", {
    check: `
            (fee_type = 'TIERED' AND fee_value IS NULL)
            OR
            (fee_type <> 'TIERED' AND fee_value IS NOT NULL AND fee_value >= 0)
        `,
  });

  pgm.addConstraint("fee_config", "fee_config_percentage_check", {
    check: "fee_type <> 'PERCENT' OR fee_value <= 100",
  });

  pgm.addConstraint("fee_config", "fee_config_dates_check", {
    check: "effective_to IS NULL OR effective_to > effective_from",
  });

  pgm.createIndex("fee_config", "biller_id");
  pgm.createIndex("fee_config", "is_active");

  pgm.createTable("fee_tier", {
    fee_tier_id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },

    fee_config_id: {
      type: "BIGINT",
      notNull: true,
      references: "fee_config(fee_config_id)",
      onDelete: "CASCADE",
    },

    min_amount: {
      type: "NUMERIC(14,2)",
      notNull: true,
    },

    max_amount: {
      type: "NUMERIC(14,2)",
    },

    fee_value: {
      type: "NUMERIC(12,4)",
      notNull: true,
    },
  });

  pgm.addConstraint("fee_tier", "fee_tier_min_check", {
    check: "min_amount >= 0",
  });

  pgm.addConstraint("fee_tier", "fee_tier_max_check", {
    check: "max_amount IS NULL OR max_amount > min_amount",
  });

  pgm.addConstraint("fee_tier", "fee_tier_value_check", {
    check: "fee_value >= 0",
  });

  pgm.addConstraint("fee_tier", "fee_tier_unique_min", {
    unique: ["fee_config_id", "min_amount"],
  });

  pgm.createIndex("fee_tier", "fee_config_id");
};

export const down = (pgm) => {
  pgm.dropTable("fee_tier");
  pgm.dropTable("fee_config");
};
