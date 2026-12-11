export const up = (pgm) => {
    pgm.sql(`
        ALTER TABLE commission_rate
        ADD CONSTRAINT commission_rate_no_overlap
        EXCLUDE USING GIST (
            biller_id WITH =,
            tstzrange(
                effective_from,
                COALESCE(effective_to, 'infinity'::timestamptz),
                '[)'
            ) WITH &&
        );
    `);
};

export const down = (pgm) => {
    pgm.dropConstraint("commission_rate", "commission_rate_no_overlap");
};