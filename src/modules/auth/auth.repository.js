function createAuthRepository(pool) {
  async function findByPhone(phone) {
    const result = await pool.query(
      "SELECT * FROM customer WHERE phone = $1",
      [phone],
    );

    return result.rows[0] || null;
  }

  async function createWithWallet({
    fullName,
    email,
    phone,
    passwordHash,
  }) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const customerResult = await client.query(
        `INSERT INTO customer (
           full_name,
           email,
           phone,
           customer_type,
           password_hash
         )
         VALUES ($1, $2, $3, 'CUSTOMER', $4)
         RETURNING *`,
        [fullName, email, phone, passwordHash],
      );

      const customer = customerResult.rows[0];

      const walletResult = await client.query(
        `INSERT INTO wallet (customer_id)
         VALUES ($1)
         RETURNING *`,
        [customer.customer_id],
      );

      await client.query("COMMIT");

      return { customer, wallet: walletResult.rows[0] };
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        void 0;
      }

      if (error.code === "23505") {
        throw new Error("Email or phone already in use");
      }

      throw error;
    } finally {
      client.release();
    }
  }

  return {
    findByPhone,
    createWithWallet,
  };
}

module.exports = createAuthRepository;
