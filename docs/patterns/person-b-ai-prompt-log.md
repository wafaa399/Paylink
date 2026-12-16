AI Assistance Log – Person B
1. Adapter Pattern
Problem
Billers use JSON, XML and asynchronous callbacks, while Payment Processing needs one interface.
Code before
class BillerInterface {
  async inquire(_accountReference) {
    throw new Error("inquire() must be implemented");
  }

  async pay(_payment) {
    throw new Error("pay() must be implemented");
  }

  async checkStatus(_paymentReference) {
    throw new Error("checkStatus() must be implemented");
  }
}

module.exports = BillerInterface;
AI prompt (Claude)
"Review the existing BillerInterface and biller integration code in the PayLink Phase 2 repository. Explain how the Adapter pattern can provide a common interface for billers with different API formats and behaviours. Point out any missing cases or risks I should consider, and suggest useful checks and tests for the adapters. Please provide feedback and guidance on the existing approach rather than implementing the complete feature."

AI answer
Suggested separate adapters for ElectroCo, AquaCo and TopUpNet, all exposing the same inquire, pay and checkStatus methods to Payment Processing.
Critique
- XML is read with regular expressions, which is fragile; an XML library would be safer.
- Field names for AquaCo, TopUpNet and ElectroCo v2 are assumptions until checked against the mocks.
- ElectroCo v2 inherits from v1, so a change to v1 can affect v2.
Final code
src/modules/billers/adapters/
2. Factory Pattern
Problem
Payment Processing must get the right biller integration without knowing concrete classes.
Code before
const { ElectroCoAdapter } = require("./adapters/electroco.adapter");

class BillerFactory {
    constructor({ adapters = {}, electroCoOptions = {} } = {}) {
        this.adapters = new Map(Object.entries(adapters));
        this.electroCoOptions = electroCoOptions;
    }

    getAdapter(billerCode) {
        if (!billerCode || typeof billerCode !== "string") {
            throw new Error("Biller code is required");
        }

        const code = billerCode.toUpperCase();

        if (this.adapters.has(code)) {
            return this.adapters.get(code);
        }

        if (code === "ELECTROCO") {
            const adapter = new ElectroCoAdapter(this.electroCoOptions);

            this.adapters.set(code, adapter);

            return adapter;
        }

        throw new Error(`Unsupported biller: ${code}`);
    }
}

module.exports = BillerFactory;
AI prompt (Claude)
"Review the current BillerFactory implementation in the PayLink Phase 2 repository. Explain how its adapter selection and caching work and whether they fit the Factory pattern. Identify possible maintenance or configuration risks, and recommend improvements and tests I should consider. Please focus on reviewing the existing implementation and guiding my work rather than writing the complete feature."

AI answer
Suggested using a map of adapters with lazy creation and caching, with ElectroCo v1/v2 selected through configuration.
Critique
- The factory key is the biller name, so renaming a biller in the database breaks payments. A code column would be safer.
- Cached adapters mean configuration changes need a restart.
Final code
src/modules/billers/biller.factory.js
3. State Pattern
Problem
Allowed payment moves must follow section 2.5 exactly. The old table allowed four extra moves and blocked FAILED -> REFUNDED.
Code before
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
AI prompt (Claude)
"Review the payment state transition logic in the PayLink Phase 2 repository against the allowed transitions in Section 2.5. Help me identify any incorrect or missing transitions, explain how the State pattern could represent these rules, and suggest tests for valid and invalid state changes. Please guide my review and implementation instead of generating the entire feature."

AI answer
Suggested one class per state, with each class listing its allowed next states, while keeping the existing exported functions for compatibility.
Critique
- The eight subclasses differ only in data, so a corrected lookup table could also work. The pattern is justified by the assignment more than by behaviour.
- The real bug was wrong data, not structure; an exhaustive test of all pairs is what protects it.
- The service also writes the database separately, so it must validate the state transition before every update.
Final code
src/modules/payments/paymentStateMachine.js