// Hard cases 1, 2, 3 and 6 from section 2.7. Needs a migrated PostgreSQL.
require("dotenv").config();
const assert = require("node:assert/strict");
const { describe, test, after } = require("node:test");
const request = require("supertest");
const createApp = require("../src/app");
const { createFixture } = require("./helpers/paymentFixtures");
const { BillerError } = require("../src/modules/billers/adapters/electroco.adapter");

describe("payment hard cases", { skip: !process.env.DB_HOST && "no database configured" }, () => {
  const pool = process.env.DB_HOST ? require("../src/db") : null;
  after(() => pool?.end());

  test("case 1: a request sent twice at once charges once", async () => {
    let calls = 0;
    const f = await createFixture(pool, {
      adapter: { pay: async () => { calls += 1; return { status: "SUCCESS" }; } },
    });
    const key = f.key();
    const [a, b] = await Promise.all([f.service.pay(key, f.input), f.service.pay(key, f.input)]);

    assert.equal(a.payment.payment_reference, b.payment.payment_reference);
    assert.equal(calls, 1);
    assert.deepEqual(await f.balances(), { available: "647.50", held: "0.00" });
  });

  test("case 2: a timeout becomes UNKNOWN, money stays held, then 3 re-queries", async () => {
    let reference;
    let queries = 0;
    const f = await createFixture(pool, {
      adapter: {
        pay: async () => { throw new BillerError("timed out", "BILLER_TIMEOUT", true); },
        checkStatus: async (r) => {
          if (r === reference) queries += 1;
          return { status: "PENDING" };
        },
      },
    });
    const app = createApp(pool, { paymentService: f.service });
    const response = await request(app)
      .post("/api/payments").set("Idempotency-Key", f.key()).send(f.input);
    reference = response.body.data.reference;

    assert.equal(response.status, 202);
    assert.equal(response.body.data.status, "UNKNOWN");
    assert.deepEqual(await f.balances(), { available: "647.50", held: "352.50" });

    for (const minutes of [1, 5, 15, 60]) {
      f.advance(minutes);
      await f.service.processDue();
    }
    const payment = await f.service.getByReference(reference);
    assert.equal(payment.retry_count, 3);
    assert.equal(payment.next_retry_at, null);
    assert.equal(queries, 3);
  });

  test("case 3: a refusal fails the payment, releases the hold and notifies", async () => {
    const f = await createFixture(pool, {
      adapter: { pay: async () => ({ status: "FAILED", reason: "Amount above bill" }) },
    });
    const { payment } = await f.service.pay(f.key(), f.input);

    assert.ok(payment.history.some((e) => e.to_status === "FAILED"));
    assert.equal(payment.status, "REFUNDED");
    assert.equal(payment.failure_reason, "Amount above bill");
    assert.deepEqual(await f.balances(), { available: "1000.00", held: "0.00" });
    assert.deepEqual(f.notifications, ["FAILED"]);
  });

  test("case 6: a repeated success callback completes once and is logged", async () => {
    const f = await createFixture(pool, {
      billerName: "TopUpNet",
      adapter: { pay: async () => ({ status: "ACCEPTED" }) },
    });
    const app = createApp(pool, { paymentService: f.service });
    const { payment } = await f.service.pay(f.key(), f.input);
    const body = { paymentReference: payment.payment_reference, status: "success" };

    await request(app).post("/api/callbacks/topupnet").send(body).expect(200);
    await request(app).post("/api/callbacks/topupnet").send(body).expect(200);

    const saved = await f.service.getByReference(payment.payment_reference);
    assert.equal(saved.status, "COMPLETED");
    assert.ok(saved.history.at(-1).reason.startsWith("Ignored"));
    assert.deepEqual(f.notifications, ["COMPLETED"]);
    assert.deepEqual(await f.balances(), { available: "647.50", held: "0.00" });
  });
});
