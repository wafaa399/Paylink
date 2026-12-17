// State pattern: each state knows which states may follow it (brief, section 2.5).
class PaymentState {
  constructor(name, next = []) {
    this.name = name;
    this.next = Object.freeze(next);
  }

  canTransitionTo(status) {
    return this.next.includes(status);
  }

  transitionTo(status) {
    if (!this.canTransitionTo(status)) {
      throw new Error(`Invalid payment transition: ${this.name} -> ${status}`);
    }
    return status;
  }
}

class InitiatedState extends PaymentState {
  constructor() { super("INITIATED", ["FUNDS_HELD", "REJECTED"]); }
}
class FundsHeldState extends PaymentState {
  constructor() { super("FUNDS_HELD", ["SENT_TO_BILLER"]); }
}
class SentToBillerState extends PaymentState {
  constructor() { super("SENT_TO_BILLER", ["COMPLETED", "FAILED", "UNKNOWN"]); }
}
class UnknownState extends PaymentState {
  constructor() { super("UNKNOWN", ["COMPLETED", "FAILED"]); }
}
class FailedState extends PaymentState {
  constructor() { super("FAILED", ["REFUNDED"]); }
}
class CompletedState extends PaymentState {
  constructor() { super("COMPLETED"); }
}
class RejectedState extends PaymentState {
  constructor() { super("REJECTED"); }
}
class RefundedState extends PaymentState {
  constructor() { super("REFUNDED"); }
}

const STATES = new Map(
  [
    new InitiatedState(), new FundsHeldState(), new SentToBillerState(),
    new UnknownState(), new FailedState(), new CompletedState(),
    new RejectedState(), new RefundedState(),
  ].map((state) => [state.name, state]),
);

const PAYMENT_STATES = Object.freeze(
  Object.fromEntries([...STATES.keys()].map((name) => [name, name])),
);

const ALLOWED_TRANSITIONS = Object.freeze(
  Object.fromEntries([...STATES.values()].map((s) => [s.name, s.next])),
);

function getState(status) {
  const state = STATES.get(status);
  if (!state) {
    throw new Error(`Unknown payment status: ${status}`);
  }
  return state;
}

function canTransition(currentStatus, newStatus) {
  return STATES.has(currentStatus) && getState(currentStatus).canTransitionTo(newStatus);
}

function transitionPayment(currentStatus, newStatus) {
  return getState(currentStatus).transitionTo(newStatus);
}

module.exports = {
  PAYMENT_STATES,
  ALLOWED_TRANSITIONS,
  getState,
  canTransition,
  transitionPayment,
};
