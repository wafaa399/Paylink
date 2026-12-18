// Mock ElectroCo biller: REST JSON v1 and v2 (piasters + HMAC signature).
// It matches the contract expected by src/modules/billers/adapters/electroco*.adapter.js.
const express = require("express");
const { createHmac, randomUUID, timingSafeEqual } = require("node:crypto");
const { parseScenario, sleep } = require("./scenarios");
const { findElectroCoAccount } = require("./fixtures");
const { toPiasters, fromPiasters } = require("./money");

function createElectroCoMock(options = {}) {
  const {
    secret = process.env.ELECTROCO_SECRET,
    timeoutDelayMs = Number(process.env.MOCK_TIMEOUT_DELAY_MS) || 12000
  } = options;

  const state = {
    payments: new Map(),
    requests: []
  };

  const app = express();

  app.use(express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString("utf8");
    }
  }));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "OK", service: "mock-electroco" });
  });

  function isV2Request(req) {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    return (
      Object.hasOwn(body, "meter_id") ||
      Object.hasOwn(body, "amount_piasters") ||
      Object.hasOwn(body, "client_reference") ||
      req.get("X-Timestamp") !== undefined ||
      req.get("X-Signature") !== undefined
    );
  }

  function hasValidSignature(req) {
    if (!secret || !isV2Request(req)) {
      return true;
    }

    const timestamp = req.get("X-Timestamp");
    const signature = req.get("X-Signature");

    if (!timestamp || !signature) {
      return false;
    }

    const path = new URL(req.originalUrl, "http://mock.local").pathname;
    const expected = createHmac("sha256", secret)
      .update(`${timestamp}.${path}.${req.rawBody || ""}`)
      .digest("hex");

    const givenBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);

    return (
      givenBuffer.length === expectedBuffer.length &&
      timingSafeEqual(givenBuffer, expectedBuffer)
    );
  }

  app.use("/api/bills", (req, res, next) => {
    state.requests.push({
      method: req.method,
      path: req.originalUrl,
      body: req.body
    });

    if (!hasValidSignature(req)) {
      res.status(401).json({ message: "Invalid ElectroCo signature" });
      return;
    }

    next();
  });

  app.post("/api/bills/inquiry", async (req, res) => {
    const body = req.body || {};
    const v2 = Object.hasOwn(body, "meter_id");
    const rawReference = v2 ? body.meter_id : body.meterNumber;

    if (typeof rawReference !== "string" || !rawReference.trim()) {
      res.status(400).json({ message: "meterNumber is required" });
      return;
    }

    const { scenario, accountReference } = parseScenario(rawReference);

    if (scenario === "NORESP") {
      return;
    }

    if (scenario === "NOTFOUND") {
      res.status(404).json({ message: "Bill not found" });
      return;
    }

    const account = findElectroCoAccount(accountReference);

    if (!account) {
      res.status(404).json({ message: "Bill not found" });
      return;
    }

    if (scenario === "TIMEOUT") {
      await sleep(timeoutDelayMs);
    }

    if (res.writableEnded) {
      return;
    }

    if (v2) {
      res.status(200).json({
        amount_due_piasters: toPiasters(account.amountDue),
        currency: "EGP",
        billReference: account.billReference
      });
      return;
    }

    res.status(200).json({
      amountDue: account.amountDue,
      currency: "EGP",
      billReference: account.billReference
    });
  });

  app.post("/api/bills/payment", async (req, res) => {
    const body = req.body || {};
    const v2 = Object.hasOwn(body, "meter_id") || Object.hasOwn(body, "amount_piasters");
    const rawReference = v2 ? body.meter_id : body.meterNumber;
    const paymentReference = v2 ? body.client_reference : body.paymentReference;

    if (typeof rawReference !== "string" || !rawReference.trim() || !paymentReference) {
      res.status(400).json({ message: "meterNumber and paymentReference are required" });
      return;
    }

    let amount;
    try {
      amount = v2
        ? fromPiasters(Number(body.amount_piasters))
        : fromPiasters(toPiasters(body.amount));
    } catch {
      res.status(400).json({ message: "Invalid payment amount" });
      return;
    }

    if (toPiasters(amount) <= 0) {
      res.status(400).json({ message: "Invalid payment amount" });
      return;
    }

    const { scenario, accountReference } = parseScenario(rawReference);
    const existing = state.payments.get(paymentReference);

    if (existing) {
      res.status(200).json(existing.response);
      return;
    }

    if (scenario === "NORESP") {
      return;
    }

    if (scenario === "NOTFOUND") {
      res.status(404).json({ message: "Bill not found" });
      return;
    }

    const account = findElectroCoAccount(accountReference);

    if (!account) {
      res.status(404).json({ message: "Bill not found" });
      return;
    }

    if (scenario === "FAIL") {
      const response = {
        status: "FAILED",
        message: "Payment rejected by ElectroCo mock"
      };
      state.payments.set(paymentReference, { status: "FAILED", response });
      res.status(200).json(response);
      return;
    }

    const transactionId = `EC-TXN-${randomUUID().slice(0, 8).toUpperCase()}`;
    const response = {
      status: "PAID",
      transactionId,
      amount,
      billReference: account.billReference
    };
    state.payments.set(paymentReference, { status: "PAID", transactionId, response });

    if (scenario === "TIMEOUT") {
      await sleep(timeoutDelayMs);
    }

    if (res.writableEnded) {
      return;
    }

    res.status(200).json(response);
  });

  app.get("/api/bills/payment/:paymentReference", (req, res) => {
    const record = state.payments.get(req.params.paymentReference);

    if (!record) {
      res.status(200).json({ status: "PENDING" });
      return;
    }

    if (record.status === "PAID") {
      res.status(200).json({ status: "PAID", transactionId: record.transactionId });
      return;
    }

    res.status(200).json({ status: "FAILED", message: record.response.message });
  });

  return { app, state };
}

module.exports = {
  createElectroCoMock
};

if (require.main === module) {
  const port = Number(process.env.PORT) || 4001;
  const { app } = createElectroCoMock();

  app.listen(port, () => {
    console.log(`Mock ElectroCo biller listening on port ${port}`);
  });
}
