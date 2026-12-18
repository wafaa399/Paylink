const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");
const createApp = require("../src/app");
const { signToken } = require("../src/modules/auth/token");

function authHeader(customerId = 10) {
  return `Bearer ${signToken({ sub: customerId })}`;
}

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
    async connect() {
      return {
        query: (sql, params) => {
          if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return;
          return this.query(sql, params);
        },
        release() {},
      };
    },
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
      if (sql.includes("SUM(available_delta)")) {
        return {
          rows: [
            {
              available_balance: "0.00",
              held_balance: "0.00",
            },
          ],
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
    .set("Authorization", authHeader())
    .send({ customerId: 10 });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.wallet_id, 1);
  assert.equal(response.body.data.customer_id, 10);
});

test("POST /api/wallets rejects an existing wallet", async () => {
  const app = createApp(createMockPool(mockWallet));

  const response = await request(app)
    .post("/api/wallets")
    .set("Authorization", authHeader())
    .send({ customerId: 10 });

  assert.equal(response.status, 409);
  assert.equal(response.body.message, "Customer already has a wallet");
});

test("GET /api/wallets/:customerId returns a wallet", async () => {
  const app = createApp(createMockPool(mockWallet));

  const response = await request(app)
    .get("/api/wallets/10")
    .set("Authorization", authHeader());

  assert.equal(response.status, 200);
  assert.equal(response.body.data.wallet_id, 1);
  assert.equal(response.body.data.customer_id, 10);
});

test("GET /api/wallets/:customerId returns 404 when wallet does not exist", async () => {
  const app = createApp(createMockPool());

  const response = await request(app)
    .get("/api/wallets/10")
    .set("Authorization", authHeader());

  assert.equal(response.status, 404);
  assert.equal(response.body.message, "Wallet not found");
});

test("GET /api/wallets/:customerId requires authentication", async () => {
  const app = createApp(createMockPool(mockWallet));

  const response = await request(app).get("/api/wallets/10");

  assert.equal(response.status, 401);
  assert.equal(response.body.message, "Authentication required");
});

test("GET /api/wallets/:customerId rejects another customer's wallet", async () => {
  const app = createApp(createMockPool(mockWallet));

  const response = await request(app)
    .get("/api/wallets/10")
    .set("Authorization", authHeader(99));

  assert.equal(response.status, 403);
  assert.equal(response.body.message, "Access denied");
});

test("GET /api/wallets/:customerId rejects an expired token", async () => {
  const app = createApp(createMockPool(mockWallet));
  const expired = signToken({ sub: 10 }, undefined, { expiresInSeconds: -1 });

  const response = await request(app)
    .get("/api/wallets/10")
    .set("Authorization", `Bearer ${expired}`);

  assert.equal(response.status, 401);
  assert.equal(response.body.message, "Invalid or expired token");
});

test("POST /api/wallets rejects an invalid customer ID", async () => {
  const app = createApp(createMockPool());

  const response = await request(app)
    .post("/api/wallets")
    .set("Authorization", authHeader())
    .send({ customerId: -1 });

  assert.equal(response.status, 400);
  assert.equal(response.body.message, "Invalid customer ID");
});

test("POST /api/wallets rejects creating a wallet for another customer", async () => {
  const app = createApp(createMockPool());

  const response = await request(app)
    .post("/api/wallets")
    .set("Authorization", authHeader(99))
    .send({ customerId: 10 });

  assert.equal(response.status, 403);
  assert.equal(response.body.message, "Access denied");
});

test("POST /api/wallets returns 404 when customer does not exist", async () => {
  const app = createApp(createMockPool(null, null));

  const response = await request(app)
    .post("/api/wallets")
    .set("Authorization", authHeader(99))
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
    .set("Authorization", authHeader())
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
    .set("Authorization", authHeader())
    .send({ customerId: 10 });

  assert.equal(response.status, 409);
  assert.equal(response.body.message, "Customer already has a wallet");
});

test("wallet access distinguishes adjacent BIGINT customer IDs", async () => {
  const app = createApp(createMockPool(mockWallet));
  const token = authHeader("9007199254740993");

  await request(app).get("/api/wallets/9007199254740992")
    .set("Authorization", token).expect(403);
  await request(app).get("/api/wallets/9007199254740993")
    .set("Authorization", token).expect(200);
});
