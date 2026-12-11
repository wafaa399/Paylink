export const up = (pgm) => {
  pgm.sql(`
        CREATE EXTENSION IF NOT EXISTS btree_gist;
    `);

  pgm.sql(`
        ALTER TABLE fee_tier
        ADD CONSTRAINT fee_tier_no_overlap
        EXCLUDE USING GIST (
            fee_config_id WITH =,
            numrange(min_amount, max_amount, '[)') WITH &&
        );
    `);
};

export const down = (pgm) => {
  pgm.dropConstraint("fee_tier", "fee_tier_no_overlap");
};
