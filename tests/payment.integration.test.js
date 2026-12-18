// Payment Processing wired to the real Wallet, Fees, Fraud and Notification modules
// through src/compose-payments.js (the same function server.js uses). Needs a migrated database.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { test, after } = require("node:test");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createApp = require("../src/app");
const buildPaymentService = require("../src/compose-payments");
const createWalletModule = require("../src/modules/wallet");
const createLedgerRepository = require("../src/modules/ledger/ledger.repository");

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);
const quiet = { warn() {}, info() {}, error() {} };
const ledger = () => createLedgerRepository(pool);

after(() => pool.end());

async function fundedWallet(amount) {
  const customer = await pool.query(
    `INSERT INTO customer (full_name, customer_type) VALUES ('Integration Test', 'CUSTOMER')
     RETURNING customer_id`);
  const customerId = customer.rows[0].customer_id;
  const created = await pool.query(
    "INSERT INTO wallet (customer_id) VALUES ($1) RETURNING wallet_id", [customerId]);
  const walletId = created.rows[0].wallet_id;
  await createWalletModule(pool).money.credit({
    walletId, amount, idempotencyKey: randomUUID(),
  });
  return { customerId, walletId };
}

async function billerId(name) {
  const { rows } = await pool.query("SELECT biller_id FROM biller WHERE name = $1", [name]);
  return rows[0].biller_id;
}

const balances = (walletId) => ledger().getBalances(walletId);

function services(adapter, { eventBus } = {}) {
  return buildPaymentService(pool, {
    eventBus,
    billerFactory: { getAdapter: () => adapter },
    logger: quiet,
  });
}

it("a completed payment debits the wallet by bill plus fee and keeps one ledger trail", async () => {
  const { customerId, walletId } = await fundedWallet("1000.00");
  const payments = services({ pay: async () => ({ status: "SUCCESS" }) });

  const { payment } = await payments.pay(randomUUID(), {
    customerId, walletId, billerId: await billerId("ElectroCo"), accountRef: "E-1001", amount: "350.00",
  });

  assert.equal(payment.status, "COMPLETED");
  assert.equal(payment.fee_amount, "2.50");
  assert.deepEqual(await balances(walletId), { available_balance: "647.50", held_balance: "0.00" });
});

it("a refused payment releases the hold and the wallet is whole again", async () => {
  const { customerId, walletId } = await fundedWallet("500.00");
  const payments = services({ pay: async () => ({ status: "FAILED", reason: "Amount above bill" }) });

  const { payment } = await payments.pay(randomUUID(), {
    customerId, walletId, billerId: await billerId("AquaCo"), accountRef: "W-2001", amount: "100.00",
  });

  assert.equal(payment.status, "REFUNDED");
  assert.equal(payment.failure_reason, "Amount above bill");
  assert.deepEqual(await balances(walletId), { available_balance: "500.00", held_balance: "0.00" });
});

it("hard case 4: two payments at once, the balance covers one", async () => {
  const { customerId, walletId } = await fundedWallet("400.00");
  const payments = services({ pay: async () => ({ status: "ACCEPTED" }) });
  const electro = await billerId("ElectroCo");
  const pay = () => payments.pay(randomUUID(), {
    customerId, walletId, billerId: electro, accountRef: "E-1001", amount: "350.00",
  });

  const results = await Promise.all([pay(), pay()]);
  const statuses = results.map(({ payment }) => payment.status).sort();

  assert.deepEqual(statuses, ["REJECTED", "SENT_TO_BILLER"]);
  const after = await balances(walletId);
  assert.ok(Number(after.available_balance) >= 0, "the balance never goes negative");
  assert.deepEqual(after, { available_balance: "47.50", held_balance: "352.50" });
});

it("the completed result is published as an event, not sent directly", async () => {
  const { customerId, walletId } = await fundedWallet("1000.00");
  const published = [];
  const payments = services(
    { pay: async () => ({ status: "SUCCESS" }) },
    { eventBus: { publish: async (type, data) => published.push({ type, data }) } },
  );

  const { payment } = await payments.pay(randomUUID(), {
    customerId, walletId, billerId: await billerId("ElectroCo"), accountRef: "E-1001", amount: "100.00",
  });

  assert.equal(published.length, 1);
  assert.equal(published[0].type, "payment.completed");
  assert.equal(published[0].data.payment.payment_reference, payment.payment_reference);
  const direct = await pool.query(
    "SELECT count(*)::int AS n FROM notification WHERE payment_id = $1", [payment.payment_id]);
  assert.equal(direct.rows[0].n, 0, "Notifications are created by the worker, not by the API");
});

it("if the broker is down the payment still completes and the SMS is sent directly", async () => {
  const { customerId, walletId } = await fundedWallet("1000.00");
  const payments = services(
    { pay: async () => ({ status: "SUCCESS" }) },
    { eventBus: { publish: async () => { throw new Error("broker down"); } } },
  );

  const { payment } = await payments.pay(randomUUID(), {
    customerId, walletId, billerId: await billerId("ElectroCo"), accountRef: "E-1001", amount: "100.00",
  });

  assert.equal(payment.status, "COMPLETED");
  const direct = await pool.query(
    "SELECT count(*)::int AS n FROM notification WHERE payment_id = $1", [payment.payment_id]);
  assert.ok(direct.rows[0].n > 0);
});

it("POST /api/payments works over HTTP with the real modules", async () => {
  const { customerId, walletId } = await fundedWallet("1000.00");
  const payments = services({ pay: async () => ({ status: "SUCCESS" }) });
  const app = createApp(pool, { paymentService: payments });
  const key = randomUUID();
  const body = {
    customerId, walletId, billerId: await billerId("ElectroCo"), accountRef: "E-1001", amount: "350.00",
  };

  const first = await request(app).post("/api/payments").set("Idempotency-Key", key).send(body);
  const second = await request(app).post("/api/payments").set("Idempotency-Key", key).send(body);

  assert.equal(first.status, 201);
  assert.equal(first.body.data.status, "COMPLETED");
  assert.equal(second.status, 200);
  assert.equal(second.body.data.reference, first.body.data.reference);
  assert.deepEqual(await balances(walletId), { available_balance: "647.50", held_balance: "0.00" });
});
