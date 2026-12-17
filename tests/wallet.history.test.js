const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");

const createApp = require("../src/app");
const createLedgerService = require("../src/modules/ledger/ledger.service");
const { signToken } = require("../src/modules/auth/token");

function authHeader(customerId = 10) {
  return `Bearer ${signToken({ sub: customerId })}`;
}

const mockWallet = {
  wallet_id: 1,
  customer_id: 10,
  currency: "EGP",
  cached_available_balance: "150.00",
  cached_held_balance: "25.00",
  status: "ACTIVE",
  created_at: "2026-12-17T08:00:00.000Z",
};

const mockBalances = {
  available_balance: "150.00",
  held_balance: "25.00",
};

const mockEntries = [
  {
    ledger_entry_id: 2,
    wallet_id: 1,
    idempotency_key: "payment:42:hold",
    entry_type: "HOLD",
    available_delta: "-25.00",
    held_delta: "25.00",
    description: "Payment hold",
    payment_id: 42,
    status: "SENT_TO_BILLER",
    refund_request_id: null,
    created_at: "2026-12-17T10:00:00.000Z",
  },
  {
    ledger_entry_id: 1,
    wallet_id: 1,
    idempotency_key: "topup:seed",
    entry_type: "CREDIT",
    available_delta: "175.00",
    held_delta: "0.00",
    description: "Top up",
    payment_id: null,
    status: "COMPLETED",
    refund_request_id: null,
    created_at: "2026-12-17T09:00:00.000Z",
  },
];

function createMockPool({
  wallet = mockWallet,
  balances = mockBalances,
  entries = mockEntries,
  calls = [],
} = {}) {
  return {
    calls,
    async connect() {
      return {
        query: (sql, params) => {
          if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return;
          return this.query(sql, params);
        },
        release() {},
      };
    },
    query: async (sql, params) => {
      calls.push({ sql, params });

      if (sql.includes("SELECT * FROM wallet")) {
        return { rows: wallet ? [wallet] : [] };
      }

      if (sql.includes("SUM(available_delta)")) {
        return { rows: [balances] };
      }

      if (sql.includes("ORDER BY l.created_at DESC")) {
        return { rows: entries };
      }

      throw new Error(`Unexpected query: ${sql}`);
    },
  };
}

test("GET /api/wallets/:customerId returns ledger-derived balances in 2 decimals", async () => {
  const pool = createMockPool();
  const app = createApp(pool);

  const response = await request(app)
    .get("/api/wallets/10")
    .set("Authorization", authHeader());

  assert.equal(response.status, 200);
  assert.equal(response.body.data.available_balance, "150.00");
  assert.equal(response.body.data.held_balance, "25.00");
  assert.equal(response.body.data.cached_available_balance, undefined);
  assert.equal(response.body.data.cached_held_balance, undefined);
});

test("GET /api/wallets/:customerId compares cached and ledger using exact cents", async () => {
  const pool = createMockPool({
    wallet: {
      ...mockWallet,
      cached_available_balance: "150.0",
      cached_held_balance: "25",
    },
  });
  const app = createApp(pool);

  const response = await request(app)
    .get("/api/wallets/10")
    .set("Authorization", authHeader());

  assert.equal(response.status, 200);
  assert.equal(response.body.data.available_balance, "150.00");
  assert.equal(response.body.data.held_balance, "25.00");
});

test("GET /api/wallets/:customerId fails loudly when cached balance drifts from ledger", async () => {
  const pool = createMockPool({
    balances: { available_balance: "149.99", held_balance: "25.00" },
  });
  const app = createApp(pool);

  const response = await request(app)
    .get("/api/wallets/10")
    .set("Authorization", authHeader());

  assert.equal(response.status, 500);
  assert.equal(response.body.message, "Wallet balance mismatch");
});

test("GET /api/wallets/:customerId/transactions returns history with amount and status", async () => {
  const pool = createMockPool();
  const app = createApp(pool);

  const response = await request(app)
    .get("/api/wallets/10/transactions")
    .set("Authorization", authHeader());

  assert.equal(response.status, 200);
  assert.equal(response.body.data.length, 2);
  assert.equal(response.body.data[0].ledger_entry_id, 2);
  assert.equal(response.body.data[0].entry_type, "HOLD");
  assert.equal(response.body.data[0].amount, "25.00");
  assert.equal(response.body.data[0].status, "SENT_TO_BILLER");
  assert.equal(response.body.data[0].created_at, "2026-12-17T10:00:00.000Z");
  assert.equal(response.body.data[1].amount, "175.00");
  assert.equal(response.body.data[1].status, "COMPLETED");

  const submitQuery = pool.calls.find((call) =>
    call.sql.includes("ORDER BY l.created_at DESC"),
  );
  assert.deepEqual(submitQuery.params, [1, 50, 0]);
});

test("GET /api/wallets/:customerId/transactions forwards validated limit and offset", async () => {
  const pool = createMockPool();
  const app = createApp(pool);

  const response = await request(app)
    .get("/api/wallets/10/transactions?limit=10&offset=5")
    .set("Authorization", authHeader());

  assert.equal(response.status, 200);

  const submitQuery = pool.calls.find((call) =>
    call.sql.includes("ORDER BY l.created_at DESC"),
  );
  assert.deepEqual(submitQuery.params, [1, 10, 5]);
});

test("GET /api/wallets/:customerId/transactions rejects invalid pagination", async () => {
  const app = createApp(createMockPool());

  const invalidLimit = await request(app)
    .get("/api/wallets/10/transactions?limit=0")
    .set("Authorization", authHeader());
  assert.equal(invalidLimit.status, 400);
  assert.equal(invalidLimit.body.message, "Invalid limit");

  const tooLarge = await request(app)
    .get("/api/wallets/10/transactions?limit=101")
    .set("Authorization", authHeader());
  assert.equal(tooLarge.status, 400);
  assert.equal(tooLarge.body.message, "Invalid limit");

  const invalidOffset = await request(app)
    .get("/api/wallets/10/transactions?offset=-1")
    .set("Authorization", authHeader());
  assert.equal(invalidOffset.status, 400);
  assert.equal(invalidOffset.body.message, "Invalid offset");
});

test("GET /api/wallets/:customerId/transactions returns 404 for unknown wallet", async () => {
  const app = createApp(createMockPool({ wallet: null }));

  const response = await request(app)
    .get("/api/wallets/99/transactions")
    .set("Authorization", authHeader(99));

  assert.equal(response.status, 404);
  assert.equal(response.body.message, "Wallet not found");
});

test("GET /api/wallets/:customerId/transactions requires authentication", async () => {
  const app = createApp(createMockPool());

  const response = await request(app).get("/api/wallets/10/transactions");

  assert.equal(response.status, 401);
  assert.equal(response.body.message, "Authentication required");
});

test("GET /api/wallets/:customerId/transactions denies another customer's history", async () => {
  const app = createApp(createMockPool());

  const response = await request(app)
    .get("/api/wallets/10/transactions")
    .set("Authorization", authHeader(99));

  assert.equal(response.status, 403);
  assert.equal(response.body.message, "Access denied");
});

test("ledger service validates wallet ID for getBalances", async () => {
  const ledgerService = createLedgerService({
    async getBalances() {
      return mockBalances;
    },
    async listEntries() {
      return [];
    },
  });

  await assert.rejects(ledgerService.getBalances(-1), {
    message: "Invalid wallet ID",
  });
  await assert.rejects(ledgerService.getBalances("abc"), {
    message: "Invalid wallet ID",
  });
});

test("ledger service normalises balances to 2 decimals", async () => {
  const ledgerService = createLedgerService({
    async getBalances() {
      return { available_balance: "10", held_balance: "2.5" };
    },
    async listEntries() {
      return [];
    },
  });

  const balances = await ledgerService.getBalances(1);

  assert.deepEqual(balances, {
    available_balance: "10.00",
    held_balance: "2.50",
  });
});

test("ledger service validates list entries pagination", async () => {
  const ledgerService = createLedgerService({
    async getBalances() {
      return mockBalances;
    },
    async listEntries() {
      return [];
    },
  });

  await assert.rejects(ledgerService.listEntries(1, { limit: 0 }), {
    message: "Invalid limit",
  });
  await assert.rejects(ledgerService.listEntries(1, { limit: 101 }), {
    message: "Invalid limit",
  });
  await assert.rejects(ledgerService.listEntries(1, { offset: -1 }), {
    message: "Invalid offset",
  });
});

test("ledger service decorates entries with absolute amount and status", async () => {
  const rows = [
    {
      ledger_entry_id: 3,
      entry_type: "DEBIT",
      available_delta: "0.00",
      held_delta: "-10.50",
      description: "Capture",
      status: "COMPLETED",
    },
    {
      ledger_entry_id: 2,
      entry_type: "HOLD",
      available_delta: "-25.00",
      held_delta: "25.00",
      description: "Hold",
    },
    {
      ledger_entry_id: 1,
      entry_type: "COMMISSION",
      available_delta: "0.40",
      held_delta: "0.00",
      description: "Commission",
    },
  ];

  const ledgerService = createLedgerService({
    async getBalances() {
      return mockBalances;
    },
    async listEntries() {
      return rows;
    },
  });

  const entries = await ledgerService.listEntries(1);

  assert.equal(entries[0].amount, "10.50");
  assert.equal(entries[0].status, "COMPLETED");
  assert.equal(entries[1].amount, "25.00");
  assert.equal(entries[1].status, "UNKNOWN");
  assert.equal(entries[2].amount, "0.40");
  assert.equal(entries[2].entry_type, "COMMISSION");
});
