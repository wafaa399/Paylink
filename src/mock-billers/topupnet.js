// Mock TopUpNet biller: REST JSON, asynchronous result delivered by callback.
// It matches the contract expected by src/modules/billers/adapters/topupnet.adapter.js.
const express = require("express");
const { parseScenario, sleep } = require("./scenarios");
const { toPiasters } = require("./money");

const EGYPT_MOBILE_PATTERN = /^01[0125]\d{8}$/;

function createTopUpNetMock(options = {}) {
  const {
    callbackSecret = process.env.TOPUPNET_CALLBACK_SECRET,
    fetchImpl = global.fetch,
    callbackDelayMs = Number(process.env.MOCK_CALLBACK_DELAY_MS) || 100,
    timeoutDelayMs = Number(process.env.MOCK_TIMEOUT_DELAY_MS) || 12000
  } = options;

  const state = {
    payments: new Map(),
    timers: new Set(),
    requests: []
  };

  async function sendCallback(paymentReference, requestedStatus) {
    const record = state.payments.get(paymentReference);

    if (!record) {
      throw new Error("Mock TopUpNet payment not found");
    }

    const status = requestedStatus || (record.status === "PENDING" ? "SUCCESS" : record.status);
    record.status = status;
    record.message = status === "SUCCESS"
      ? "Top-up completed successfully"
      : "Top-up rejected by TopUpNet mock";

    if (!record.callbackUrl) {
      return { paymentReference, status, callbackSent: false };
    }

    const headers = { "Content-Type": "application/json" };

    if (callbackSecret) {
      headers["X-Callback-Secret"] = callbackSecret;
    }

    const response = await fetchImpl(record.callbackUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        paymentReference,
        status,
        message: record.message
      })
    });

    record.callbackSent = true;
    record.callbackStatusCode = response.status;

    return { paymentReference, status, callbackSent: true };
  }

  function scheduleCallback(paymentReference, status) {
    const timer = setTimeout(() => {
      state.timers.delete(timer);
      sendCallback(paymentReference, status).catch((error) => {
        console.error(`Mock TopUpNet callback failed: ${error.message}`);
      });
    }, callbackDelayMs);

    if (typeof timer.unref === "function") {
      timer.unref();
    }

    state.timers.add(timer);
  }

  const app = express();

  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "OK", service: "mock-topupnet" });
  });

  app.post("/api/topups", async (req, res) => {
    const body = req.body || {};
    const { phoneNumber, amount, paymentReference, callbackUrl } = body;

    state.requests.push({ method: "POST", path: req.path, body });

    if (
      typeof phoneNumber !== "string" ||
      !paymentReference ||
      typeof callbackUrl !== "string" ||
      !callbackUrl
    ) {
      res.status(400).json({ message: "phoneNumber, paymentReference and callbackUrl are required" });
      return;
    }

    let amountPiasters;
    try {
      amountPiasters = toPiasters(amount);
    } catch {
      res.status(400).json({ message: "Invalid top-up amount" });
      return;
    }

    if (amountPiasters <= 0) {
      res.status(400).json({ message: "Invalid top-up amount" });
      return;
    }

    const { scenario, accountReference } = parseScenario(phoneNumber);

    if (!EGYPT_MOBILE_PATTERN.test(accountReference)) {
      res.status(400).json({ message: "Invalid phone number" });
      return;
    }

    const existing = state.payments.get(paymentReference);

    if (existing && existing.response) {
      res.status(200).json(existing.response);
      return;
    }

    if (scenario === "NORESP") {
      return;
    }

    if (scenario === "FAIL" || scenario === "NOTFOUND") {
      const response = {
        status: "FAILED",
        message: "Top-up rejected by TopUpNet mock"
      };
      state.payments.set(paymentReference, {
        status: "FAILED",
        response,
        phoneNumber: accountReference,
        amount,
        paymentReference,
        callbackUrl
      });
      res.status(200).json(response);
      return;
    }

    const acceptedResponse = { status: "ACCEPTED" };
    const record = {
      status: "PENDING",
      response: acceptedResponse,
      phoneNumber: accountReference,
      amount,
      paymentReference,
      callbackUrl,
      callbackSent: false
    };
    state.payments.set(paymentReference, record);

    if (scenario === "TIMEOUT") {
      record.status = "SUCCESS";
      record.message = "Top-up completed successfully";
      await sleep(timeoutDelayMs);

      if (res.writableEnded) {
        return;
      }

      res.status(200).json(acceptedResponse);
      return;
    }

    res.status(200).json(acceptedResponse);

    if (scenario === "PENDING") {
      return;
    }

    if (scenario === "CALLBACK_FAILED") {
      scheduleCallback(paymentReference, "FAILED");
      return;
    }

    scheduleCallback(paymentReference, "SUCCESS");
  });

  app.get("/api/topups/:paymentReference", (req, res) => {
    state.requests.push({ method: "GET", path: req.path });
    const record = state.payments.get(req.params.paymentReference);

    if (!record) {
      res.status(404).json({ message: "Top-up not found" });
      return;
    }

    res.status(200).json({ status: record.status });
  });

  // Test control endpoint: triggers a callback on demand (used for PENDING scenario).
  app.post("/__mock/callbacks/:paymentReference", async (req, res) => {
    const requestedStatus = String(req.body?.status || "").toUpperCase();

    if (requestedStatus && !["SUCCESS", "FAILED"].includes(requestedStatus)) {
      res.status(400).json({ message: "status must be SUCCESS or FAILED" });
      return;
    }

    try {
      const result = await sendCallback(req.params.paymentReference, requestedStatus || undefined);
      res.status(200).json(result);
    } catch (error) {
      res.status(404).json({ message: error.message });
    }
  });

  function close() {
    for (const timer of state.timers) {
      clearTimeout(timer);
    }
    state.timers.clear();
  }

  return { app, state, sendCallback, close };
}

module.exports = {
  createTopUpNetMock
};

if (require.main === module) {
  const port = Number(process.env.PORT) || 4003;
  const { app } = createTopUpNetMock();

  app.listen(port, () => {
    console.log(`Mock TopUpNet biller listening on port ${port}`);
  });
}
