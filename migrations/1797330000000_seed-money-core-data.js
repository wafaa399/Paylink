export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE money_core_seed (
      table_name TEXT NOT NULL,
      row_data JSONB NOT NULL
    );
  `);

  function seed(table, values) {
    pgm.sql(`
      WITH inserted AS (
        INSERT INTO ${table} ${values} RETURNING *
      )
      INSERT INTO money_core_seed (table_name, row_data)
      SELECT '${table}', to_jsonb(inserted) FROM inserted;
    `);
  }

  seed("biller", `
    (name, category, status) VALUES
      ('ElectroCo', 'ELECTRICITY', 'ACTIVE'),
      ('AquaCo', 'WATER', 'ACTIVE'),
      ('TopUpNet', 'MOBILE', 'ACTIVE'),
      ('NetLink', 'INTERNET', 'ACTIVE')
  `);

  seed("biller_service", `
    (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Electricity Bill', 'ELECTRICITY_BILL', 'Pay electricity bills'
    FROM biller WHERE name = 'ElectroCo'
  `);

  seed("biller_service", `
    (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Water Bill', 'WATER_BILL', 'Pay water bills'
    FROM biller WHERE name = 'AquaCo'
  `);

  seed("biller_service", `
    (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Mobile Top-Up', 'MOBILE_TOPUP', 'Top up mobile balance'
    FROM biller WHERE name = 'TopUpNet'
  `);

  seed("biller_service", `
    (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Internet Bill', 'INTERNET_BILL', 'Pay internet bills'
    FROM biller WHERE name = 'NetLink'
  `);

  seed("service_input_field", `
    (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'meter_number', 'Meter Number', 'TEXT', true, '^[0-9]{6,12}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'ElectroCo' AND s.service_code = 'ELECTRICITY_BILL'
  `);

  seed("service_input_field", `
    (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'meter_number', 'Meter Number', 'TEXT', true, '^[0-9]{6,12}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'AquaCo' AND s.service_code = 'WATER_BILL'
  `);

  seed("service_input_field", `
    (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'phone_number', 'Phone Number', 'PHONE', true, '^01[0-9]{9}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'TopUpNet' AND s.service_code = 'MOBILE_TOPUP'
  `);

  seed("service_input_field", `
    (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'account_number', 'Account Number', 'TEXT', true, '^[0-9]{6,16}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'NetLink' AND s.service_code = 'INTERNET_BILL'
  `);

  seed("fee_config", `
    (biller_id, fee_type, fee_value, is_active, effective_from)
    SELECT biller_id, 'FLAT', 2.50, true, NOW()
    FROM biller WHERE name IN ('ElectroCo', 'AquaCo')
  `);

  seed("fee_config", `
    (biller_id, fee_type, fee_value, min_fee, is_active, effective_from)
    SELECT biller_id, 'PERCENT', 1.5, 1.00, true, NOW()
    FROM biller WHERE name = 'TopUpNet'
  `);

  seed("fee_config", `
    (biller_id, fee_type, fee_value, is_active, effective_from)
    SELECT biller_id, 'TIERED', NULL, true, NOW()
    FROM biller WHERE name = 'NetLink'
  `);

  seed("fee_tier", `
    (fee_config_id, min_amount, max_amount, fee_value)
    SELECT fc.fee_config_id, 0, 200, 2
    FROM fee_config fc
    JOIN biller b ON b.biller_id = fc.biller_id
    WHERE b.name = 'NetLink' AND fc.fee_type = 'TIERED'
  `);

  seed("fee_tier", `
    (fee_config_id, min_amount, max_amount, fee_value)
    SELECT fc.fee_config_id, 200, NULL, 4
    FROM fee_config fc
    JOIN biller b ON b.biller_id = fc.biller_id
    WHERE b.name = 'NetLink' AND fc.fee_type = 'TIERED'
  `);

  seed("limit_config", `
    (
      customer_type, verification_level, min_transaction_amount,
      max_transaction_amount, daily_amount_limit, is_active, effective_from
    ) VALUES
      ('CUSTOMER', 'BASIC', 5, 10000, 5000, true, NOW()),
      ('CUSTOMER', 'VERIFIED', 5, 10000, 30000, true, NOW())
  `);

  seed("commission_rate", `
    (biller_id, commission_type, commission_value, effective_from)
    SELECT biller_id, 'PERCENT', 40, NOW() FROM biller
    WHERE name IN ('ElectroCo', 'AquaCo', 'TopUpNet', 'NetLink')
  `);
};

export const down = (pgm) => {
  function remove(table, guard = "TRUE") {
    return `
      DELETE FROM ${table} t USING money_core_seed s
      WHERE s.table_name = '${table}' AND s.row_data = to_jsonb(t)
        AND ${guard};
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed <> (SELECT COUNT(*) FROM money_core_seed WHERE table_name = '${table}') THEN
        RAISE EXCEPTION 'Cannot roll back modified or referenced ${table} seed rows';
      END IF;
    `;
  }

  pgm.sql(`
    DO $rollback$
    DECLARE removed INTEGER;
    BEGIN
      IF to_regclass('money_core_seed') IS NULL THEN
        RAISE EXCEPTION 'Cannot roll back without the original Money Core seed records';
      END IF;

      LOCK TABLE biller, biller_service, service_input_field, fee_config, fee_tier,
        commission_rate, limit_config, money_core_seed IN SHARE ROW EXCLUSIVE MODE;

      ${remove("fee_tier")}
      ${remove("fee_config", "NOT EXISTS (SELECT 1 FROM fee_tier WHERE fee_config_id = t.fee_config_id)")}
      ${remove("commission_rate")}
      ${remove("limit_config")}
      ${remove("service_input_field")}
      ${remove("biller_service", "NOT EXISTS (SELECT 1 FROM service_input_field WHERE service_id = t.service_id)")}
      ${remove("biller", `
        NOT EXISTS (SELECT 1 FROM biller_service WHERE biller_id = t.biller_id)
        AND NOT EXISTS (SELECT 1 FROM fee_config WHERE biller_id = t.biller_id)
      `)}
      DROP TABLE money_core_seed;
    END $rollback$;
  `);
};
