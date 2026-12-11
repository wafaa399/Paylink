
import { createHash } from "node:crypto";

// Generate a unique hash for the payment request
function createRequestHash(paymentData) {
  const requestData = {
    customer_id: paymentData.customer_id,
    wallet_id: paymentData.wallet_id,
    biller_id: paymentData.biller_id,
    biller_account_ref: paymentData.biller_account_ref,
    bill_amount: String(paymentData.bill_amount),
  };

  return createHash("sha256")
    .update(JSON.stringify(requestData))
    .digest("hex");
}

// Check whether this idempotency key was used before
async function checkIdempotency(client, idempotencyKey, paymentData) {
  if (!idempotencyKey) {
    throw new Error("Idempotency key is required");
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

  // This is a new request
  if (result.rows.length === 0) {
    return {
      isDuplicate: false,
      requestHash,
    };
  }

  const existingPayment = result.rows[0];

  // Same key but different payment data
  if (existingPayment.request_hash !== requestHash) {
    const error = new Error(
      "Idempotency key was already used with a different request"
    );

    error.statusCode = 409;
    throw error;
  }

  // Same key and same payment data
  return {
    isDuplicate: true,
    payment: existingPayment,
  };
}

export {
  createRequestHash,
  checkIdempotency,
};
