const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createApp = require("../src/app");
const { signToken } = require("../src/modules/auth/token");

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);

function authHeader(customerId) {
  return `Bearer ${signToken({ sub: customerId })}`;
}

async function createCustomer({
  customerType = "CUSTOMER",
  withWallet = true,
} = {}) {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type, phone)
     VALUES ($1, $2, $3)
     RETURNING customer_id`,
    [
      "Top-up Integration Test",
      customerType,
      `010${String(Math.floor(Math.random() * 100000000)).padStart(8, "0")}`,
    ],
  );

  const customerId = customerResult.rows[0].customer_id;
  let walletId = null;

  if (withWallet) {
    const walletResult = await pool.query(
      `INSERT INTO wallet (customer_id)
       VALUES ($1)
       RETURNING wallet_id`,
      [customerId],
    );
    walletId = walletResult.rows[0].wallet_id;
  }

  return { customerId, walletId };
}

async function getBalance(customerId) {
  const result = await pool.query(
    `SELECT COALESCE(SUM(available_delta), 0)::NUMERIC(14, 2) AS available_balance
     FROM ledger_entry
     WHERE wallet_id = (SELECT wallet_id FROM wallet WHERE customer_id = $1)`,
    [customerId],
  );

  return result.rows[0].available_balance;
}

it("card top-up credits exactly 200.00 and creates a linked ledger entry", async () => {
  const { customerId, walletId } = await createCustomer();
  const app = createApp(pool);
  const key = randomUUID();

  const response = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({
      amount: "200.00",
      cardNumber: "4111111111111111",
      idempotencyKey: key,
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.status, "COMPLETED");
  assert.equal(response.body.data.method, "CARD");
  assert.equal(response.body.data.amount, "200.00");
  assert.equal(response.body.data.agent_id, null);
  assert.ok(response.body.data.top_up_id);
  assert.ok(response.body.data.ledger_entry_id);

  const wallet = await request(app)
    .get(`/api/wallets/${customerId}`)
    .set("Authorization", authHeader(customerId));
  assert.equal(wallet.status, 200);
  assert.equal(wallet.body.data.available_balance, "200.00");

  const entry = await pool.query(
    "SELECT * FROM ledger_entry WHERE ledger_entry_id = $1",
    [response.body.data.ledger_entry_id],
  );
  assert.equal(entry.rows[0].entry_type, "CREDIT");
  assert.equal(entry.rows[0].available_delta, "200.00");
  assert.equal(Number(entry.rows[0].top_up_id), Number(response.body.data.top_up_id));
  assert.equal(Number(entry.rows[0].wallet_id), Number(walletId));
});

it("repeating a top-up with the same key does not credit twice", async () => {
  const { customerId } = await createCustomer();
  const app = createApp(pool);
  const key = randomUUID();
  const body = {
    amount: "200.00",
    cardNumber: "4111111111111111",
    idempotencyKey: key,
  };

  const first = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send(body);
  const second = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send(body);

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(second.body.data.top_up_id, first.body.data.top_up_id);
  assert.equal(await getBalance(customerId), "200.00");

  const audit = await pool.query(
    "SELECT actor_type, customer_id FROM audit_log WHERE entity_type = 'ledger_entry' AND entity_id = $1",
    [first.body.data.ledger_entry_id],
  );
  assert.deepEqual(audit.rows, [{ actor_type: "CUSTOMER", customer_id: customerId }]);

  const conflicting = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({ ...body, amount: "250.00" });
  assert.equal(conflicting.status, 409);
  assert.equal(conflicting.body.message, "Idempotency key already used");
  assert.equal(await getBalance(customerId), "200.00");
});

it("card and agent cash top-ups require a valid idempotency key", async () => {
  const { customerId } = await createCustomer();
  const agent = await createCustomer({ customerType: "AGENT" });
  const app = createApp(pool);

  for (const [method, caller, fields] of [
    ["card", customerId, { cardNumber: "4111111111111111" }],
    ["agent-cash", agent.customerId, { customerId }],
  ]) {
    for (const idempotencyKey of [undefined, null, "  ", 42, "a".repeat(145)]) {
      const response = await request(app)
        .post(`/api/topups/${method}`)
        .set("Authorization", authHeader(caller))
        .send({ ...fields, amount: "10.00", idempotencyKey });
      assert.equal(response.status, 400);
      assert.equal(response.body.message, "Invalid idempotency key");
    }
  }

  assert.equal(await getBalance(customerId), "0.00");
});

it("concurrent agent cash top-up retries with a 144-character key credit once", async () => {
  const { customerId } = await createCustomer();
  const agent = await createCustomer({ customerType: "AGENT" });
  const app = createApp(pool);
  const idempotencyKey = randomUUID().padEnd(144, "a");
  const submit = () => request(app)
    .post("/api/topups/agent-cash")
    .set("Authorization", authHeader(agent.customerId))
    .send({ customerId, amount: "10.00", idempotencyKey });

  const [first, retry] = await Promise.all([submit(), submit()]);
  assert.equal(first.status, 201);
  assert.equal(retry.status, 201);
  assert.equal(retry.body.data.top_up_id, first.body.data.top_up_id);
  assert.equal(retry.body.data.ledger_entry_id, first.body.data.ledger_entry_id);
  assert.equal(await getBalance(customerId), "10.00");
});

it("invalid simulated card inputs leave the wallet and ledger untouched", async () => {
  const { customerId, walletId } = await createCustomer();
  const app = createApp(pool);
  const submit = (fields) => request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({ amount: "200.00", idempotencyKey: randomUUID(), ...fields });

  for (const cardNumber of [
    undefined, null, "", "   ", 4111111111111111, ["4111111111111111"],
    "411111111111111", "41111111111111111", "411111111111111a",
  ]) {
    const response = await submit({ cardNumber });
    assert.equal(response.status, 400);
    assert.equal(response.body.message, "Invalid card number");
  }

  const invalidFlag = await submit({
    cardNumber: "4111111111111111",
    simulateDecline: "true",
  });
  assert.equal(invalidFlag.status, 400);
  assert.equal(invalidFlag.body.message, "simulateDecline must be a boolean");

  const { rows } = await pool.query(
    `SELECT cached_available_balance, cached_held_balance,
            (SELECT COUNT(*)::INT FROM top_up WHERE wallet_id = $1) AS topups,
            (SELECT COUNT(*)::INT FROM ledger_entry WHERE wallet_id = $1) AS entries
     FROM wallet WHERE wallet_id = $1`,
    [walletId],
  );
  assert.deepEqual(rows[0], {
    cached_available_balance: "0.00",
    cached_held_balance: "0.00",
    topups: 0,
    entries: 0,
  });
});

it("simulated card numbers accept spaces and preserve the decline suffix", async () => {
  const { customerId } = await createCustomer();
  const app = createApp(pool);
  const submit = (cardNumber) => request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({ amount: "200.00", cardNumber, simulateDecline: false, idempotencyKey: randomUUID() });

  const declined = await submit("4111 1111 1111 0000 ");
  assert.equal(declined.status, 400);
  assert.equal(declined.body.message, "Card declined");
  const accepted = await submit("4111 1111 1111 1111");
  assert.equal(accepted.status, 201);
  assert.equal(await getBalance(customerId), "200.00");
});

it("declined, zero and negative top-ups leave the balance unchanged", async () => {
  const { customerId } = await createCustomer();
  const app = createApp(pool);

  const declined = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({
      amount: "200.00",
      cardNumber: "4111111111110000",
      idempotencyKey: randomUUID(),
    });
  assert.equal(declined.status, 400);
  assert.equal(declined.body.message, "Card declined");

  const simulated = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({
      amount: "200.00",
      simulateDecline: true,
      idempotencyKey: randomUUID(),
    });
  assert.equal(simulated.status, 400);
  assert.equal(simulated.body.message, "Card declined");

  const zero = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({ amount: "0", idempotencyKey: randomUUID() });
  assert.equal(zero.status, 400);
  assert.equal(zero.body.message, "Amount must be greater than zero");

  const negative = await request(app)
    .post("/api/topups/card")
    .set("Authorization", authHeader(customerId))
    .send({ amount: "-50.00", idempotencyKey: randomUUID() });
  assert.equal(negative.status, 400);
  assert.equal(negative.body.message, "Invalid amount");

  assert.equal(await getBalance(customerId), "0.00");

  const rows = await pool.query(
    `SELECT COUNT(*)::INT AS count
     FROM top_up
     WHERE customer_id = $1`,
    [customerId],
  );
  assert.equal(rows.rows[0].count, 0);
});

it("agent cash top-up credits the customer and links the agent with no fee", async () => {
  const agent = await createCustomer({ customerType: "AGENT" });
  const customer = await createCustomer();
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/topups/agent-cash")
    .set("Authorization", authHeader(agent.customerId))
    .send({
      customerId: customer.customerId,
      amount: "150.00",
      idempotencyKey: randomUUID(),
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.method, "AGENT_CASH");
  assert.equal(Number(response.body.data.agent_id), Number(agent.customerId));
  assert.equal(Number(response.body.data.customer_id), Number(customer.customerId));
  assert.equal(response.body.data.amount, "150.00");
  assert.equal(await getBalance(customer.customerId), "150.00");

  const unauthorized = await request(app)
    .post("/api/topups/agent-cash")
    .set("Authorization", authHeader(customer.customerId))
    .send({
      customerId: customer.customerId,
      amount: "50.00",
      idempotencyKey: randomUUID(),
    });
  assert.equal(unauthorized.status, 403);
  assert.equal(unauthorized.body.message, "Agent account is not authorized");
  assert.equal(await getBalance(customer.customerId), "150.00");
});

it("top-up endpoints require authentication", async () => {
  const app = createApp(pool);

  const card = await request(app)
    .post("/api/topups/card")
    .send({ amount: "200.00" });
  assert.equal(card.status, 401);

  const agentCash = await request(app)
    .post("/api/topups/agent-cash")
    .send({ customerId: 1, amount: "200.00" });
  assert.equal(agentCash.status, 401);
});

test.after(async () => {
  await pool.end();
});

test("card retries cannot reuse a key from an adjacent BIGINT customer", async () => {
  const createTopupService = require("../src/modules/topup/topup.service");
  const service = createTopupService({
    pool: { connect: async () => ({ query() {}, release() {} }) },
    topupRepository: {
      lockIdempotencyKey() {},
      findByIdempotencyKey() {
        return { customer_id: "9007199254740992", agent_id: null, amount: "10.00", method: "CARD" };
      },
    },
  });

  await assert.rejects(service.topUpCard({
    customerId: "9007199254740993",
    amount: "10.00",
    cardNumber: "4111111111111111",
    idempotencyKey: "retry",
  }), /Idempotency key already used/);
});
