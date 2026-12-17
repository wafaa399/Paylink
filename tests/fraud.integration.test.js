const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createApp = require("../src/app");
const { signToken } = require("../src/modules/auth/token");
const { createFraudRepository } = require("../src/modules/fraud/fraud.repository");
const createFraudService = require("../src/modules/fraud/fraud.service");
const { getCairoDayBounds } = require("../src/modules/fraud/time");

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);

const fraudRepository = createFraudRepository(pool);
const fraudService = createFraudService(fraudRepository);

function authHeader(customerId) {
  return `Bearer ${signToken({ sub: customerId })}`;
}

async function createCustomer(verificationLevel = "BASIC") {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type, verification_level)
     VALUES ($1, 'CUSTOMER', $2)
     RETURNING customer_id`,
    ["Fraud Integration Test", verificationLevel],
  );
  const customerId = customerResult.rows[0].customer_id;
  const walletResult = await pool.query(
    "INSERT INTO wallet (customer_id) VALUES ($1) RETURNING wallet_id",
    [customerId],
  );

  return { customerId, walletId: walletResult.rows[0].wallet_id };
}

async function billerIdByName(name) {
  const result = await pool.query(
    "SELECT biller_id FROM biller WHERE name = $1",
    [name],
  );

  return result.rows[0].biller_id;
}

async function insertPayment({
  customerId,
  walletId,
  billerId,
  amount,
  status = "FUNDS_HELD",
  createdAt = null,
}) {
  const suffix = randomUUID().slice(0, 12);
  const result = await pool.query(
    `INSERT INTO payment (
       payment_reference, idempotency_key, request_hash,
       customer_id, wallet_id, biller_id, biller_account_ref,
       bill_amount, fee_amount, total_amount, commission_amount,
       status, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, '123456789', $7, 0, $7, 0, $8,
             COALESCE($9::TIMESTAMPTZ, NOW()))
     RETURNING payment_id`,
    [
      `PAY-${suffix}`,
      `pay-${suffix}`,
      `hash-${suffix}`,
      customerId,
      walletId,
      billerId,
      amount,
      status,
      createdAt,
    ],
  );

  return result.rows[0].payment_id;
}

it("enforces single-payment minimum and maximum limits", async () => {
  const verified = await createCustomer("VERIFIED");
  const electroCo = await billerIdByName("ElectroCo");

  const tooSmall = await fraudService.checkPayment({
    customerId: verified.customerId,
    amount: "4.99",
    billerId: electroCo,
  });
  assert.equal(tooSmall.allowed, false);
  assert.equal(tooSmall.code, "MINIMUM_AMOUNT");

  const atMaximum = await fraudService.checkPayment({
    customerId: verified.customerId,
    amount: "10000.00",
    billerId: electroCo,
  });
  assert.equal(atMaximum.allowed, true);

  const aboveMaximum = await fraudService.checkPayment({
    customerId: verified.customerId,
    amount: "10000.01",
    billerId: electroCo,
  });
  assert.equal(aboveMaximum.allowed, false);
  assert.equal(aboveMaximum.code, "SINGLE_PAYMENT_LIMIT");
  assert.equal(
    aboveMaximum.reason,
    "Single-payment limit of 10000.00 EGP exceeded",
  );
});

it("Basic customers have a 5,000 EGP daily limit", async () => {
  const basic = await createCustomer("BASIC");
  const electroCo = await billerIdByName("ElectroCo");

  await insertPayment({
    customerId: basic.customerId,
    walletId: basic.walletId,
    billerId: electroCo,
    amount: "4900.00",
  });

  const fits = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "100.00",
    billerId: electroCo,
  });
  assert.equal(fits.allowed, true);

  const exceeded = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "100.01",
    billerId: electroCo,
  });
  assert.equal(exceeded.allowed, false);
  assert.equal(exceeded.code, "DAILY_LIMIT");
  assert.equal(exceeded.reason, "Daily limit of 5000.00 EGP exceeded");
});

it("Verified customers have a 30,000 EGP daily limit", async () => {
  const verified = await createCustomer("VERIFIED");
  const electroCo = await billerIdByName("ElectroCo");

  for (const amount of ["10000.00", "10000.00", "5000.00"]) {
    await insertPayment({
      customerId: verified.customerId,
      walletId: verified.walletId,
      billerId: electroCo,
      amount,
      status: "COMPLETED",
    });
  }

  const fits = await fraudService.checkPayment({
    customerId: verified.customerId,
    amount: "5000.00",
    billerId: electroCo,
  });
  assert.equal(fits.allowed, true);

  const exceeded = await fraudService.checkPayment({
    customerId: verified.customerId,
    amount: "5000.01",
    billerId: electroCo,
  });
  assert.equal(exceeded.allowed, false);
  assert.equal(exceeded.code, "DAILY_LIMIT");
  assert.equal(exceeded.reason, "Daily limit of 30000.00 EGP exceeded");
});

it("daily limit counts only held and completed payments and resets at Cairo midnight", async () => {
  const basic = await createCustomer("BASIC");
  const electroCo = await billerIdByName("ElectroCo");
  const now = new Date();
  const { dayStart } = getCairoDayBounds(now);

  await insertPayment({
    customerId: basic.customerId,
    walletId: basic.walletId,
    billerId: electroCo,
    amount: "5000.00",
    status: "REJECTED",
  });
  await insertPayment({
    customerId: basic.customerId,
    walletId: basic.walletId,
    billerId: electroCo,
    amount: "5000.00",
    status: "COMPLETED",
    createdAt: new Date(dayStart.getTime() - 60 * 60 * 1000),
  });

  const allowed = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "5000.00",
    billerId: electroCo,
    at: now,
  });
  assert.equal(allowed.allowed, true);
});

it("blocked account handler rejects blocked status", async () => {
  const basic = await createCustomer("BASIC");

  await pool.query(
    "UPDATE customer SET account_status = 'BLOCKED' WHERE customer_id = $1",
    [basic.customerId],
  );

  const result = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "100.00",
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, "ACCOUNT_BLOCKED");
  assert.equal(result.reason, "Account is blocked");
});

it("velocity rule allows the fifth payment, blocks the sixth for 10 minutes, then allows again", async () => {
  const basic = await createCustomer("BASIC");
  const electroCo = await billerIdByName("ElectroCo");

  for (let index = 0; index < 4; index += 1) {
    await insertPayment({
      customerId: basic.customerId,
      walletId: basic.walletId,
      billerId: electroCo,
      amount: "10.00",
    });
  }

  const fifth = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "10.00",
    billerId: electroCo,
  });
  assert.equal(fifth.allowed, true);

  await insertPayment({
    customerId: basic.customerId,
    walletId: basic.walletId,
    billerId: electroCo,
    amount: "10.00",
  });

  const blockTime = new Date(Date.now() + 1000);
  const sixth = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "10.00",
    billerId: electroCo,
    at: blockTime,
  });
  assert.equal(sixth.allowed, false);
  assert.equal(sixth.code, "VELOCITY_BLOCKED");
  assert.equal(
    sixth.reason,
    "Too many payments in 60 seconds. Account blocked for 10 minutes",
  );

  const persisted = await pool.query(
    "SELECT blocked_until FROM customer WHERE customer_id = $1",
    [basic.customerId],
  );
  const blockedUntil = new Date(persisted.rows[0].blocked_until);
  assert.ok(
    blockedUntil.getTime() >= blockTime.getTime() + 9 * 60 * 1000 &&
      blockedUntil.getTime() <= blockTime.getTime() + 11 * 60 * 1000,
  );

  const duringBlock = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "10.00",
    billerId: electroCo,
    at: new Date(blockTime.getTime() + 5 * 60 * 1000),
  });
  assert.equal(duringBlock.allowed, false);
  assert.equal(duringBlock.code, "ACCOUNT_TEMPORARILY_BLOCKED");
  assert.equal(duringBlock.reason, "Account is temporarily blocked");

  const afterBlock = await fraudService.checkPayment({
    customerId: basic.customerId,
    amount: "10.00",
    billerId: electroCo,
    at: new Date(blockTime.getTime() + 11 * 60 * 1000),
  });
  assert.equal(afterBlock.allowed, true);

  const cleared = await pool.query(
    "SELECT blocked_until FROM customer WHERE customer_id = $1",
    [basic.customerId],
  );
  assert.equal(cleared.rows[0].blocked_until, null);
});

it("fraud check endpoint runs the chain for the authenticated customer", async () => {
  const basic = await createCustomer("BASIC");
  const electroCo = await billerIdByName("ElectroCo");
  const app = createApp(pool);

  const rejected = await request(app)
    .post("/api/fraud/check")
    .set("Authorization", authHeader(basic.customerId))
    .send({ amount: "3.00", billerId: electroCo });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.allowed, false);
  assert.equal(rejected.body.data.code, "MINIMUM_AMOUNT");

  const allowed = await request(app)
    .post("/api/fraud/check")
    .set("Authorization", authHeader(basic.customerId))
    .send({ amount: "300.00", billerId: electroCo });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.data.allowed, true);

  const noAuth = await request(app)
    .post("/api/fraud/check")
    .send({ amount: "300.00" });
  assert.equal(noAuth.status, 401);
});

test.after(async () => {
  await pool.end();
});
