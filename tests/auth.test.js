const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");

const createApp = require("../src/app");
const { hashPassword, verifyPassword } = require("../src/modules/auth/password");
const { signToken, verifyToken } = require("../src/modules/auth/token");

const validRegistration = {
  fullName: "Test User",
  email: "test@example.com",
  phone: "01012345678",
  password: "password123",
};

function createMockPool({ customerByPhone = null, insertError = null } = {}) {
  const queries = [];
  let released = false;

  const client = {
    query: async (sql, params) => {
      queries.push({ sql, params });

      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) {
        return { rows: [] };
      }

      if (sql.includes("INSERT INTO customer")) {
        if (insertError) {
          throw insertError;
        }

        return {
          rows: [
            {
              customer_id: 7,
              full_name: params[0],
              email: params[1],
              phone: params[2],
              customer_type: "CUSTOMER",
              verification_level: "BASIC",
              account_status: "ACTIVE",
              password_hash: params[3],
              created_at: "2026-12-17T10:00:00.000Z",
            },
          ],
        };
      }

      if (sql.includes("INSERT INTO wallet")) {
        return {
          rows: [
            {
              wallet_id: 3,
              customer_id: 7,
              currency: "EGP",
              cached_available_balance: "0.00",
              cached_held_balance: "0.00",
              status: "ACTIVE",
            },
          ],
        };
      }

      throw new Error(`Unexpected client query: ${sql}`);
    },
    release: () => {
      released = true;
    },
  };

  return {
    queries,
    wasReleased: () => released,
    query: async (sql, params) => {
      queries.push({ sql, params });

      if (sql.includes("SELECT * FROM customer WHERE phone")) {
        const matches =
          customerByPhone && params[0] === customerByPhone.phone
            ? [customerByPhone]
            : [];
        return { rows: matches };
      }

      throw new Error(`Unexpected query: ${sql}`);
    },
    connect: async () => client,
  };
}

test("password hashing uses scrypt and verifies correctly", async () => {
  const hash = await hashPassword("password123");

  assert.ok(hash.startsWith("scrypt$"));
  assert.notEqual(hash, "password123");
  assert.equal(await verifyPassword("password123", hash), true);
  assert.equal(await verifyPassword("wrong-password", hash), false);
  assert.equal(await verifyPassword("password123", null), false);
  assert.equal(await verifyPassword("password123", "not-a-hash"), false);
});

test("token signing and verification round trip", () => {
  const token = signToken({ sub: 42 });
  const payload = verifyToken(token);

  assert.equal(payload.sub, 42);
  assert.equal(typeof payload.exp, "number");
});

test("token verification rejects tampered, expired or wrongly signed tokens", () => {
  const token = signToken({ sub: 42 });
  const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;

  assert.throws(() => verifyToken(tampered), {
    message: "Invalid or expired token",
  });
  assert.throws(() => verifyToken(signToken({ sub: 42 }, "other-secret")), {
    message: "Invalid or expired token",
  });
  assert.throws(
    () => verifyToken(signToken({ sub: 42 }, undefined, { expiresInSeconds: -1 })),
    { message: "Invalid or expired token" },
  );
  assert.throws(() => verifyToken("not-a-token"), {
    message: "Invalid or expired token",
  });
});

test("POST /api/auth/register creates a customer, wallet and token", async () => {
  const pool = createMockPool();
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/auth/register")
    .send(validRegistration);

  assert.equal(response.status, 201);
  assert.equal(response.body.data.customer.customer_id, 7);
  assert.equal(response.body.data.customer.verification_level, "BASIC");
  assert.equal(response.body.data.customer.password_hash, undefined);
  assert.equal(response.body.data.wallet.wallet_id, 3);
  assert.equal(verifyToken(response.body.data.token).sub, 7);

  const insertCustomer = pool.queries.find((query) =>
    query.sql.includes("INSERT INTO customer"),
  );
  assert.ok(insertCustomer.params[3].startsWith("scrypt$"));
  assert.notEqual(insertCustomer.params[3], validRegistration.password);
  assert.ok(pool.queries.some((query) => query.sql === "BEGIN"));
  assert.ok(pool.queries.some((query) => query.sql === "COMMIT"));
  assert.equal(pool.wasReleased(), true);
});

test("POST /api/auth/register validates required fields", async () => {
  const app = createApp(createMockPool());

  const cases = [
    [{ ...validRegistration, fullName: "" }, "Full name is required"],
    [{ ...validRegistration, email: "" }, "Email is required"],
    [{ ...validRegistration, email: "not-an-email" }, "Invalid email"],
    [{ ...validRegistration, phone: "" }, "Phone is required"],
    [{ ...validRegistration, phone: "abc" }, "Invalid phone"],
    [{ ...validRegistration, password: "" }, "Password is required"],
    [
      { ...validRegistration, password: "short" },
      "Password must be at least 8 characters",
    ],
  ];

  for (const [body, message] of cases) {
    const response = await request(app).post("/api/auth/register").send(body);
    assert.equal(response.status, 400);
    assert.equal(response.body.message, message);
  }
});

test("POST /api/auth/register rejects duplicate email or phone", async () => {
  const duplicateError = new Error("Duplicate");
  duplicateError.code = "23505";
  const pool = createMockPool({ insertError: duplicateError });
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/auth/register")
    .send(validRegistration);

  assert.equal(response.status, 409);
  assert.equal(response.body.message, "Email or phone already in use");
  assert.ok(pool.queries.some((query) => query.sql === "ROLLBACK"));
  assert.equal(pool.wasReleased(), true);
});

test("POST /api/auth/login returns a token for valid credentials", async () => {
  const passwordHash = await hashPassword("password123");
  const pool = createMockPool({
    customerByPhone: {
      customer_id: 7,
      full_name: "Test User",
      email: "test@example.com",
      phone: "01012345678",
      customer_type: "CUSTOMER",
      verification_level: "BASIC",
      account_status: "ACTIVE",
      password_hash: passwordHash,
    },
  });
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/auth/login")
    .send({ phone: "01012345678", password: "password123" });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.customer.customer_id, 7);
  assert.equal(response.body.data.customer.password_hash, undefined);
  assert.equal(verifyToken(response.body.data.token).sub, 7);
});

test("POST /api/auth/login rejects invalid credentials", async () => {
  const passwordHash = await hashPassword("password123");
  const pool = createMockPool({
    customerByPhone: {
      customer_id: 7,
      phone: "01012345678",
      account_status: "ACTIVE",
      password_hash: passwordHash,
    },
  });
  const app = createApp(pool);

  const wrongPassword = await request(app)
    .post("/api/auth/login")
    .send({ phone: "01012345678", password: "wrong-password" });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.message, "Invalid phone or password");

  const unknownPhone = await request(app)
    .post("/api/auth/login")
    .send({ phone: "01000000000", password: "password123" });
  assert.equal(unknownPhone.status, 401);
  assert.equal(unknownPhone.body.message, "Invalid phone or password");

  const missingFields = await request(app)
    .post("/api/auth/login")
    .send({ phone: "01012345678" });
  assert.equal(missingFields.status, 400);
  assert.equal(missingFields.body.message, "Phone and password are required");
});

test("POST /api/auth/login rejects blocked customers", async () => {
  const passwordHash = await hashPassword("password123");
  const pool = createMockPool({
    customerByPhone: {
      customer_id: 7,
      phone: "01012345678",
      account_status: "BLOCKED",
      password_hash: passwordHash,
    },
  });
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/auth/login")
    .send({ phone: "01012345678", password: "password123" });

  assert.equal(response.status, 403);
  assert.equal(response.body.message, "Customer account is blocked");
});
