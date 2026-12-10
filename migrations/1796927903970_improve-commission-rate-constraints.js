export const up = (pgm) => {
    pgm.addConstraint("commission_rate", "commission_rate_type_check", {
        check: "commission_type IN ('FLAT', 'PERCENT')"
    });

    pgm.addConstraint("commission_rate", "commission_rate_value_check", {
        check: "commission_value >= 0 AND (commission_type <> 'PERCENT' OR commission_value <= 100)"
    });
};

export const down = (pgm) => {
    pgm.dropConstraint("commission_rate", "commission_rate_value_check");
    pgm.dropConstraint("commission_rate", "commission_rate_type_check");
};