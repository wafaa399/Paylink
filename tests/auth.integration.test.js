const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createApp = require("../src/app");
const { verifyToken } = require("../src/modules/auth/token");

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);

function uniqueIdentity() {
  const digits = String(Math.floor(Math.random() * 100000000)).padStart(
    8,
    "0",
  );
  const suffix = randomUUID().slice(0, 8);

  return {
    fullName: "Auth Integration Test",
    email: `auth-${suffix}@example.com`,
    phone: `010${digits}`,
    password: "password123",
  };
}

async function registerCustomer(app) {
  const identity = uniqueIdentity();
  const response = await request(app)
    .post("/api/auth/register")
    .send(identity);

  assert.equal(response.status, 201);

  return {
    identity,
    customer: response.body.data.customer,
    wallet: response.body.data.wallet,
    token: response.body.data.token,
  };
}

it("registers a customer with a hashed password, wallet and BASIC level", async () => {
  const app = createApp(pool);
  const { identity, customer, wallet, token } = await registerCustomer(app);

  assert.equal(customer.verification_level, "BASIC");
  assert.equal(customer.customer_type, "CUSTOMER");
  assert.equal(customer.account_status, "ACTIVE");
  assert.equal(customer.password_hash, undefined);
  assert.equal(verifyToken(token).sub, customer.customer_id);
  assert.equal(Number(wallet.customer_id), Number(customer.customer_id));

  const stored = await pool.query(
    "SELECT password_hash FROM customer WHERE customer_id = $1",
    [customer.customer_id],
  );
  assert.ok(stored.rows[0].password_hash.startsWith("scrypt$"));
  assert.notEqual(stored.rows[0].password_hash, identity.password);

  const storedWallet = await pool.query(
    "SELECT wallet_id FROM wallet WHERE customer_id = $1",
    [customer.customer_id],
  );
  assert.equal(
    Number(storedWallet.rows[0].wallet_id),
    Number(wallet.wallet_id),
  );
});

it("logs in and the returned token can read the customer's wallet", async () => {
  const app = createApp(pool);
  const { identity, customer } = await registerCustomer(app);

  const loginResponse = await request(app).post("/api/auth/login").send({
    phone: identity.phone,
    password: identity.password,
  });

  assert.equal(loginResponse.status, 200);
  assert.equal(loginResponse.body.data.password_hash, undefined);

  const walletResponse = await request(app)
    .get(`/api/wallets/${customer.customer_id}`)
    .set("Authorization", `Bearer ${loginResponse.body.data.token}`);

  assert.equal(walletResponse.status, 200);
  assert.equal(walletResponse.body.data.available_balance, "0.00");
  assert.equal(walletResponse.body.data.held_balance, "0.00");

  const historyResponse = await request(app)
    .get(`/api/wallets/${customer.customer_id}/transactions`)
    .set("Authorization", `Bearer ${loginResponse.body.data.token}`);

  assert.equal(historyResponse.status, 200);
  assert.deepEqual(historyResponse.body.data, []);
});

it("denies access to another customer's wallet and history", async () => {
  const app = createApp(pool);
  const first = await registerCustomer(app);
  const second = await registerCustomer(app);

  const deniedWallet = await request(app)
    .get(`/api/wallets/${first.customer.customer_id}`)
    .set("Authorization", `Bearer ${second.token}`);
  assert.equal(deniedWallet.status, 403);
  assert.equal(deniedWallet.body.message, "Access denied");

  const deniedHistory = await request(app)
    .get(`/api/wallets/${first.customer.customer_id}/transactions`)
    .set("Authorization", `Bearer ${second.token}`);
  assert.equal(deniedHistory.status, 403);
  assert.equal(deniedHistory.body.message, "Access denied");

  const deniedCreate = await request(app)
    .post("/api/wallets")
    .set("Authorization", `Bearer ${second.token}`)
    .send({ customerId: first.customer.customer_id });
  assert.equal(deniedCreate.status, 403);
  assert.equal(deniedCreate.body.message, "Access denied");

  const ownWallet = await request(app)
    .get(`/api/wallets/${second.customer.customer_id}`)
    .set("Authorization", `Bearer ${second.token}`);
  assert.equal(ownWallet.status, 200);

  const noToken = await request(app).get(
    `/api/wallets/${first.customer.customer_id}`,
  );
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.message, "Authentication required");

  const badToken = await request(app)
    .get(`/api/wallets/${first.customer.customer_id}`)
    .set("Authorization", "Bearer not.a.validtoken");
  assert.equal(badToken.status, 401);
  assert.equal(badToken.body.message, "Invalid or expired token");
});

it("rejects duplicate registration and wrong credentials", async () => {
  const app = createApp(pool);
  const { identity } = await registerCustomer(app);

  const duplicate = await request(app)
    .post("/api/auth/register")
    .send({
      ...identity,
      email: `other-${randomUUID().slice(0, 8)}@example.com`,
    });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.message, "Email or phone already in use");

  const wrongPassword = await request(app)
    .post("/api/auth/login")
    .send({ phone: identity.phone, password: "wrong-password" });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.message, "Invalid phone or password");

  const missingFields = await request(app)
    .post("/api/auth/register")
    .send({ email: "missing@example.com" });
  assert.equal(missingFields.status, 400);
  assert.equal(missingFields.body.message, "Full name is required");
});

it("blocks login when the customer account is blocked", async () => {
  const app = createApp(pool);
  const { identity, customer } = await registerCustomer(app);

  await pool.query(
    "UPDATE customer SET account_status = 'BLOCKED' WHERE customer_id = $1",
    [customer.customer_id],
  );

  const response = await request(app).post("/api/auth/login").send({
    phone: identity.phone,
    password: identity.password,
  });

  assert.equal(response.status, 403);
  assert.equal(response.body.message, "Customer account is blocked");
});

test.after(async () => {
  await pool.end();
});
