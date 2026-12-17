function createTopupRepository(pool) {
  async function findByIdempotencyKey(idempotencyKey, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      "SELECT * FROM top_up WHERE idempotency_key = $1",
      [idempotencyKey],
    );

    return result.rows[0] || null;
  }

  async function findCustomerWithWallet(customerId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT
         c.customer_id,
         c.account_status,
         c.customer_type,
         w.wallet_id,
         w.status AS wallet_status
       FROM customer c
       LEFT JOIN wallet w ON w.customer_id = c.customer_id
       WHERE c.customer_id = $1`,
      [customerId],
    );

    return result.rows[0] || null;
  }

  async function createTopUp(data, client) {
    const result = await client.query(
      `INSERT INTO top_up (
         customer_id,
         wallet_id,
         agent_id,
         amount,
         method,
         status,
         idempotency_key
       )
       VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6)
       RETURNING *`,
      [
        data.customerId,
        data.walletId,
        data.agentId ?? null,
        data.amount,
        data.method,
        data.idempotencyKey,
      ],
    );

    return result.rows[0];
  }

  async function attachLedgerEntry(topUpId, ledgerEntryId, client) {
    const result = await client.query(
      `UPDATE top_up
       SET ledger_entry_id = $1
       WHERE top_up_id = $2
       RETURNING *`,
      [ledgerEntryId, topUpId],
    );

    return result.rows[0];
  }

  async function lockIdempotencyKey(idempotencyKey, client) {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [idempotencyKey],
    );
  }

  return {
    findByIdempotencyKey,
    findCustomerWithWallet,
    createTopUp,
    attachLedgerEntry,
    lockIdempotencyKey,
  };
}

module.exports = createTopupRepository;
