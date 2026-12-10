function createWalletRepository(pool) {
  async function findByCustomerId(customerId) {
    const result = await pool.query(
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
    findCustomerById,
    findByCustomerId,
    findById,
    create,
  };
}

module.exports = createWalletRepository;