export const up = (pgm) => {
  pgm.createTable("limit_config", {
    limit_config_id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },

    customer_type: {
      type: "VARCHAR(20)",
      notNull: true,
    },

    verification_level: {
      type: "VARCHAR(20)",
      notNull: true,
    },

    min_transaction_amount: {
      type: "NUMERIC(14,2)",
      notNull: true,
      default: 0,
    },

    max_transaction_amount: {
      type: "NUMERIC(14,2)",
    },

    daily_amount_limit: {
      type: "NUMERIC(14,2)",
    },

    daily_transaction_count: {
      type: "INTEGER",
    },

    monthly_amount_limit: {
      type: "NUMERIC(14,2)",
    },

    monthly_transaction_count: {
      type: "INTEGER",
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

    created_by: {
      type: "BIGINT",
    },

    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("NOW()"),
    },
  });

  pgm.addConstraint("limit_config", "limit_config_customer_type_check", {
    check: "customer_type IN ('CUSTOMER', 'AGENT')",
  });

  pgm.addConstraint("limit_config", "limit_config_verification_check", {
    check: "verification_level IN ('BASIC', 'VERIFIED')",
  });

  pgm.addConstraint("limit_config", "limit_config_min_check", {
    check: "min_transaction_amount >= 0",
  });

  pgm.addConstraint("limit_config", "limit_config_max_check", {
    check:
      "max_transaction_amount IS NULL OR max_transaction_amount >= min_transaction_amount",
  });

  pgm.addConstraint("limit_config", "limit_config_daily_amount_check", {
    check: "daily_amount_limit IS NULL OR daily_amount_limit > 0",
  });

  pgm.addConstraint("limit_config", "limit_config_daily_count_check", {
    check: "daily_transaction_count IS NULL OR daily_transaction_count > 0",
  });

  pgm.addConstraint("limit_config", "limit_config_monthly_amount_check", {
    check: "monthly_amount_limit IS NULL OR monthly_amount_limit > 0",
  });

  pgm.addConstraint("limit_config", "limit_config_monthly_count_check", {
    check: "monthly_transaction_count IS NULL OR monthly_transaction_count > 0",
  });

  pgm.addConstraint("limit_config", "limit_config_dates_check", {
    check: "effective_to IS NULL OR effective_to > effective_from",
  });

  pgm.addConstraint("limit_config", "limit_config_at_least_one_limit_check", {
    check: `
            max_transaction_amount IS NOT NULL
            OR daily_amount_limit IS NOT NULL
            OR daily_transaction_count IS NOT NULL
            OR monthly_amount_limit IS NOT NULL
            OR monthly_transaction_count IS NOT NULL
        `,
  });

  pgm.createIndex("limit_config", "customer_type");
  pgm.createIndex("limit_config", "verification_level");
  pgm.createIndex("limit_config", "is_active");
};

export const down = (pgm) => {
  pgm.dropTable("limit_config");
};
