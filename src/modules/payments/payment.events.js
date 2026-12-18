// Publishes payment results on the event bus so Notifications can run in the worker.
// It keeps the notifier port that Payment Processing already uses: notify(event, payment).
// If the broker is unreachable the notification is sent directly, so nothing is lost.
const { EVENT_TYPES } = require("../events/event.types");

const EVENT_BY_RESULT = {
  COMPLETED: EVENT_TYPES.PAYMENT_COMPLETED,
  FAILED: EVENT_TYPES.PAYMENT_FAILED,
};

// Only the fields the consumers need; the row is not sent as it is.
function toEventPayment(payment) {
  return {
    payment_id: payment.payment_id,
    payment_reference: payment.payment_reference,
    customer_id: payment.customer_id,
    wallet_id: payment.wallet_id,
    biller_id: payment.biller_id,
    status: payment.status,
    bill_amount: payment.bill_amount,
    fee_amount: payment.fee_amount,
    total_amount: payment.total_amount,
    failure_reason: payment.failure_reason || null,
  };
}

function createEventNotifier({ bus, fallback, logger = console }) {
  if (!bus || typeof bus.publish !== "function") {
    throw new Error("An event bus with publish() is required");
  }

  async function notify(event, payment) {
    const type = EVENT_BY_RESULT[String(event).toUpperCase()];
    if (!type) {
      throw new Error(`Unsupported payment event: ${event}`);
    }

    try {
      await bus.publish(type, { payment: toEventPayment(payment) });
    } catch (error) {
      logger.warn(`Event publish failed for ${payment.payment_reference}: ${error.message}`);
      if (!fallback) {
        throw error;
      }
      await fallback.notify(event, payment);
    }
  }

  return { notify };
}
module.exports = {
  createEventNotifier,
  toEventPayment,
};