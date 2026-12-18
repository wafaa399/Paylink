const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createPaymentService = require("../src/modules/payments/payment.service");
const createFeeService = require("../src/modules/fees/fee.service");
const createFeesRepository = require("../src/modules/fees/fees.repository");
const createFraudService = require("../src/modules/fraud/fraud.service");
const { createFraudRepository } = require("../src/modules/fraud/fraud.repository");
const createWalletModule = require("../src/modules/wallet");
const createPaymentRepository = require("../src/modules/payments/payment.repository");
const createApp = require("../src/app");
const createLedgerRepository = require("../src/modules/ledger/ledger.repository");
const createLedgerService = require("../src/modules/ledger/ledger.service");
const { signToken } = require("../src/modules/auth/token");

const ledgerRepository = createLedgerRepository(pool);
const ledgerService = createLedgerService(ledgerRepository);

function authHeader(customerId) {
  return `Bearer ${signToken({ sub: customerId })}`;
}

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);

async function createTestWallet(type = "CUSTOMER") {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Balance History Integration Test", type],
  );

  const customerId = customerResult.rows[0].customer_id;

  const walletResult = await pool.query(
    `INSERT INTO wallet (customer_id, cached_available_balance, cached_held_balance)
     VALUES ($1, 0, 0)
     RETURNING wallet_id`,
    [customerId],
  );

  return { customerId, walletId: walletResult.rows[0].wallet_id };
}

function createTestPayments(money, pay) {
  return createPaymentService({
    repository: createPaymentRepository(pool),
    wallet: money,
    fees: createFeeService(createFeesRepository(pool)),
    fraud: createFraudService(createFraudRepository(pool)),
    billerFactory: { getAdapter: () => ({ pay }) },
    notifier: { notify: async () => {} },
  });
}

it("velocity allows five payments and blocks the sixth attempt", async () => {
  const { customerId, walletId } = await createTestWallet();
  const { money } = createWalletModule(pool);
  const { rows } = await pool.query(
    "SELECT biller_id FROM biller WHERE name = 'AquaCo'",
  );
  const payments = createTestPayments(money, async () => ({ status: "SUCCESS" }));
  await money.credit({ walletId, amount: "100.00", idempotencyKey: randomUUID() });

  async function pay() {
    const { payment } = await payments.pay(randomUUID(), {
      customerId, walletId, billerId: rows[0].biller_id, amount: "10.00", accountRef: "123456",
    });
    return payment;
  }

  for (let i = 0; i < 5; i++) {
    assert.equal((await pay()).status, "COMPLETED");
  }
  const sixth = await pay();
  assert.equal(sixth.status, "REJECTED");
  assert.match(sixth.failure_reason, /10 minutes/);
  assert.match((await pay()).failure_reason, /temporarily blocked/);
});

it("concurrent payments cannot reserve more than the daily limit", async () => {
  const { customerId, walletId } = await createTestWallet();
  const { money } = createWalletModule(pool);
  const { rows } = await pool.query(
    "SELECT biller_id FROM biller WHERE name = 'AquaCo'",
  );
  const payments = createTestPayments(money, async () => ({ status: "ACCEPTED" }));
  await money.credit({ walletId, amount: "7000.00", idempotencyKey: randomUUID() });

  const pay = () => payments.pay(randomUUID(), {
    customerId,
    walletId,
    billerId: rows[0].biller_id,
    accountRef: "123456",
    amount: "3000.00",
  });
  const results = await Promise.all([pay(), pay()]);
  const attempts = results.map(({ payment }) => payment);

  assert.deepEqual(attempts.map((p) => p.status).sort(), ["REJECTED", "SENT_TO_BILLER"]);
  const rejected = attempts.find((p) => p.status === "REJECTED");
  assert.equal(rejected.failure_reason, "Daily limit of 5000.00 EGP exceeded");
  assert.deepEqual(await ledgerRepository.getBalances(walletId), {
    available_balance: "3997.50",
    held_balance: "3002.50",
  });
});

it("agent commission is credited once with the completed debit", async () => {
  const { customerId, walletId } = await createTestWallet();
  const agent = await createTestWallet("AGENT");
  const { money } = createWalletModule(pool);
  const { rows } = await pool.query(
    "SELECT biller_id FROM biller WHERE name = 'AquaCo'",
  );
  const payments = createTestPayments(money, async () => ({ status: "ACCEPTED" }));
  const input = {
    customerId, walletId, agentId: agent.customerId,
    billerId: rows[0].biller_id, amount: "20.00", accountRef: "123456",
  };
  await money.credit({ walletId, amount: "30.00", idempotencyKey: randomUUID() });
  await assert.rejects(
    payments.pay(randomUUID(), { ...input, agentId: customerId }),
    /Active agent wallet required/,
  );

  const failed = await payments.pay(randomUUID(), input);
  await payments.applyResult(failed.payment.payment_reference, { status: "FAILED" }, "callback");
  assert.deepEqual(await ledgerRepository.listEntries(agent.walletId), []);

  const { payment } = await payments.pay(randomUUID(), input);
  const complete = () => payments.applyResult(
    payment.payment_reference, { status: "SUCCESS" }, "callback",
  );
  const setAgentStatus = (status) => pool.query(
    "UPDATE wallet SET status = $1 WHERE wallet_id = $2",
    [status, agent.walletId],
  );

  await setAgentStatus("FROZEN");
  await assert.rejects(complete(), /Active agent wallet required/);
  assert.equal((await payments.getByReference(payment.payment_reference)).status, "SENT_TO_BILLER");
  assert.equal((await ledgerRepository.getBalances(walletId)).held_balance, "22.50");
  await setAgentStatus("ACTIVE");

  const completed = await complete();
  await complete();
  await createPaymentRepository(pool).transaction((client) => money.capture(client, completed));

  const audit = await pool.query(
    `SELECT e.entry_type, a.action, a.actor_type, a.customer_id,
            a.system_process, a.reason, a.performed_at
     FROM ledger_entry e LEFT JOIN audit_log a
       ON a.entity_type = 'ledger_entry' AND a.entity_id = e.ledger_entry_id
     WHERE e.wallet_id IN ($1, $2)`,
    [walletId, agent.walletId],
  );
  const movements = await ledgerRepository.listEntries(walletId);
  assert.equal(audit.rows.length, movements.length + 1);
  for (const row of audit.rows) {
    assert.equal(row.action, row.entry_type);
    assert.ok(row.reason && row.performed_at);
    if (row.action === "HOLD") {
      assert.equal(row.actor_type, "AGENT");
      assert.equal(row.customer_id, agent.customerId);
    } else {
      assert.equal(row.actor_type, "SYSTEM");
      assert.ok(row.system_process);
    }
  }

  const entries = await ledgerRepository.listEntries(agent.walletId);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].entry_type, "COMMISSION");
  assert.equal(entries[0].payment_id, payment.payment_id);
  assert.equal(entries[0].available_delta, "1.00");
  assert.equal((await ledgerRepository.getBalances(agent.walletId)).available_balance, "1.00");
  assert.deepEqual(await ledgerRepository.getBalances(walletId), {
    available_balance: "7.50",
    held_balance: "0.00",
  });
});

it("an approved refund records its reviewer, time and reason once across retries", async () => {
  const { customerId, walletId } = await createTestWallet();
  const { money } = createWalletModule(pool);
  const { rows } = await pool.query(
    "SELECT biller_id FROM biller WHERE name = 'AquaCo'",
  );
  const payments = createTestPayments(money, async () => ({ status: "SUCCESS" }));
  await money.credit({ walletId, amount: "30.00", idempotencyKey: randomUUID() });
  const { payment } = await payments.pay(randomUUID(), {
    customerId, walletId, billerId: rows[0].biller_id, amount: "20.00", accountRef: "123456",
  });
  assert.equal(payment.status, "COMPLETED");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const reviewer = await client.query(
      `INSERT INTO admin_user (full_name, email, role, password_hash)
       VALUES ('Refund reviewer', $1, 'SUPPORT', 'unused') RETURNING admin_id`,
      [`${randomUUID()}@example.com`],
    );
    const adminId = reviewer.rows[0].admin_id;
    const approved = await client.query(
      `INSERT INTO refund_request
         (payment_id, customer_id, amount, reason, status, reviewed_by, reviewed_at)
       VALUES ($1, $2, '20.00', 'Incorrect bill', 'APPROVED', $3, NOW())
       RETURNING refund_request_id`,
      [payment.payment_id, customerId, adminId],
    );
    const refundRequestId = approved.rows[0].refund_request_id;
    const input = {
      client, walletId, refundRequestId, amount: "20.00",
      idempotencyKey: money.keys.refund(refundRequestId),
    };
    await money.refund(input);
    await money.refund(input);

    const audit = await client.query(
      `SELECT a.action, a.actor_type, a.admin_id, a.reason, a.performed_at
       FROM ledger_entry e LEFT JOIN audit_log a
         ON a.entity_type = 'ledger_entry' AND a.entity_id = e.ledger_entry_id
       WHERE e.refund_request_id = $1 AND e.wallet_id = $2`,
      [refundRequestId, walletId],
    );
    assert.equal(audit.rowCount, 1);
    const row = audit.rows[0];
    assert.equal(row.action, "REFUND");
    assert.equal(row.actor_type, "SUPPORT");
    assert.equal(row.admin_id, adminId);
    assert.equal(row.reason, "Incorrect bill");
    assert.ok(row.performed_at);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

it("payments check the bill before fees and hold the full total", async () => {
  const { customerId, walletId } = await createTestWallet();
  const { money } = createWalletModule(pool);
  const { rows } = await pool.query(
    "SELECT biller_id FROM biller WHERE name = 'AquaCo'",
  );
  const billerId = rows[0].biller_id;
  let status = "FAILED";
  const payments = createTestPayments(money, async () => ({ status }));

  async function pay(amount) {
    const { payment } = await payments.pay(randomUUID(), {
      customerId, walletId, billerId, amount, accountRef: "123456",
    });
    return payment;
  }

  await money.credit({ walletId, amount: "30.00", idempotencyKey: randomUUID() });
  assert.match((await pay("4.99")).failure_reason, /Minimum payment/);
  assert.equal((await pay("5000.00")).failure_reason, "Insufficient funds");

  const refused = await pay("20.00");
  assert.equal(refused.status, "REFUNDED");
  status = "SUCCESS";
  const paid = await pay("20.00");
  assert.equal(paid.status, "COMPLETED");
  assert.equal(paid.total_amount, "22.50");
  assert.equal(paid.commission_amount, "0.00");
  await createPaymentRepository(pool).transaction((client) => money.capture(client, paid));

  const entries = await ledgerRepository.listEntries(walletId);
  assert.deepEqual(entries.map((row) => [row.entry_type, row.payment_id]), [
    ["FEE_INCOME", paid.payment_id],
    ["DEBIT", paid.payment_id],
    ["HOLD", paid.payment_id],
    ["RELEASE", refused.payment_id],
    ["HOLD", refused.payment_id],
    ["CREDIT", null],
  ]);
  assert.equal(entries[0].held_delta, "-2.50");
  assert.equal(entries[1].held_delta, "-20.00");
  assert.deepEqual(await ledgerRepository.getBalances(walletId), {
    available_balance: "7.50",
    held_balance: "0.00",
  });
});

it("wallet balance returned by the API equals the sum of ledger entries", async () => {
  const { customerId, walletId } = await createTestWallet();
  const app = createApp(pool);

  await ledgerService.createEntry({
    walletId,
    entryType: "CREDIT",
    amount: "200.00",
    idempotencyKey: randomUUID(),
    description: "Card top-up",
  });
  await ledgerService.createEntry({
    walletId,
    entryType: "HOLD",
    amount: "55.25",
    idempotencyKey: randomUUID(),
    paymentId: 101,
    description: "Electricity bill hold",
  });

  const response = await request(app)
    .get(`/api/wallets/${customerId}`)
    .set("Authorization", authHeader(customerId));

  assert.equal(response.status, 200);
  assert.equal(response.body.data.available_balance, "144.75");
  assert.equal(response.body.data.held_balance, "55.25");
  assert.equal(response.body.data.cached_available_balance, undefined);

  const cached = await pool.query(
    `SELECT cached_available_balance, cached_held_balance
     FROM wallet WHERE wallet_id = $1`,
    [walletId],
  );
  const ledger = await ledgerService.getBalances(walletId);

  assert.equal(cached.rows[0].cached_available_balance, ledger.available_balance);
  assert.equal(cached.rows[0].cached_held_balance, ledger.held_balance);
});

it("transaction history returns entries newest first with amount and status", async () => {
  const { customerId, walletId } = await createTestWallet();
  const app = createApp(pool);

  const credit = await ledgerService.createEntry({
    walletId,
    entryType: "CREDIT",
    amount: "200.00",
    idempotencyKey: randomUUID(),
    description: "Card top-up",
  });
  const hold = await ledgerService.createEntry({
    walletId,
    entryType: "HOLD",
    amount: "60.00",
    idempotencyKey: randomUUID(),
    description: "Water bill hold",
  });
  const debit = await ledgerService.createEntry({
    walletId,
    entryType: "DEBIT",
    amount: "60.00",
    idempotencyKey: randomUUID(),
    description: "Water bill captured",
  });

  const response = await request(app)
    .get(`/api/wallets/${customerId}/transactions`)
    .set("Authorization", authHeader(customerId));

  assert.equal(response.status, 200);
  assert.equal(response.body.data.length, 3);

  const ids = response.body.data.map((entry) => entry.ledger_entry_id);
  assert.deepEqual(ids, [
    debit.ledger_entry_id,
    hold.ledger_entry_id,
    credit.ledger_entry_id,
  ]);

  assert.equal(response.body.data[0].entry_type, "DEBIT");
  assert.equal(response.body.data[0].amount, "60.00");
  assert.equal(response.body.data[0].status, "COMPLETED");
  assert.equal(response.body.data[1].entry_type, "HOLD");
  assert.equal(response.body.data[1].amount, "60.00");
  assert.equal(response.body.data[2].entry_type, "CREDIT");
  assert.equal(response.body.data[2].amount, "200.00");
});

it("transaction history follows a payment from hold through refund", async () => {
  const { customerId, walletId } = await createTestWallet();
  const app = createApp(pool);
  const { money } = createWalletModule(pool);
  const { rows } = await pool.query(
    "SELECT biller_id FROM biller WHERE name = 'AquaCo'",
  );
  const payments = createTestPayments(money, async () => ({ status: "ACCEPTED" }));
  await money.credit({ walletId, amount: "30.00", idempotencyKey: randomUUID() });
  const { payment } = await payments.pay(randomUUID(), {
    customerId, walletId, billerId: rows[0].biller_id, amount: "20.00", accountRef: "123456",
  });

  async function history() {
    const response = await request(app)
      .get(`/api/wallets/${customerId}/transactions`)
      .set("Authorization", authHeader(customerId));
    assert.equal(response.status, 200);
    return response.body.data.map((entry) => [entry.entry_type, entry.status]);
  }

  assert.deepEqual(await history(), [
    ["HOLD", "SENT_TO_BILLER"],
    ["CREDIT", "COMPLETED"],
  ]);
  await payments.applyResult(payment.payment_reference, { status: "FAILED" }, "callback");
  assert.deepEqual(await history(), [
    ["RELEASE", "REFUNDED"],
    ["HOLD", "REFUNDED"],
    ["CREDIT", "COMPLETED"],
  ]);
});

it("transaction history supports limit and offset pagination", async () => {
  const { customerId, walletId } = await createTestWallet();
  const app = createApp(pool);

  const entries = [];
  for (const amount of ["10.00", "20.00", "30.00"]) {
    entries.push(
      await ledgerService.createEntry({
        walletId,
        entryType: "CREDIT",
        amount,
        idempotencyKey: randomUUID(),
        description: `Top-up ${amount}`,
      }),
    );
  }

  const firstPage = await request(app)
    .get(`/api/wallets/${customerId}/transactions?limit=2`)
    .set("Authorization", authHeader(customerId));
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.body.data.length, 2);
  assert.equal(firstPage.body.data[0].amount, "30.00");
  assert.equal(firstPage.body.data[1].amount, "20.00");

  const secondPage = await request(app)
    .get(`/api/wallets/${customerId}/transactions?limit=2&offset=2`)
    .set("Authorization", authHeader(customerId));
  assert.equal(secondPage.status, 200);
  assert.equal(secondPage.body.data.length, 1);
  assert.equal(secondPage.body.data[0].ledger_entry_id, entries[0].ledger_entry_id);
});

it("wallet summary uses one snapshot when a credit commits between reads", async (t) => {
  const { customerId, walletId } = await createTestWallet();
  const wallet = createWalletModule(pool);
  const { getBalances } = wallet.ledgerService;
  t.mock.method(wallet.ledgerService, "getBalances", async (...args) => {
    await wallet.money.credit({ walletId, amount: "10.00", idempotencyKey: randomUUID() });
    return getBalances(...args);
  }, { times: 1 });

  const before = await wallet.service.getWalletSummary(customerId);
  assert.equal(before.available_balance, "0.00");
  const after = await wallet.service.getWalletSummary(customerId);
  assert.equal(after.available_balance, "10.00");
});

it("cached/ledger drift is reported loudly instead of returning a wrong balance", async () => {
  const { customerId, walletId } = await createTestWallet();
  const app = createApp(pool);

  await ledgerService.createEntry({
    walletId,
    entryType: "CREDIT",
    amount: "50.00",
    idempotencyKey: randomUUID(),
    description: "Card top-up",
  });

  await pool.query(
    "UPDATE wallet SET cached_available_balance = 999.00 WHERE wallet_id = $1",
    [walletId],
  );

  const response = await request(app)
    .get(`/api/wallets/${customerId}`)
    .set("Authorization", authHeader(customerId));

  assert.equal(response.status, 500);
  assert.equal(response.body.message, "Wallet balance mismatch");
});

test.after(async () => {
  await pool.end();
});
