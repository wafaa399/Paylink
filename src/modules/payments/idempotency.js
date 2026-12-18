
const { createHash } = require("node:crypto");

// Generate a unique hash for the payment request
function createRequestHash(paymentData) {
  const requestData = {
    customer_id: String(paymentData.customer_id),
    wallet_id: String(paymentData.wallet_id),
    biller_id: String(paymentData.biller_id),
    biller_account_ref: paymentData.biller_account_ref,
    bill_amount: Number(paymentData.bill_amount).toFixed(2),
    agent_id: paymentData.agent_id ? String(paymentData.agent_id) : null,
  };

  return createHash("sha256")
    .update(JSON.stringify(requestData))
    .digest("hex");
}

// Check whether this idempotency key was used before
async function checkIdempotency(client, idempotencyKey, paymentData) {
  if (!idempotencyKey) {
    const error = new Error("Idempotency key is required");
    error.statusCode = 400;
    throw error;
  }

  const requestHash = createRequestHash(paymentData);

  const result = await client.query(
    `SELECT
       payment_id,
       payment_reference,
       request_hash,
       status,
       total_amount
     FROM payment
     WHERE idempotency_key = $1`,
    [idempotencyKey]
  );

  if (result.rows.length === 0) {
    return {
      isDuplicate: false,
      requestHash,
    };
  }

  const existingPayment = result.rows[0];

  if (existingPayment.request_hash !== requestHash) {
    const error = new Error(
      "Idempotency key was already used with a different request"
    );

    error.statusCode = 409;
    throw error;
  }

  return {
    isDuplicate: true,
    payment: existingPayment,
  };
}

module.exports = {
  createRequestHash,
  checkIdempotency,
};
