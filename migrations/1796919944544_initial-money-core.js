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
        CREATE TABLE customer (
            customer_id BIGSERIAL PRIMARY KEY,
            full_name VARCHAR(150) NOT NULL,
            email VARCHAR(255) UNIQUE,
            phone VARCHAR(20) UNIQUE,
            customer_type VARCHAR(20) NOT NULL
                CHECK (customer_type IN ('CUSTOMER', 'AGENT')),
            verification_level VARCHAR(20) NOT NULL DEFAULT 'BASIC'
                CHECK (verification_level IN ('BASIC', 'VERIFIED')),
            account_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                CHECK (account_status IN ('ACTIVE', 'BLOCKED')),
            blocked_until TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE wallet (
            wallet_id BIGSERIAL PRIMARY KEY,
            customer_id BIGINT NOT NULL UNIQUE
                REFERENCES customer(customer_id),
            currency VARCHAR(3) NOT NULL DEFAULT 'EGP',
            cached_available_balance NUMERIC(14, 2) NOT NULL DEFAULT 0
                CHECK (cached_available_balance >= 0),
            cached_held_balance NUMERIC(14, 2) NOT NULL DEFAULT 0
                CHECK (cached_held_balance >= 0),
            status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE biller (
            biller_id BIGSERIAL PRIMARY KEY,
            name VARCHAR(100) NOT NULL UNIQUE,
            category VARCHAR(30) NOT NULL
                CHECK (category IN ('ELECTRICITY', 'WATER', 'MOBILE', 'INTERNET')),
            status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'INACTIVE')),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE commission_rate (
            commission_rate_id BIGSERIAL PRIMARY KEY,
            biller_id BIGINT NOT NULL
                REFERENCES biller(biller_id),
            commission_type VARCHAR(20) NOT NULL
                CHECK (commission_type IN ('FLAT', 'PERCENT')),
            commission_value NUMERIC(10, 4) NOT NULL
                CHECK (commission_value >= 0),
            effective_from TIMESTAMPTZ NOT NULL,
            effective_to TIMESTAMPTZ,
            CHECK (
                effective_to IS NULL
                OR effective_to > effective_from
            )
        );
    `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
        DROP TABLE IF EXISTS commission_rate;
        DROP TABLE IF EXISTS wallet;
        DROP TABLE IF EXISTS biller;
        DROP TABLE IF EXISTS customer;
    `);
};
