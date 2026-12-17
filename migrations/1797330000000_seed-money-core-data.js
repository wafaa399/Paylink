export const up = (pgm) => {
  pgm.sql(`
    INSERT INTO biller (name, category, status) VALUES
      ('ElectroCo', 'ELECTRICITY', 'ACTIVE'),
      ('AquaCo', 'WATER', 'ACTIVE'),
      ('TopUpNet', 'MOBILE', 'ACTIVE'),
      ('NetLink', 'INTERNET', 'ACTIVE');

    INSERT INTO biller_service (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Electricity Bill', 'ELECTRICITY_BILL', 'Pay electricity bills'
    FROM biller WHERE name = 'ElectroCo';

    INSERT INTO biller_service (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Water Bill', 'WATER_BILL', 'Pay water bills'
    FROM biller WHERE name = 'AquaCo';

    INSERT INTO biller_service (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Mobile Top-Up', 'MOBILE_TOPUP', 'Top up mobile balance'
    FROM biller WHERE name = 'TopUpNet';

    INSERT INTO biller_service (biller_id, service_name, service_code, description)
    SELECT biller_id, 'Internet Bill', 'INTERNET_BILL', 'Pay internet bills'
    FROM biller WHERE name = 'NetLink';

    INSERT INTO service_input_field (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'meter_number', 'Meter Number', 'TEXT', true, '^[0-9]{6,12}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'ElectroCo' AND s.service_code = 'ELECTRICITY_BILL';

    INSERT INTO service_input_field (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'meter_number', 'Meter Number', 'TEXT', true, '^[0-9]{6,12}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'AquaCo' AND s.service_code = 'WATER_BILL';

    INSERT INTO service_input_field (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'phone_number', 'Phone Number', 'PHONE', true, '^01[0-9]{9}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'TopUpNet' AND s.service_code = 'MOBILE_TOPUP';

    INSERT INTO service_input_field (
      service_id, field_name, field_label, data_type, is_required, validation_rule, display_order
    )
    SELECT s.service_id, 'account_number', 'Account Number', 'TEXT', true, '^[0-9]{6,16}$', 1
    FROM biller_service s
    JOIN biller b ON b.biller_id = s.biller_id
    WHERE b.name = 'NetLink' AND s.service_code = 'INTERNET_BILL';

    INSERT INTO fee_config (biller_id, fee_type, fee_value, is_active, effective_from)
    SELECT biller_id, 'FLAT', 2.50, true, NOW()
    FROM biller WHERE name IN ('ElectroCo', 'AquaCo');

    INSERT INTO fee_config (biller_id, fee_type, fee_value, min_fee, is_active, effective_from)
    SELECT biller_id, 'PERCENT', 1.5, 1.00, true, NOW()
    FROM biller WHERE name = 'TopUpNet';

    INSERT INTO fee_config (biller_id, fee_type, fee_value, is_active, effective_from)
    SELECT biller_id, 'TIERED', NULL, true, NOW()
    FROM biller WHERE name = 'NetLink';

    INSERT INTO fee_tier (fee_config_id, min_amount, max_amount, fee_value)
    SELECT fc.fee_config_id, 0, 200, 2
    FROM fee_config fc
    JOIN biller b ON b.biller_id = fc.biller_id
    WHERE b.name = 'NetLink' AND fc.fee_type = 'TIERED';

    INSERT INTO fee_tier (fee_config_id, min_amount, max_amount, fee_value)
    SELECT fc.fee_config_id, 200, NULL, 4
    FROM fee_config fc
    JOIN biller b ON b.biller_id = fc.biller_id
    WHERE b.name = 'NetLink' AND fc.fee_type = 'TIERED';

    INSERT INTO limit_config (
      customer_type, verification_level, min_transaction_amount,
      max_transaction_amount, daily_amount_limit, is_active, effective_from
    ) VALUES
      ('CUSTOMER', 'BASIC', 5, 10000, 5000, true, NOW()),
      ('CUSTOMER', 'VERIFIED', 5, 10000, 30000, true, NOW());

    INSERT INTO commission_rate (biller_id, commission_type, commission_value, effective_from)
    SELECT biller_id, 'PERCENT', 40, NOW() FROM biller;
  `);
};

export const down = (pgm) => {
  pgm.sql(`
    DELETE FROM fee_tier WHERE fee_config_id IN (
      SELECT fc.fee_config_id FROM fee_config fc
      JOIN biller b ON b.biller_id = fc.biller_id
      WHERE b.name IN ('ElectroCo', 'AquaCo', 'TopUpNet', 'NetLink')
    );
    DELETE FROM fee_config WHERE biller_id IN (
      SELECT biller_id FROM biller WHERE name IN ('ElectroCo', 'AquaCo', 'TopUpNet', 'NetLink')
    );
    DELETE FROM commission_rate WHERE biller_id IN (
      SELECT biller_id FROM biller WHERE name IN ('ElectroCo', 'AquaCo', 'TopUpNet', 'NetLink')
    );
    DELETE FROM limit_config WHERE created_by IS NULL;
    DELETE FROM service_input_field WHERE service_id IN (
      SELECT s.service_id FROM biller_service s
      JOIN biller b ON b.biller_id = s.biller_id
      WHERE b.name IN ('ElectroCo', 'AquaCo', 'TopUpNet', 'NetLink')
    );
    DELETE FROM biller_service WHERE biller_id IN (
      SELECT biller_id FROM biller WHERE name IN ('ElectroCo', 'AquaCo', 'TopUpNet', 'NetLink')
    );
    DELETE FROM biller WHERE name IN ('ElectroCo', 'AquaCo', 'TopUpNet', 'NetLink');
  `);
};
