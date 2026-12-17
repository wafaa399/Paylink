function createFeesRepository(pool) {
  async function findActiveFeeConfigs({ billerId, at, client }) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM fee_config
       WHERE is_active = true
         AND effective_from <= $2
         AND (effective_to IS NULL OR effective_to > $2)
         AND (biller_id = $1 OR biller_id IS NULL)
       ORDER BY biller_id NULLS LAST, fee_config_id ASC`,
      [billerId, at],
    );

    return result.rows;
  }

  async function findTiers(feeConfigId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM fee_tier
       WHERE fee_config_id = $1
       ORDER BY min_amount ASC`,
      [feeConfigId],
    );

    return result.rows;
  }

  async function findActiveCommissionRate({ billerId, at, client }) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM commission_rate
       WHERE biller_id = $1
         AND effective_from <= $2
         AND (effective_to IS NULL OR effective_to > $2)
       ORDER BY effective_from DESC
       LIMIT 1`,
      [billerId, at],
    );

    return result.rows[0] || null;
  }

  async function findBiller(billerId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT biller_id, name, category, status
       FROM biller
       WHERE biller_id = $1`,
      [billerId],
    );

    return result.rows[0] || null;
  }

  return {
    findActiveFeeConfigs,
    findTiers,
    findActiveCommissionRate,
    findBiller,
  };
}

module.exports = createFeesRepository;
