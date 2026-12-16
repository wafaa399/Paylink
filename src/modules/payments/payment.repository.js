function createPaymentRepository(pool) {
  async function transaction(work) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async function findBiller(billerId, client = pool) {
    const { rows } = await client.query(
      "SELECT biller_id, name, status FROM biller WHERE biller_id = $1", [billerId]);
    return rows[0] || null;
  }

  async function findWallet(walletId, client = pool) {
    const { rows } = await client.query(
      "SELECT wallet_id, customer_id FROM wallet WHERE wallet_id = $1", [walletId]);
    return rows[0] || null;
  }

  async function addEvent(client, paymentId, from, to, reason) {
    await client.query(
      `INSERT INTO payment_event (payment_id, from_status, to_status, reason)
       VALUES ($1, $2, $3, $4)`,
      [paymentId, from, to, String(reason).slice(0, 255)]);
  }

  async function insert(client, p) {
    const { rows } = await client.query(
      `INSERT INTO payment (
         payment_reference, idempotency_key, request_hash, customer_id, wallet_id,
         agent_id, biller_id, fee_config_id, commission_rate_id, biller_account_ref,
         bill_amount, fee_amount, total_amount, commission_amount)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [p.reference, p.idempotencyKey, p.requestHash, p.customerId, p.walletId,
        p.agentId, p.billerId, p.feeConfigId, p.commissionRateId, p.accountRef,
        p.billAmount, p.feeAmount, p.totalAmount, p.commissionAmount]);
    await addEvent(client, rows[0].payment_id, null, "INITIATED", "Payment created");
    return rows[0];
  }

  async function lockByReference(client, reference) {
    const { rows } = await client.query(
      "SELECT * FROM payment WHERE payment_reference = $1 FOR UPDATE", [reference]);
    return rows[0] || null;
  }

  async function updateStatus(client, payment, status, options) {
    const { reason, failureReason, nextRetryAt = null, retryCount } = options;
    const { rows } = await client.query(
      `UPDATE payment
          SET status = $2,
              failure_reason = COALESCE($3, failure_reason),
              next_retry_at = $4,
              retry_count = COALESCE($5, retry_count),
              updated_at = NOW()
        WHERE payment_id = $1
        RETURNING *`,
      [payment.payment_id, status, failureReason ? failureReason.slice(0, 255) : null,
        nextRetryAt, retryCount ?? null]);
    await addEvent(client, payment.payment_id, payment.status, status, reason);
    return rows[0];
  }

  async function scheduleRetry(client, paymentId, retryCount, nextRetryAt) {
    await client.query(
      "UPDATE payment SET retry_count = $2, next_retry_at = $3 WHERE payment_id = $1",
      [paymentId, retryCount, nextRetryAt]);
  }

  async function findByReference(reference) {
    const { rows } = await pool.query(
      "SELECT * FROM payment WHERE payment_reference = $1", [reference]);
    if (!rows[0]) {
      return null;
    }
    const events = await pool.query(
      `SELECT from_status, to_status, reason, occurred_at
         FROM payment_event WHERE payment_id = $1 ORDER BY event_id`,
      [rows[0].payment_id]);
    return { ...rows[0], history: events.rows };
  }

  // UNKNOWN payments due for a re-query, and SENT_TO_BILLER payments with no answer.
  async function findDue(now) {
    const { rows } = await pool.query(
      `SELECT p.payment_reference, p.status, b.name AS biller_name
         FROM payment p JOIN biller b USING (biller_id)
        WHERE (p.status = 'UNKNOWN' AND p.next_retry_at <= $1)
           OR (p.status = 'SENT_TO_BILLER'
               AND COALESCE(p.next_retry_at, p.updated_at + INTERVAL '1 minute') <= $1)
        ORDER BY p.payment_id
        LIMIT 100`,
      [now]);
    return rows;
  }

  return {
    transaction, findBiller, findWallet, addEvent, insert, lockByReference,
    updateStatus, scheduleRetry, findByReference, findDue,
  };
}

module.exports = createPaymentRepository;
