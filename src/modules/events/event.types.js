const EVENT_TYPES = Object.freeze({
  PAYMENT_COMPLETED: "payment.completed",
  PAYMENT_FAILED: "payment.failed",
  SETTLEMENT_RECEIVED: "settlement.received"
});

const EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

function isValidEventType(type) {
  return typeof type === "string" && EVENT_TYPE_PATTERN.test(type);
}

module.exports = {
  EVENT_TYPES,
  isValidEventType
};
