const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createFeeService = require("../src/modules/fees/fee.service");
const createFeesRepository = require("../src/modules/fees/fees.repository");
const createApp = require("../src/app");
const { signToken } = require("../src/modules/auth/token");

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);

function authHeader(customerId) {
  return `Bearer ${signToken({ sub: customerId })}`;
}

async function billerIdByName(name) {
  const result = await pool.query(
    "SELECT biller_id FROM biller WHERE name = $1",
    [name],
  );

  return result.rows[0].biller_id;
}

async function quote(billerId, amount) {
  const app = createApp(pool);
  const response = await request(app)
    .get(`/api/fees/quote?billerId=${billerId}&amount=${amount}`)
    .set("Authorization", authHeader(1));

  return response;
}

it("electricity and water bills have a fixed 2.50 EGP fee", async () => {
  const electroCo = await billerIdByName("ElectroCo");
  const aquaCo = await billerIdByName("AquaCo");

  const electricity = await quote(electroCo, "100.00");
  assert.equal(electricity.status, 200);
  assert.equal(electricity.body.data.fee, "2.50");
  assert.equal(electricity.body.data.total, "102.50");
  assert.equal(electricity.body.data.fee_type, "FLAT");

  const water = await quote(aquaCo, "350.75");
  assert.equal(water.status, 200);
  assert.equal(water.body.data.fee, "2.50");
  assert.equal(water.body.data.total, "353.25");
});

it("mobile top-up fee is 1.5% with a minimum of 1 EGP", async () => {
  const topUpNet = await billerIdByName("TopUpNet");

  const small = await quote(topUpNet, "50.00");
  assert.equal(small.status, 200);
  assert.equal(small.body.data.fee, "1.00");

  const regular = await quote(topUpNet, "200.00");
  assert.equal(regular.status, 200);
  assert.equal(regular.body.data.fee, "3.00");
  assert.equal(regular.body.data.total, "203.00");
});

it("internet fee is 2 EGP up to 200 and 4 EGP above 200", async () => {
  const netLink = await billerIdByName("NetLink");

  const upTo200 = await quote(netLink, "200.00");
  assert.equal(upTo200.status, 200);
  assert.equal(upTo200.body.data.fee, "2.00");

  const above200 = await quote(netLink, "200.01");
  assert.equal(above200.status, 200);
  assert.equal(above200.body.data.fee, "4.00");
  assert.equal(above200.body.data.total, "204.01");
});

it("an active promotion makes the fee 0 EGP and an expired one does not", async () => {
  const electroCo = await billerIdByName("ElectroCo");
  const baseResult = await pool.query(
    `SELECT fee_config_id
     FROM fee_config
     WHERE biller_id = $1 AND fee_type = 'FLAT' AND is_active = true
     ORDER BY fee_config_id DESC
     LIMIT 1`,
    [electroCo],
  );
  const baseFeeConfigId = baseResult.rows[0].fee_config_id;

  const promoResult = await pool.query(
    `INSERT INTO fee_config (
       biller_id, fee_type, fee_value, promotion_type, base_fee_config_id,
       is_active, effective_from, effective_to
     )
     VALUES ($1, 'PROMOTIONAL', NULL, 'FREE', $2, true,
             NOW() - INTERVAL '1 hour', NOW() + INTERVAL '1 day')
     RETURNING fee_config_id`,
    [electroCo, baseFeeConfigId],
  );
  const promoId = promoResult.rows[0].fee_config_id;

  try {
    const active = await quote(electroCo, "100.00");
    assert.equal(active.status, 200);
    assert.equal(active.body.data.fee, "0.00");
    assert.equal(active.body.data.base_fee, "2.50");
    assert.equal(active.body.data.promotion_applied, true);
    assert.equal(active.body.data.commission, "0.00");

    await pool.query(
      "UPDATE fee_config SET effective_to = NOW() - INTERVAL '1 minute' WHERE fee_config_id = $1",
      [promoId],
    );

    const expired = await quote(electroCo, "100.00");
    assert.equal(expired.status, 200);
    assert.equal(expired.body.data.fee, "2.50");
    assert.equal(expired.body.data.promotion_applied, false);
  } finally {
    await pool.query("DELETE FROM fee_config WHERE fee_config_id = $1", [
      promoId,
    ]);
  }
});

it("payment quotes include the applied IDs and commission only for agents", async () => {
  const fees = createFeeService(createFeesRepository(pool));
  const billerId = await billerIdByName("AquaCo");
  const input = { billerId, billAmount: "100.00" };
  const client = await pool.connect();

  try {
    const direct = await fees.calculate(client, input);
    assert.equal(direct.fee, "2.50");
    assert.ok(direct.feeConfigId);
    assert.equal(direct.commission, "0.00");
    assert.equal(direct.commissionRateId, null);

    const agent = await fees.calculate(client, { ...input, agentId: 1 });
    assert.equal(agent.feeConfigId, direct.feeConfigId);
    assert.equal(agent.commission, "1.00");
    assert.ok(agent.commissionRateId);
  } finally {
    client.release();
  }
});

it("agent commission is 40% of the service fee", async () => {
  const electroCo = await billerIdByName("ElectroCo");
  const topUpNet = await billerIdByName("TopUpNet");

  const fixed = await quote(electroCo, "100.00");
  assert.equal(fixed.body.data.commission, "1.00");

  const percent = await quote(topUpNet, "200.00");
  assert.equal(percent.body.data.commission, "1.20");
});

it("disabled biller is rejected as unavailable and bad input is validated", async () => {
  const app = createApp(pool);
  const billerResult = await pool.query(
    `INSERT INTO biller (name, category, status)
     VALUES ($1, 'WATER', 'INACTIVE')
     RETURNING biller_id`,
    [`Disabled-${randomUUID().slice(0, 8)}`],
  );
  const billerId = billerResult.rows[0].biller_id;

  try {
    const unavailable = await quote(billerId, "100.00");
    assert.equal(unavailable.status, 409);
    assert.equal(unavailable.body.message, "Biller is unavailable");
  } finally {
    await pool.query("DELETE FROM biller WHERE biller_id = $1", [billerId]);
  }

  const badAmount = await quote(1, "abc");
  assert.equal(badAmount.status, 400);
  assert.equal(badAmount.body.message, "Invalid amount");

  const noAuth = await request(app).get("/api/fees/quote?billerId=1&amount=10");
  assert.equal(noAuth.status, 401);
});

test.after(async () => {
  await pool.end();
});

it("fee quotes check the wallet capacity after adding the fee", async () => {
  const billerId = await billerIdByName("AquaCo");

  const exact = await quote(billerId, "999999999997.49");
  assert.equal(exact.status, 200);
  assert.equal(exact.body.data.total, "999999999999.99");

  const overflow = await quote(billerId, "999999999997.50");
  assert.equal(overflow.status, 400);
  assert.equal(overflow.body.message, "Amount is too large");
});

it("a free promotion applies only to its biller from the start until the end", async () => {
  const fees = createFeeService(createFeesRepository(pool));
  const electroCo = await billerIdByName("ElectroCo");
  const aquaCo = await billerIdByName("AquaCo");
  const start = Date.now() + 60000;
  const end = start + 3600000;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const base = await fees.quote({ billerId: electroCo, amount: "100.00", client });
    await client.query(
      `INSERT INTO fee_config (
         biller_id, fee_type, promotion_type, base_fee_config_id,
         is_active, effective_from, effective_to
       ) VALUES ($1, 'PROMOTIONAL', 'FREE', $2, true, $3, $4)`,
      [electroCo, base.fee_config_id, new Date(start), new Date(end)],
    );

    for (const [billerId, time, free] of [
      [electroCo, start - 1, false],
      [electroCo, start, true],
      [electroCo, end - 1, true],
      [electroCo, end, false],
      [aquaCo, start, false],
    ]) {
      const quote = await fees.quote({
        billerId, amount: "100.00", at: new Date(time), client,
      });

      assert.equal(quote.promotion_applied, free);
      assert.equal(quote.fee, free ? "0.00" : "2.50");
      assert.equal(quote.total, free ? "100.00" : "102.50");
      assert.equal(quote.commission, free ? "0.00" : "1.00");
    }
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
