// Test setup: a real database, fake billers and a minimal wallet that moves balances.
const { randomUUID } = require("node:crypto");
const createPaymentRepository = require("../../src/modules/payments/payment.repository");
const createPaymentService = require("../../src/modules/payments/payment.service");

const wallet = {
  async hold(client, { walletId, amount }) {
    const result = await client.query(
      `UPDATE wallet SET cached_available_balance = cached_available_balance - $2,
              cached_held_balance = cached_held_balance + $2
        WHERE wallet_id = $1 AND cached_available_balance >= $2`,
      [walletId, amount]);
    return result.rowCount === 1;
  },
  async capture(client, p) {
    await client.query(
      "UPDATE wallet SET cached_held_balance = cached_held_balance - $2 WHERE wallet_id = $1",
      [p.wallet_id, p.total_amount]);
  },
  async release(client, p) {
    await client.query(
      `UPDATE wallet SET cached_available_balance = cached_available_balance + $2,
              cached_held_balance = cached_held_balance - $2 WHERE wallet_id = $1`,
      [p.wallet_id, p.total_amount]);
  },
};

async function createFixture(pool, { adapter, billerName = "ElectroCo" }) {
  const customer = await pool.query(
    `INSERT INTO customer (full_name, email, customer_type)
     VALUES ('Test', $1, 'CUSTOMER') RETURNING customer_id`, [`${randomUUID()}@test.local`]);
  const customerId = customer.rows[0].customer_id;
  const created = await pool.query(
    `INSERT INTO wallet (customer_id, cached_available_balance)
     VALUES ($1, 1000) RETURNING wallet_id`, [customerId]);
  const walletId = created.rows[0].wallet_id;
  await pool.query(
    `INSERT INTO biller (name, category) VALUES ($1, 'ELECTRICITY')
     ON CONFLICT (name) DO NOTHING`, [billerName]);
  const biller = await pool.query("SELECT biller_id FROM biller WHERE name = $1", [billerName]);

  const notifications = [];
  let now = new Date();
  const service = createPaymentService({
    repository: createPaymentRepository(pool),
    billerFactory: { getAdapter: () => adapter },
    fees: { calculate: async () => ({ fee: "2.50", commission: "0.00" }) },
    fraud: { check: async () => ({ allowed: true }) },
    wallet,
    notifier: { notify: async (event) => notifications.push(event) },
    logger: { info() {}, warn() {}, error() {} },
    clock: () => now,
  });

  return {
    service,
    notifications,
    key: () => randomUUID(),
    advance: (minutes) => { now = new Date(now.getTime() + minutes * 60000); },
    input: {
      customerId, walletId, billerId: biller.rows[0].biller_id,
      accountRef: "M-1", amount: "350.00",
    },
    async balances() {
      const { rows } = await pool.query(
        `SELECT cached_available_balance AS available, cached_held_balance AS held
           FROM wallet WHERE wallet_id = $1`, [walletId]);
      return rows[0];
    },
  };
}

module.exports = { createFixture };