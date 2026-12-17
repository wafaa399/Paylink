function createAccountsRepository() {
  async function findCustomerForUpdate(customerId, client) {
    const result = await client.query(
      "SELECT * FROM customer WHERE customer_id = $1 FOR UPDATE",
      [customerId],
    );

    return result.rows[0] || null;
  }

  async function updateVerificationLevel(customerId, level, client) {
    const result = await client.query(
      `UPDATE customer
       SET verification_level = $2
       WHERE customer_id = $1
       RETURNING *`,
      [customerId, level],
    );

    return result.rows[0];
  }

  async function updateAccountStatus(customerId, status, client) {
    const result = await client.query(
      `UPDATE customer
       SET account_status = $2, blocked_until = NULL
       WHERE customer_id = $1
       RETURNING *`,
      [customerId, status],
    );

    return result.rows[0];
  }

  return {
    findCustomerForUpdate,
    updateVerificationLevel,
    updateAccountStatus,
  };
}

module.exports = createAccountsRepository;
