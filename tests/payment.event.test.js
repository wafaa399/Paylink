// Unit tests: payment results are published as events, with a direct fallback.
const assert = require("node:assert/strict");
const { describe, test } = require("node:test");
const { createEventNotifier, toEventPayment } = require("../src/modules/payments/payment.events");

const payment = {
  payment_id: 7,
  payment_reference: "PL-7",
  customer_id: 3,
  wallet_id: 4,
  biller_id: 1,
  status: "COMPLETED",
  bill_amount: "350.00",
  fee_amount: "2.50",
  total_amount: "352.50",
  failure_reason: null,
  biller_account_ref: "E-1001",
  idempotency_key: "secret-key",
};
const quiet = { warn() {}, info() {}, error() {} };

describe("payment event notifier", () => {
  test("COMPLETED is published as payment.completed", async () => {
    const published = [];
    const notifier = createEventNotifier({
      bus: { publish: async (type, data) => published.push({ type, data }) },
      logger: quiet,
    });

    await notifier.notify("COMPLETED", payment);

    assert.equal(published.length, 1);
    assert.equal(published[0].type, "payment.completed");
    assert.equal(published[0].data.payment.payment_reference, "PL-7");
  });

  test("FAILED is published as payment.failed with the reason", async () => {
    const published = [];
    const notifier = createEventNotifier({
      bus: { publish: async (type, data) => published.push({ type, data }) },
      logger: quiet,
    });

    await notifier.notify("FAILED", { ...payment, status: "REFUNDED", failure_reason: "Amount above bill" });

    assert.equal(published[0].type, "payment.failed");
    assert.equal(published[0].data.payment.failure_reason, "Amount above bill");
  });

  test("the event carries only the needed fields", () => {
    const sent = toEventPayment(payment);

    assert.equal(sent.total_amount, "352.50");
    assert.equal("idempotency_key" in sent, false);
    assert.equal("biller_account_ref" in sent, false);
  });

  test("a broker failure falls back to the direct notifier", async () => {
    const direct = [];
    const notifier = createEventNotifier({
      bus: { publish: async () => { throw new Error("broker down"); } },
      fallback: { notify: async (event, p) => direct.push([event, p.payment_reference]) },
      logger: quiet,
    });

    await notifier.notify("COMPLETED", payment);

    assert.deepEqual(direct, [["COMPLETED", "PL-7"]]);
  });

  test("without a fallback the broker error is raised", async () => {
    const notifier = createEventNotifier({
      bus: { publish: async () => { throw new Error("broker down"); } },
      logger: quiet,
    });

    await assert.rejects(notifier.notify("COMPLETED", payment), /broker down/);
  });

  test("an unknown event is rejected", async () => {
    const notifier = createEventNotifier({ bus: { publish: async () => {} }, logger: quiet });

    await assert.rejects(notifier.notify("REFUNDED", payment), /Unsupported payment event/);
  });

  test("a bus is required", () => {
    assert.throws(() => createEventNotifier({}), /event bus/);
  });
});
