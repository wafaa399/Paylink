function createNotificationRepository(pool) {
  async function findCustomerById(customerId) {
    const result = await pool.query(
      `SELECT customer_id, full_name, phone, email
         FROM customer
        WHERE customer_id = $1`,
      [customerId]
    );

    return result.rows[0] || null;
  }

  async function createNotification({
    customerId,
    paymentId,
    channel,
    eventType,
    message,
    createdAt
  }) {
    const result = await pool.query(
      `INSERT INTO notification
         (customer_id, payment_id, channel, event_type, message, status, created_at)
       VALUES ($1, $2, $3, $4, $5, 'PENDING', $6)
       RETURNING *`,
      [customerId, paymentId, channel, eventType, message, createdAt]
    );

    return result.rows[0];
  }

  async function updateStatus(notificationId, status) {
    const result = await pool.query(
      `UPDATE notification
          SET status = $2
        WHERE notification_id = $1
        RETURNING *`,
      [notificationId, status]
    );

    return result.rows[0] || null;
  }

  async function createAttempt({
    notificationId,
    attemptNumber,
    result,
    errorMessage,
    attemptedAt
  }) {
    const attemptResult = await pool.query(
      `INSERT INTO notification_attempt
         (notification_id, attempt_number, result, error_message, attempted_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [notificationId, attemptNumber, result, errorMessage, attemptedAt]
    );

    return attemptResult.rows[0];
  }

  async function findById(notificationId) {
    const result = await pool.query(
      "SELECT * FROM notification WHERE notification_id = $1",
      [notificationId]
    );

    return result.rows[0] || null;
  }

  async function listAttempts(notificationId) {
    const result = await pool.query(
      `SELECT *
         FROM notification_attempt
        WHERE notification_id = $1
        ORDER BY attempt_number`,
      [notificationId]
    );

    return result.rows;
  }

  return {
    findCustomerById,
    createNotification,
    updateStatus,
    createAttempt,
    findById,
    listAttempts
  };
}

module.exports = createNotificationRepository;
