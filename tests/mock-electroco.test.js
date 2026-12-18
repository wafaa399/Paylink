const assert = require("node:assert/strict");
const { test } = require("node:test");
const { once } = require("node:events");
const { createHmac } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const request = require("supertest");
const { createElectroCoMock } = require("../src/mock-billers/electroco");

async function startServer(app) {
  const server = app.listen(0);
  await once(server, "listening");
  const { port } = server.address();

  return {
    server,
    url: `http://127.0.0.1:${port}`
  };
}

function sign(secret, timestamp, path, body) {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${path}.${body}`)
    .digest("hex");
}

test("Mock ElectroCo health endpoint responds OK", async () => {
  const { app } = createElectroCoMock();
  const response = await request(app).get("/health");

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: "OK", service: "mock-electroco" });
});

test("Mock ElectroCo v1 inquiry returns a bill for a known meter", async () => {
  const { app } = createElectroCoMock();
  const response = await request(app)
    .post("/api/bills/inquiry")
    .send({ meterNumber: "E-1001" });

  assert.equal(response.status, 200);
  assert.equal(response.body.amountDue, "350.00");
  assert.equal(response.body.currency, "EGP");
  assert.equal(response.body.billReference, "EC-2026-1001");
});

test("Mock ElectroCo inquiry rejects unknown or NOTFOUND meters", async () => {
  const { app } = createElectroCoMock();
  const unknown = await request(app)
    .post("/api/bills/inquiry")
    .send({ meterNumber: "E-9999" });
  const notFound = await request(app)
    .post("/api/bills/inquiry")
    .send({ meterNumber: "NOTFOUND-E-1001" });

  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.message, "Bill not found");
  assert.equal(notFound.status, 404);
});

test("Mock ElectroCo v1 payment is paid once and status can be queried", async () => {
  const { app, state } = createElectroCoMock();
  const body = {
    meterNumber: "E-1002",
    amount: 125.75,
    paymentReference: "PL-EC-1"
  };

  const first = await request(app).post("/api/bills/payment").send(body);
  const second = await request(app).post("/api/bills/payment").send(body);
  const status = await request(app).get("/api/bills/payment/PL-EC-1");

  assert.equal(first.status, 200);
  assert.equal(first.body.status, "PAID");
  assert.equal(typeof first.body.transactionId, "string");
  assert.deepEqual(second.body, first.body);
  assert.equal(status.body.status, "PAID");
  assert.equal(state.payments.size, 1);
});

test("Mock ElectroCo returns a clear FAILED response for FAIL scenario", async () => {
  const { app } = createElectroCoMock();
  const response = await request(app)
    .post("/api/bills/payment")
    .send({
      meterNumber: "FAIL-E-1001",
      amount: 350,
      paymentReference: "PL-EC-FAIL"
    });
  const status = await request(app).get("/api/bills/payment/PL-EC-FAIL");

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "FAILED");
  assert.match(response.body.message, /rejected/i);
  assert.equal(status.body.status, "FAILED");
});

test("Mock ElectroCo v2 requires a valid signature and uses piasters", async () => {
  const secret = "test-secret";
  const { app } = createElectroCoMock({ secret });
  const inquiryBody = JSON.stringify({ meter_id: "E-1001" });
  const timestamp = new Date().toISOString();
  const path = "/api/bills/inquiry";
  const signature = sign(secret, timestamp, path, inquiryBody);

  const ok = await request(app)
    .post(path)
    .set("Content-Type", "application/json")
    .set("X-Timestamp", timestamp)
    .set("X-Signature", signature)
    .send(inquiryBody);

  assert.equal(ok.status, 200);
  assert.equal(ok.body.amount_due_piasters, 35000);

  const bad = await request(app)
    .post(path)
    .set("Content-Type", "application/json")
    .set("X-Timestamp", timestamp)
    .set("X-Signature", "0".repeat(64))
    .send(inquiryBody);

  assert.equal(bad.status, 401);

  const paymentBody = JSON.stringify({
    meter_id: "E-1001",
    amount_piasters: 35000,
    client_reference: "PL-EC-V2"
  });
  const paymentPath = "/api/bills/payment";
  const paymentSignature = sign(secret, timestamp, paymentPath, paymentBody);

  const payment = await request(app)
    .post(paymentPath)
    .set("Content-Type", "application/json")
    .set("X-Timestamp", timestamp)
    .set("X-Signature", paymentSignature)
    .send(paymentBody);

  assert.equal(payment.status, 200);
  assert.equal(payment.body.status, "PAID");
});

test("Mock ElectroCo TIMEOUT delays the response beyond a client timeout", async () => {
  const { app } = createElectroCoMock({ timeoutDelayMs: 80 });
  const { server, url } = await startServer(app);

  try {
    await assert.rejects(
      fetch(`${url}/api/bills/inquiry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meterNumber: "TIMEOUT-E-1001" }),
        signal: AbortSignal.timeout(25)
      })
    );
    await delay(100);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("Mock ElectroCo TIMEOUT payment still records PAID for later status checks", async () => {
  const { app } = createElectroCoMock({ timeoutDelayMs: 60 });
  const { server, url } = await startServer(app);

  try {
    await assert.rejects(
      fetch(`${url}/api/bills/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meterNumber: "TIMEOUT-E-1001",
          amount: 350,
          paymentReference: "PL-EC-TIMEOUT"
        }),
        signal: AbortSignal.timeout(20)
      })
    );

    const status = await request(app).get("/api/bills/payment/PL-EC-TIMEOUT");
    assert.equal(status.body.status, "PAID");
    await delay(80);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("Mock ElectroCo NORESP never answers", async () => {
  const { app } = createElectroCoMock();
  const { server, url } = await startServer(app);

  try {
    await assert.rejects(
      fetch(`${url}/api/bills/inquiry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meterNumber: "NORESP-E-1001" }),
        signal: AbortSignal.timeout(30)
      })
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
