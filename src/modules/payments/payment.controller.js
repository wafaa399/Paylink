const { timingSafeEqual } = require("node:crypto");

const isPending = (status) => ["UNKNOWN", "SENT_TO_BILLER"].includes(status);

function toResponse(payment) {
  return {
    reference: payment.payment_reference,
    status: payment.status,
    billAmount: payment.bill_amount,
    fee: payment.fee_amount,
    total: payment.total_amount,
    failureReason: payment.failure_reason,
    message: isPending(payment.status) ? "Your payment is being processed" : undefined,
    history: payment.history,
  };
}

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function createPaymentController(service, { callbackSecret } = {}) {
  const handle = (action) => async (req, res) => {
    try {
      await action(req, res);
    } catch (error) {
      const statusCode = error.statusCode || (error.name === "BillerError" ? 502 : 500);
      if (statusCode === 500) {
        console.error(error);
      }
      res.status(statusCode).json({
        status: "error",
        message: statusCode === 500 ? "Internal server error" : error.message,
      });
    }
  };

  return {
    inquire: handle(async (req, res) => {
      res.json({ status: "success", data: await service.inquire(req.body || {}) });
    }),

    pay: handle(async (req, res) => {
      const { payment, duplicate } = await service.pay(req.get("Idempotency-Key"), req.body || {});
      const code = duplicate ? 200 : isPending(payment.status) ? 202 : 201;
      res.status(code).json({ status: "success", data: toResponse(payment) });
    }),

    get: handle(async (req, res) => {
      const payment = await service.getByReference(req.params.reference);
      res.json({ status: "success", data: toResponse(payment) });
    }),

    topUpNetCallback: handle(async (req, res) => {
      if (callbackSecret && !sameSecret(req.get("X-Callback-Secret"), callbackSecret)) {
        res.status(401).json({ status: "error", message: "Invalid callback secret" });
        return;
      }
      const { paymentReference, status, message } = req.body || {};
      const result = String(status || "").toUpperCase();
      if (!paymentReference || !["SUCCESS", "FAILED"].includes(result)) {
        res.status(400).json({ status: "error", message: "Invalid callback body" });
        return;
      }
      const payment = await service.applyResult(
        paymentReference, { status: result, reason: message }, "TopUpNet callback");
      res.json({ status: "success", data: { reference: paymentReference, status: payment.status } });
    }),
  };
}

module.exports = createPaymentController;
