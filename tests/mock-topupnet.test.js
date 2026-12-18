const assert = require("node:assert/strict");
const { test } = require("node:test");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const request = require("supertest");
const { createTopUpNetMock } = require("../src/mock-billers/topupnet");

async function startServer(app) {
  const server = app.listen(0);
  await once(server, "listening");
  const { port } = server.address();

  return {
    server,
    url: `http://127.0.0.1:${port}`
  };
}

function createCallbackSpy() {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return { status: 200 };
  };

  return { calls, fetchImpl };
}

test("Mock TopUpNet health endpoint responds OK", async () => {
  const { app } = createTopUpNetMock();
  const response = await request(app).get("/health");

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: "OK", service: "mock-topupnet" });
});

test("Mock TopUpNet accepts a top-up and sends a success callback", async () => {
  const { calls, fetchImpl } = createCallbackSpy();
  const { app, close } = createTopUpNetMock({
    fetchImpl,
    callbackDelayMs: 5,
    callbackSecret: "callback-secret"
  });

  try {
    const accepted = await request(app)
      .post("/api/topups")
      .send({
        phoneNumber: "01012345678",
        amount: "50.00",
        paymentReference: "PL-TU-1",
        callbackUrl: "http://callback.local/hook"
      });

    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.body, { status: "ACCEPTED" });

    await delay(30);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "http://callback.local/hook");
    assert.equal(calls[0].options.headers["X-Callback-Secret"], "callback-secret");
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      paymentReference: "PL-TU-1",
      status: "SUCCESS",
      message: "Top-up completed successfully"
    });

    const status = await request(app).get("/api/topups/PL-TU-1");
    assert.deepEqual(status.body, { status: "SUCCESS" });
  } finally {
    close();
  }
});

test("Mock TopUpNet FAIL scenario returns FAILED immediately without callback", async () => {
  const { calls, fetchImpl } = createCallbackSpy();
  const { app, close } = createTopUpNetMock({ fetchImpl, callbackDelayMs: 5 });

  try {
    const response = await request(app)
      .post("/api/topups")
      .send({
        phoneNumber: "FAIL-01012345678",
        amount: "50.00",
        paymentReference: "PL-TU-FAIL",
        callbackUrl: "http://callback.local/hook"
      });

    assert.equal(response.status, 200);
    assert.equal(response.body.status, "FAILED");
    assert.match(response.body.message, /rejected/i);
    await delay(20);
    assert.equal(calls.length, 0);
  } finally {
    close();
  }
});

test("Mock TopUpNet CBFAIL scenario sends a failure callback", async () => {
  const { calls, fetchImpl } = createCallbackSpy();
  const { app, close } = createTopUpNetMock({ fetchImpl, callbackDelayMs: 5 });

  try {
    const response = await request(app)
      .post("/api/topups")
      .send({
        phoneNumber: "CBFAIL-01012345678",
        amount: "50.00",
        paymentReference: "PL-TU-CBFAIL",
        callbackUrl: "http://callback.local/hook"
      });

    assert.equal(response.body.status, "ACCEPTED");
    await delay(30);
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0].options.body).status, "FAILED");
  } finally {
    close();
  }
});

test("Mock TopUpNet PENDING scenario waits for a manual callback", async () => {
  const { calls, fetchImpl } = createCallbackSpy();
  const { app, close } = createTopUpNetMock({ fetchImpl, callbackDelayMs: 5 });

  try {
    const accepted = await request(app)
      .post("/api/topups")
      .send({
        phoneNumber: "PENDING-01012345678",
        amount: "75.00",
        paymentReference: "PL-TU-PENDING",
        callbackUrl: "http://callback.local/hook"
      });

    assert.deepEqual(accepted.body, { status: "ACCEPTED" });
    await delay(20);
    assert.equal(calls.length, 0);

    const statusBefore = await request(app).get("/api/topups/PL-TU-PENDING");
    assert.deepEqual(statusBefore.body, { status: "PENDING" });

    const triggered = await request(app)
      .post("/__mock/callbacks/PL-TU-PENDING")
      .send({ status: "SUCCESS" });

    assert.equal(triggered.status, 200);
    assert.equal(triggered.body.callbackSent, true);
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0].options.body).status, "SUCCESS");

    const statusAfter = await request(app).get("/api/topups/PL-TU-PENDING");
    assert.deepEqual(statusAfter.body, { status: "SUCCESS" });
  } finally {
    close();
  }
});

test("Mock TopUpNet validates phone number and amount", async () => {
  const { app } = createTopUpNetMock();
  const badPhone = await request(app)
    .post("/api/topups")
    .send({
      phoneNumber: "12345",
      amount: "50.00",
      paymentReference: "PL-TU-BAD-PHONE",
      callbackUrl: "http://callback.local/hook"
    });
  const badAmount = await request(app)
    .post("/api/topups")
    .send({
      phoneNumber: "01012345678",
      amount: "0",
      paymentReference: "PL-TU-BAD-AMOUNT",
      callbackUrl: "http://callback.local/hook"
    });

  assert.equal(badPhone.status, 400);
  assert.equal(badAmount.status, 400);
});

test("Mock TopUpNet TIMEOUT delays the response and records SUCCESS", async () => {
  const { fetchImpl } = createCallbackSpy();
  const { app, state, close } = createTopUpNetMock({ fetchImpl, timeoutDelayMs: 120 });
  const { server, url } = await startServer(app);

  try {
    const startedAt = Date.now();
    const response = await fetch(`${url}/api/topups`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phoneNumber: "TIMEOUT-01012345678",
        amount: "50.00",
        paymentReference: "PL-TU-TIMEOUT",
        callbackUrl: "http://callback.local/hook"
      })
    });
    const body = await response.json();
    const elapsed = Date.now() - startedAt;

    assert.deepEqual(body, { status: "ACCEPTED" });
    assert.ok(elapsed >= 100, `expected delayed response, got ${elapsed}ms`);
    assert.equal(state.payments.get("PL-TU-TIMEOUT").status, "SUCCESS");

    const status = await request(app).get("/api/topups/PL-TU-TIMEOUT");
    assert.deepEqual(status.body, { status: "SUCCESS" });
  } finally {
    close();
    server.closeAllConnections();
    server.close();
  }
});

test("Mock TopUpNet NORESP never answers", async () => {
  const { fetchImpl } = createCallbackSpy();
  const { app, close } = createTopUpNetMock({ fetchImpl });
  const { server, url } = await startServer(app);

  try {
    await assert.rejects(
      fetch(`${url}/api/topups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phoneNumber: "NORESP-01012345678",
          amount: "50.00",
          paymentReference: "PL-TU-NORESP",
          callbackUrl: "http://callback.local/hook"
        }),
        signal: AbortSignal.timeout(30)
      })
    );
  } finally {
    close();
    server.closeAllConnections();
    server.close();
  }
});
