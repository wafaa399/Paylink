export const up = (pgm) => {
  pgm.addColumn("admin_user", {
    password_hash: {
      type: "TEXT",
    },
  });

  pgm.addColumns("biller_service", {
    min_amount: {
      type: "NUMERIC(14, 2)",
    },
    max_amount: {
      type: "NUMERIC(14, 2)",
    },
  });

  pgm.addConstraint("biller_service", "biller_service_min_amount_check", {
    check: "min_amount IS NULL OR min_amount >= 0",
  });

  pgm.addConstraint("biller_service", "biller_service_max_amount_check", {
    check:
      "max_amount IS NULL OR min_amount IS NULL OR max_amount >= min_amount",
  });
};

export const down = (pgm) => {
  pgm.dropConstraint("biller_service", "biller_service_max_amount_check");
  pgm.dropConstraint("biller_service", "biller_service_min_amount_check");
  pgm.dropColumns("biller_service", ["min_amount", "max_amount"]);
  pgm.dropColumn("admin_user", "password_hash");
};
