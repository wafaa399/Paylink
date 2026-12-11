
const PAYMENT_STATES = {
  INITIATED: "INITIATED",
  FUNDS_HELD: "FUNDS_HELD",
  SENT_TO_BILLER: "SENT_TO_BILLER",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  UNKNOWN: "UNKNOWN",
  REJECTED: "REJECTED",
  REFUNDED: "REFUNDED",
};

const ALLOWED_TRANSITIONS = {
  INITIATED: ["FUNDS_HELD", "FAILED", "REJECTED"],

  FUNDS_HELD: ["SENT_TO_BILLER", "FAILED"],

  SENT_TO_BILLER: [
    "COMPLETED",
    "FAILED",
    "UNKNOWN",
    "REJECTED",
  ],

  UNKNOWN: ["COMPLETED", "FAILED"],

  COMPLETED: ["REFUNDED"],

  FAILED: [],
  REJECTED: [],
  REFUNDED: [],
};

function canTransition(currentStatus, newStatus) {
  const allowed = ALLOWED_TRANSITIONS[currentStatus];

  if (!allowed) {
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

export {
  PAYMENT_STATES,
  ALLOWED_TRANSITIONS,
  canTransition,
  transitionPayment,
};
