export const up = (pgm) => {
  // Remove the old fee value constraint
  pgm.dropConstraint("fee_config", "fee_config_value_check");

  // Add promotion details
  pgm.addColumns("fee_config", {
    promotion_type: {
      type: "VARCHAR(30)",
    },
    promotion_value: {
      type: "NUMERIC(12,4)",
    },
  });

  // Update fee value rules
  pgm.addConstraint("fee_config", "fee_config_value_check", {
    check: `
            (
                fee_type IN ('TIERED', 'PROMOTIONAL')
                AND fee_value IS NULL
            )
            OR
            (
                fee_type IN ('FLAT', 'PERCENT')
                AND fee_value IS NOT NULL
                AND fee_value >= 0
            )
        `,
  });

  // Validate promotion configuration
  pgm.addConstraint("fee_config", "fee_config_promotion_check", {
    check: `
            (
                fee_type = 'PROMOTIONAL'
                AND (
                    (
                        promotion_type = 'FREE'
                        AND promotion_value IS NULL
                    )
                    OR
                    (
                        promotion_type = 'PERCENT_DISCOUNT'
                        AND promotion_value >= 0
                        AND promotion_value <= 100
                    )
                    OR
                    (
                        promotion_type = 'FLAT_DISCOUNT'
                        AND promotion_value >= 0
                    )
                )
            )
            OR
            (
                fee_type <> 'PROMOTIONAL'
                AND promotion_type IS NULL
                AND promotion_value IS NULL
            )
        `,
  });
};

export const down = (pgm) => {
  pgm.dropConstraint("fee_config", "fee_config_promotion_check");

  pgm.dropConstraint("fee_config", "fee_config_value_check");

  pgm.dropColumns("fee_config", ["promotion_type", "promotion_value"]);

  pgm.addConstraint("fee_config", "fee_config_value_check", {
    check: `
            (
                fee_type = 'TIERED'
                AND fee_value IS NULL
            )
            OR
            (
                fee_type <> 'TIERED'
                AND fee_value IS NOT NULL
                AND fee_value >= 0
            )
        `,
  });
};
