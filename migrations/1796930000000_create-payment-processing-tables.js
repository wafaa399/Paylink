
/**
 * PayLink - Payment Processing Migration
 */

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
    -- 1. PAYMENT TABLE
    CREATE TABLE payment (
      payment_id BIGSERIAL PRIMARY KEY,
      payment_reference VARCHAR(64) NOT NULL UNIQUE,
      idempotency_key VARCHAR(100) NOT NULL UNIQUE,
      request_hash VARCHAR(128) NOT NULL,

      customer_id BIGINT NOT NULL
        REFERENCES customer(customer_id),

      wallet_id BIGINT NOT NULL
        REFERENCES wallet(wallet_id),

      agent_id BIGINT
        REFERENCES customer(customer_id),

      biller_id BIGINT NOT NULL
        REFERENCES biller(biller_id),

      service_id BIGINT
        REFERENCES biller_service(service_id),

      fee_config_id BIGINT
        REFERENCES fee_config(fee_config_id),

      commission_rate_id BIGINT
        REFERENCES commission_rate(commission_rate_id),

      biller_account_ref VARCHAR(100) NOT NULL,

      bill_amount NUMERIC(19, 2) NOT NULL
        CHECK (bill_amount > 0),

      fee_amount NUMERIC(19, 2) NOT NULL DEFAULT 0
        CHECK (fee_amount >= 0),

      total_amount NUMERIC(19, 2) NOT NULL
        CHECK (total_amount > 0),

      commission_amount NUMERIC(19, 2) NOT NULL DEFAULT 0
        CHECK (commission_amount >= 0),

      status VARCHAR(20) NOT NULL DEFAULT 'INITIATED'
        CHECK (status IN (
          'INITIATED',
          'FUNDS_HELD',
          'SENT_TO_BILLER',
          'COMPLETED',
          'FAILED',
          'UNKNOWN',
          'REJECTED',
          'REFUNDED'
        )),

      failure_reason VARCHAR(255),

      retry_count INT NOT NULL DEFAULT 0
        CHECK (retry_count BETWEEN 0 AND 3),

      next_retry_at TIMESTAMPTZ,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT chk_payment_total
        CHECK (total_amount = bill_amount + fee_amount)
    );

    CREATE INDEX idx_payment_customer_created
      ON payment(customer_id, created_at DESC);

    CREATE INDEX idx_payment_status_retry
      ON payment(status, next_retry_at)
      WHERE status = 'UNKNOWN';

    CREATE INDEX idx_payment_agent
      ON payment(agent_id)
      WHERE agent_id IS NOT NULL;


    -- 2. PAYMENT EVENT TABLE
    CREATE TABLE payment_event (
      event_id BIGSERIAL PRIMARY KEY,

      payment_id BIGINT NOT NULL
        REFERENCES payment(payment_id),

      from_status VARCHAR(20),

      to_status VARCHAR(20) NOT NULL
        CHECK (to_status IN (
          'INITIATED',
          'FUNDS_HELD',
          'SENT_TO_BILLER',
          'COMPLETED',
          'FAILED',
          'UNKNOWN',
          'REJECTED',
          'REFUNDED'
        )),

      reason VARCHAR(255) NOT NULL,

      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT chk_payment_event_from_status
        CHECK (
          from_status IS NULL OR from_status IN (
            'INITIATED',
            'FUNDS_HELD',
            'SENT_TO_BILLER',
            'COMPLETED',
            'FAILED',
            'UNKNOWN',
            'REJECTED',
            'REFUNDED'
          )
        )
    );

    CREATE INDEX idx_payment_event_payment_time
      ON payment_event(payment_id, occurred_at);


    -- 3. REFUND REQUEST TABLE
    CREATE TABLE refund_request (
      refund_request_id BIGSERIAL PRIMARY KEY,

      payment_id BIGINT NOT NULL
        REFERENCES payment(payment_id),

      customer_id BIGINT NOT NULL
        REFERENCES customer(customer_id),

      reviewed_by BIGINT,

      amount NUMERIC(19, 2) NOT NULL
        CHECK (amount > 0),

      reason VARCHAR(255) NOT NULL,

      status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN (
          'PENDING',
          'APPROVED',
          'REJECTED'
        )),

      review_note VARCHAR(255),

      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      reviewed_at TIMESTAMPTZ,

      CONSTRAINT chk_refund_review_fields
        CHECK (
          (
            status = 'PENDING'
            AND reviewed_by IS NULL
            AND reviewed_at IS NULL
          )
          OR
          (
            status IN ('APPROVED', 'REJECTED')
            AND reviewed_by IS NOT NULL
            AND reviewed_at IS NOT NULL
          )
        )
    );

    CREATE INDEX idx_refund_request_payment
      ON refund_request(payment_id);

    CREATE INDEX idx_refund_request_status
      ON refund_request(status);
  `);
};


/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS refund_request;
    DROP TABLE IF EXISTS payment_event;
    DROP TABLE IF EXISTS payment;
  `);
};
