export const up = (pgm) => {
  // Prevent UPDATE and DELETE
  pgm.sql(`
        CREATE OR REPLACE FUNCTION prevent_ledger_entry_mutation()
        RETURNS TRIGGER AS $$
        BEGIN
            RAISE EXCEPTION
                'LEDGER_ENTRY records are immutable. Create a reversal entry instead.';
        END;
        $$ LANGUAGE plpgsql;
    `);

  pgm.sql(`
        CREATE TRIGGER ledger_entry_immutable_trigger
        BEFORE UPDATE OR DELETE
        ON ledger_entry
        FOR EACH ROW
        EXECUTE FUNCTION prevent_ledger_entry_mutation();
    `);

  // Prevent TRUNCATE
  pgm.sql(`
        CREATE OR REPLACE FUNCTION prevent_ledger_entry_truncate()
        RETURNS TRIGGER AS $$
        BEGIN
            RAISE EXCEPTION
                'LEDGER_ENTRY cannot be truncated.';
        END;
        $$ LANGUAGE plpgsql;
    `);

  pgm.sql(`
        CREATE TRIGGER ledger_entry_no_truncate_trigger
        BEFORE TRUNCATE
        ON ledger_entry
        FOR EACH STATEMENT
        EXECUTE FUNCTION prevent_ledger_entry_truncate();
    `);
};

export const down = (pgm) => {
  pgm.sql(`
        DROP TRIGGER IF EXISTS ledger_entry_no_truncate_trigger
        ON ledger_entry;
    `);

  pgm.sql(`
        DROP TRIGGER IF EXISTS ledger_entry_immutable_trigger
        ON ledger_entry;
    `);

  pgm.sql(`
        DROP FUNCTION IF EXISTS prevent_ledger_entry_truncate();
    `);

  pgm.sql(`
        DROP FUNCTION IF EXISTS prevent_ledger_entry_mutation();
    `);
};