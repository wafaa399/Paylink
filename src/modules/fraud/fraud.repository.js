const COUNTED_STATUSES = [
  "FUNDS_HELD",
  "SENT_TO_BILLER",
  "UNKNOWN",
  "COMPLETED",
];

function createFraudRepository(pool) {
  async function findCustomer(customerId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      "SELECT * FROM customer WHERE customer_id = $1",
      [customerId],
    );

    return result.rows[0] || null;
  }

  async function findLimitConfig(
    { customerType, verificationLevel, billerId, at },
    client,
  ) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM limit_config
       WHERE is_active = true
         AND customer_type = $1
         AND verification_level = $2
         AND (biller_id = $3::BIGINT OR biller_id IS NULL)
         AND effective_from <= $4
         AND (effective_to IS NULL OR effective_to > $4)
       ORDER BY biller_id NULLS LAST, limit_config_id ASC
       LIMIT 1`,
      [customerType, verificationLevel, billerId ?? null, at],
    );

    return result.rows[0] || null;
  }

  async function sumDailyPayments(
    { customerId, dayStart, dayEnd },
    client,
  ) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT COALESCE(SUM(bill_amount), 0)::NUMERIC(14, 2) AS total
       FROM payment
       WHERE customer_id = $1
         AND created_at >= $2
         AND created_at < $3
         AND status = ANY($4::VARCHAR[])`,
      [customerId, dayStart, dayEnd, COUNTED_STATUSES],
    );

    return result.rows[0].total;
  }

  async function countPaymentsSince(
    { customerId, since, until },
    client,
  ) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT COUNT(*)::INT AS count
       FROM payment
       WHERE customer_id = $1
         AND created_at > $2
         AND created_at <= $3`,
      [customerId, since, until],
    );

    return result.rows[0].count;
  }

  async function setBlockedUntil(customerId, blockedUntil, client) {
    const queryable = client || pool;
    await queryable.query(
      `UPDATE customer
       SET blocked_until = $2
       WHERE customer_id = $1`,
      [customerId, blockedUntil],
    );
  }

  async function clearExpiredBlock(customerId, at, client) {
    const queryable = client || pool;
    await queryable.query(
      `UPDATE customer
       SET blocked_until = NULL
       WHERE customer_id = $1
         AND blocked_until IS NOT NULL
         AND blocked_until <= $2`,
      [customerId, at],
    );
  }

  return {
    findCustomer,
    findLimitConfig,
    sumDailyPayments,
    countPaymentsSince,
    setBlockedUntil,
    clearExpiredBlock,
  };
}

module.exports = { createFraudRepository, COUNTED_STATUSES };
