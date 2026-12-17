function createWalletRepository(pool) {
  async function withBalanceSnapshot(read) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const result = await read(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async function findByCustomerId(customerId, client = pool) {
    const result = await client.query(
      "SELECT * FROM wallet WHERE customer_id = $1",
      [customerId],
    );

    return result.rows[0] || null;
  }

  async function findById(walletId) {
    const result = await pool.query(
      "SELECT * FROM wallet WHERE wallet_id = $1",
      [walletId],
    );

    return result.rows[0] || null;
  }

  async function findPaymentForHold(client, { reference, walletId, amount }) {
    const result = await client.query(
      `SELECT payment_id, wallet_id, total_amount, agent_id FROM payment
       WHERE payment_reference = $1 AND wallet_id = $2 AND total_amount = $3`,
      [reference, walletId, amount],
    );

    return result.rows[0] || null;
  }

  async function requireAgentWallet(client, agentId) {
    const result = await client.query(
      `SELECT w.wallet_id
       FROM customer c JOIN wallet w ON w.customer_id = c.customer_id
       WHERE c.customer_id = $1 AND c.customer_type = 'AGENT'
         AND c.account_status = 'ACTIVE' AND w.status = 'ACTIVE'`,
      [agentId],
    );

    if (!result.rows.length) {
      const error = new Error("Active agent wallet required");
      error.statusCode = 403;
      throw error;
    }

    return result.rows[0].wallet_id;
  }

  async function create(customerId) {
    try {
      const result = await pool.query(
        `INSERT INTO wallet (customer_id)
         VALUES ($1)
         RETURNING *`,
        [customerId],
      );

      return result.rows[0];
    } catch (error) {
      if (error.code === "23505") {
        throw new Error("Customer already has a wallet");
      }

      throw error;
    }
  }

  async function findCustomerById(customerId) {
    const result = await pool.query(
      "SELECT * FROM customer WHERE customer_id = $1",
      [customerId],
    );

    return result.rows[0] || null;
  }

  return {
    withBalanceSnapshot,
    findCustomerById,
    findByCustomerId,
    findById,
    findPaymentForHold,
    requireAgentWallet,
    create,
  };
}

module.exports = createWalletRepository;