const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");
const createApp = require("../src/app");

const mockWallet = {
  wallet_id: 1,
  customer_id: 10,
  currency: "EGP",
  cached_available_balance: "0.00",
  cached_held_balance: "0.00",
  status: "ACTIVE",
};

const mockCustomer = {
  customer_id: 10,
  account_status: "ACTIVE",
};

function createMockPool(
  wallet = null,
  customer = mockCustomer,
  insertError = null,
) {
  return {
    query: async (sql) => {
      if (sql.includes("SELECT * FROM customer")) {
        return {
          rows: customer ? [customer] : [],
        };
      }

      if (sql.includes("SELECT * FROM wallet")) {
        return {
          rows: wallet ? [wallet] : [],
        };
      }
      if (sql.includes("INSERT INTO wallet")) {
        if (insertError) {
          throw insertError;
        }

        return {
          rows: [mockWallet],
        };
      }

      if (sql.includes("SELECT 1")) {
        return {
          rows: [{ "?column?": 1 }],
        };
      }

      throw new Error("Unexpected query");
    },
  };
}

test("POST /api/wallets creates a wallet successfully", async () => {
  const app = createApp(createMockPool());

  const response = await request(app)
    .post("/api/wallets")
    .send({ customerId: 10 });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.wallet_id, 1);
  assert.equal(response.body.data.customer_id, 10);
});

test("POST /api/wallets rejects an existing wallet", async () => {
  const app = createApp(createMockPool(mockWallet));

  const response = await request(app)
    .post("/api/wallets")
    .send({ customerId: 10 });

  assert.equal(response.status, 409);
  assert.equal(response.body.message, "Customer already has a wallet");
});

test("GET /api/wallets/:customerId returns a wallet", async () => {
  const app = createApp(createMockPool(mockWallet));

  const response = await request(app).get("/api/wallets/10");

  assert.equal(response.status, 200);
  assert.equal(response.body.data.wallet_id, 1);
  assert.equal(response.body.data.customer_id, 10);
});

test("GET /api/wallets/:customerId returns 404 when wallet does not exist", async () => {
  const app = createApp(createMockPool());

  const response = await request(app).get("/api/wallets/10");

  assert.equal(response.status, 404);
  assert.equal(response.body.message, "Wallet not found");
});

test("POST /api/wallets rejects an invalid customer ID", async () => {
  const app = createApp(createMockPool());

  const response = await request(app)
    .post("/api/wallets")
    .send({ customerId: -1 });

  assert.equal(response.status, 400);
  assert.equal(response.body.message, "Invalid customer ID");
});

test("POST /api/wallets returns 404 when customer does not exist", async () => {
  const app = createApp(createMockPool(null, null));

  const response = await request(app)
    .post("/api/wallets")
    .send({ customerId: 99 });

  assert.equal(response.status, 404);
  assert.equal(response.body.message, "Customer not found");
});

test("POST /api/wallets rejects a blocked customer", async () => {
  const blockedCustomer = {
    customer_id: 10,
    account_status: "BLOCKED",
  };

  const app = createApp(createMockPool(null, blockedCustomer));

  const response = await request(app)
    .post("/api/wallets")
    .send({ customerId: 10 });

  assert.equal(response.status, 403);
  assert.equal(response.body.message, "Customer account is blocked");
});

test("POST /api/wallets returns 409 when database detects duplicate wallet", async () => {
  const duplicateError = new Error("Duplicate wallet");
  duplicateError.code = "23505";

  const app = createApp(createMockPool(null, mockCustomer, duplicateError));

  const response = await request(app)
    .post("/api/wallets")
    .send({ customerId: 10 });

  assert.equal(response.status, 409);
  assert.equal(response.body.message, "Customer already has a wallet");
});
