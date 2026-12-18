const assert = require("node:assert/strict");
const { test } = require("node:test");
const { once } = require("node:events");
const request = require("supertest");
const { createAquaCoMock } = require("../src/mock-billers/aquaco");

async function startServer(app) {
  const server = app.listen(0);
  await once(server, "listening");
  const { port } = server.address();

  return {
    server,
    url: `http://127.0.0.1:${port}`
  };
}

function soap(operation, fields) {
  const inner = Object.entries(fields)
    .map(([name, value]) => `<${name}>${value}</${name}>`)
    .join("");

  return `<Envelope><Body><${operation}>${inner}</${operation}></Body></Envelope>`;
}

function postSoap(app) {
  return (body, operation) => request(app)
    .post("/soap")
    .set("Content-Type", "text/xml")
    .set("SOAPAction", operation)
    .send(body);
}

test("Mock AquaCo health endpoint responds OK", async () => {
  const { app } = createAquaCoMock();
  const response = await request(app).get("/health");

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: "OK", service: "mock-aquaco" });
});

test("Mock AquaCo GetBill returns XML with due amount and bill number", async () => {
  const { app } = createAquaCoMock();
  const response = await postSoap(app)(soap("GetBill", { CustomerNo: "W-2001" }), "GetBill");

  assert.equal(response.status, 200);
  assert.match(response.text, /<DueAmount>180\.00<\/DueAmount>/);
  assert.match(response.text, /<BillNo>AQ-2026-2001<\/BillNo>/);
});

test("Mock AquaCo GetBill returns SOAP ErrorCode for unknown account", async () => {
  const { app } = createAquaCoMock();
  const response = await postSoap(app)(soap("GetBill", { CustomerNo: "W-9999" }), "GetBill");

  assert.equal(response.status, 500);
  assert.match(response.text, /<ErrorCode>ACCOUNT_NOT_FOUND<\/ErrorCode>/);
});

test("Mock AquaCo PayBill succeeds and GetPaymentStatus reports PAID", async () => {
  const { app } = createAquaCoMock();
  const pay = await postSoap(app)(
    soap("PayBill", { CustomerNo: "W-2001", PaidAmount: "180.00", RequestId: "PL-AQ-1" }),
    "PayBill"
  );
  const status = await postSoap(app)(
    soap("GetPaymentStatus", { RequestId: "PL-AQ-1" }),
    "GetPaymentStatus"
  );

  assert.equal(pay.status, 200);
  assert.match(pay.text, /<Result>PAID<\/Result>/);
  assert.match(pay.text, /<ReceiptNo>AQ-RCPT-[A-Z0-9]+<\/ReceiptNo>/);
  assert.match(status.text, /<Result>PAID<\/Result>/);
});

test("Mock AquaCo PayBill refuses an amount above the bill", async () => {
  const { app } = createAquaCoMock();
  const pay = await postSoap(app)(
    soap("PayBill", { CustomerNo: "W-2001", PaidAmount: "181.00", RequestId: "PL-AQ-2" }),
    "PayBill"
  );
  const status = await postSoap(app)(
    soap("GetPaymentStatus", { RequestId: "PL-AQ-2" }),
    "GetPaymentStatus"
  );

  assert.equal(pay.status, 500);
  assert.match(pay.text, /<ErrorCode>AMOUNT_EXCEEDS_BILL<\/ErrorCode>/);
  assert.match(status.text, /<Result>REFUSED<\/Result>/);
});

test("Mock AquaCo PayBill returns AMOUNT_EXCEEDS_BILL for FAIL scenario", async () => {
  const { app } = createAquaCoMock();
  const pay = await postSoap(app)(
    soap("PayBill", { CustomerNo: "FAIL-W-2001", PaidAmount: "10.00", RequestId: "PL-AQ-FAIL" }),
    "PayBill"
  );

  assert.equal(pay.status, 500);
  assert.match(pay.text, /<ErrorCode>AMOUNT_EXCEEDS_BILL<\/ErrorCode>/);
});

test("Mock AquaCo TIMEOUT delays the response and still records PAID", async () => {
  const { app, state } = createAquaCoMock({ timeoutDelayMs: 120 });
  const { server, url } = await startServer(app);

  try {
    const startedAt = Date.now();
    const response = await fetch(`${url}/soap`, {
      method: "POST",
      headers: { "Content-Type": "text/xml", SOAPAction: "PayBill" },
      body: soap("PayBill", { CustomerNo: "TIMEOUT-W-2001", PaidAmount: "180.00", RequestId: "PL-AQ-TIMEOUT" })
    });
    const text = await response.text();
    const elapsed = Date.now() - startedAt;

    assert.match(text, /<Result>PAID<\/Result>/);
    assert.ok(elapsed >= 100, `expected delayed response, got ${elapsed}ms`);

    const status = await postSoap(app)(
      soap("GetPaymentStatus", { RequestId: "PL-AQ-TIMEOUT" }),
      "GetPaymentStatus"
    );
    assert.match(status.text, /<Result>PAID<\/Result>/);
    assert.equal(state.payments.get("PL-AQ-TIMEOUT").status, "PAID");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("Mock AquaCo NORESP never answers", async () => {
  const { app } = createAquaCoMock();
  const { server, url } = await startServer(app);

  try {
    await assert.rejects(
      fetch(`${url}/soap`, {
        method: "POST",
        headers: { "Content-Type": "text/xml", SOAPAction: "GetBill" },
        body: soap("GetBill", { CustomerNo: "NORESP-W-2001" }),
        signal: AbortSignal.timeout(30)
      })
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
