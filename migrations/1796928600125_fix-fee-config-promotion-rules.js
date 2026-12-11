export const up = (pgm) => {
  // Replace the old promotion constraint
  pgm.dropConstraint("fee_config", "fee_config_promotion_check");

  // Link promotional configurations to their original fee
  pgm.sql(`
        ALTER TABLE fee_config
        ADD COLUMN base_fee_config_id BIGINT
        REFERENCES fee_config(fee_config_id)
        ON DELETE RESTRICT;
    `);

  // Validate promotion configuration
  pgm.addConstraint("fee_config", "fee_config_promotion_check", {
    check: `
            (
                fee_type = 'PROMOTIONAL'
                AND base_fee_config_id IS NOT NULL
                AND base_fee_config_id <> fee_config_id
                AND (
                    (
                        promotion_type = 'FREE'
                        AND promotion_value IS NULL
                    )
                    OR
                    (
                        promotion_type = 'PERCENT_DISCOUNT'
                        AND promotion_value IS NOT NULL
                        AND promotion_value > 0
                        AND promotion_value <= 100
                    )
                    OR
                    (
                        promotion_type = 'FLAT_DISCOUNT'
                        AND promotion_value IS NOT NULL
                        AND promotion_value > 0
                    )
                )
            )
            OR
            (
                fee_type <> 'PROMOTIONAL'
                AND promotion_type IS NULL
                AND promotion_value IS NULL
                AND base_fee_config_id IS NULL
            )
        `,
  });

  pgm.createIndex("fee_config", "base_fee_config_id");
};

export const down = (pgm) => {
  pgm.dropIndex("fee_config", "base_fee_config_id");

  pgm.dropConstraint("fee_config", "fee_config_promotion_check");

  pgm.dropColumn("fee_config", "base_fee_config_id");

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
