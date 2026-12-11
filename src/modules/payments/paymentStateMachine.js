const PAYMENT_STATES = Object.freeze({
  INITIATED: "INITIATED",
  FUNDS_HELD: "FUNDS_HELD",
  SENT_TO_BILLER: "SENT_TO_BILLER",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  UNKNOWN: "UNKNOWN",
  REJECTED: "REJECTED",
  REFUNDED: "REFUNDED",
});

const ALLOWED_TRANSITIONS = Object.freeze({
  [PAYMENT_STATES.INITIATED]: [
    PAYMENT_STATES.FUNDS_HELD,
    PAYMENT_STATES.FAILED,
    PAYMENT_STATES.REJECTED,
  ],
  [PAYMENT_STATES.FUNDS_HELD]: [
    PAYMENT_STATES.SENT_TO_BILLER,
    PAYMENT_STATES.FAILED,
  ],
  [PAYMENT_STATES.SENT_TO_BILLER]: [
    PAYMENT_STATES.COMPLETED,
    PAYMENT_STATES.FAILED,
    PAYMENT_STATES.UNKNOWN,
    PAYMENT_STATES.REJECTED,
  ],
  [PAYMENT_STATES.UNKNOWN]: [
    PAYMENT_STATES.COMPLETED,
    PAYMENT_STATES.FAILED,
  ],
  [PAYMENT_STATES.COMPLETED]: [
    PAYMENT_STATES.REFUNDED,
  ],
  [PAYMENT_STATES.FAILED]: [],
  [PAYMENT_STATES.REJECTED]: [],
  [PAYMENT_STATES.REFUNDED]: [],
});

function canTransition(currentStatus, newStatus) {
  const allowed = ALLOWED_TRANSITIONS[currentStatus];
  if (!Array.isArray(allowed)) {
    return false;
  }
  return allowed.includes(newStatus);
}

function transitionPayment(currentStatus, newStatus) {
  if (!canTransition(currentStatus, newStatus)) {
    throw new Error(
      `Invalid payment transition: ${currentStatus} -> ${newStatus}`
    );
  }
  return newStatus;
}

module.exports = {
  PAYMENT_STATES,
  ALLOWED_TRANSITIONS,
  canTransition,
  transitionPayment,
};
