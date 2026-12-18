const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  PAYMENT_STATES, canTransition, transitionPayment,
} = require("../src/modules/payments/paymentStateMachine");

// Exactly the table in section 2.5 of the brief.
const ALLOWED = [
  "INITIATED>FUNDS_HELD", "INITIATED>REJECTED", "FUNDS_HELD>SENT_TO_BILLER",
  "SENT_TO_BILLER>COMPLETED", "SENT_TO_BILLER>FAILED", "SENT_TO_BILLER>UNKNOWN",
  "UNKNOWN>COMPLETED", "UNKNOWN>FAILED", "FAILED>REFUNDED",
];

test("only the section 2.5 transitions are allowed", () => {
  for (const from of Object.keys(PAYMENT_STATES)) {
    for (const to of Object.keys(PAYMENT_STATES)) {
      assert.equal(canTransition(from, to), ALLOWED.includes(`${from}>${to}`), `${from}>${to}`);
    }
  }
});

test("a forbidden transition throws", () => {
  assert.throws(() => transitionPayment("COMPLETED", "REFUNDED"), /Invalid payment transition/);
});
