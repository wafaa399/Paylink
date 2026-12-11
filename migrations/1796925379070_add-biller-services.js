/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
        CREATE TABLE biller_service (
            service_id BIGSERIAL PRIMARY KEY,

            biller_id BIGINT NOT NULL
                REFERENCES biller(biller_id)
                ON DELETE CASCADE,

            service_name VARCHAR(150) NOT NULL,

            service_code VARCHAR(100) NOT NULL,

            description TEXT,

            status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'INACTIVE')),

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            UNIQUE (biller_id, service_code)
        );

        CREATE TABLE service_input_field (
            field_id BIGSERIAL PRIMARY KEY,

            service_id BIGINT NOT NULL
                REFERENCES biller_service(service_id)
                ON DELETE CASCADE,

            field_name VARCHAR(100) NOT NULL,

            field_label VARCHAR(150) NOT NULL,

            data_type VARCHAR(30) NOT NULL
                CHECK (
                    data_type IN (
                        'TEXT',
                        'NUMBER',
                        'EMAIL',
                        'PHONE'
                    )
                ),

            is_required BOOLEAN NOT NULL DEFAULT TRUE,

            validation_rule TEXT,

            display_order INTEGER NOT NULL DEFAULT 1
                CHECK (display_order > 0),

            UNIQUE (service_id, field_name)
        );

        CREATE INDEX idx_biller_service_biller_id
            ON biller_service(biller_id);

        CREATE INDEX idx_biller_service_status
            ON biller_service(status);

        CREATE INDEX idx_service_input_field_service_id
            ON service_input_field(service_id);
    `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
        DROP TABLE IF EXISTS service_input_field;
        DROP TABLE IF EXISTS biller_service;
    `);
};
