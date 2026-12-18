const test = require("node:test");
const assert = require("node:assert/strict");

const createLedgerRepository = require("../src/modules/ledger/ledger.repository");

function createMockPool({
  existingEntry = null,
  wallet = {
    wallet_id: 1,
    status: "ACTIVE",
  },
  updatedWallet = {
    wallet_id: 1,
    cached_available_balance: "800.00",
    cached_held_balance: "200.00",
  },
} = {}) {
  const queries = [];
  let released = false;

  const client = {
    async query(sql, params = []) {
      queries.push({ sql, params });

      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return { rows: [] };
      }

      if (sql.includes("pg_advisory_xact_lock")) {
        return { rows: [] };
      }

      if (sql.includes("INSERT INTO audit_log")) {
        return { rowCount: 1 };
      }

      if (sql.includes("FROM ledger_entry")) {
        return {
          rows: existingEntry ? [existingEntry] : [],
        };
      }

      if (sql.includes("FROM wallet") && /FOR (NO KEY )?UPDATE/.test(sql)) {
        return {
          rows: wallet ? [wallet] : [],
        };
      }

      if (sql.includes("INSERT INTO ledger_entry")) {
        return {
          rows: [
            {
              ledger_entry_id: 1,
              wallet_id: 1,
              idempotency_key: "hold-001",
              entry_type: "HOLD",
              available_delta: "-200.00",
              held_delta: "200.00",
              description: "Test hold",
            },
          ],
        };
      }

      if (sql.includes("UPDATE wallet")) {
        return {
          rows: updatedWallet ? [updatedWallet] : [],
        };
      }

      throw new Error(`Unexpected query: ${sql}`);
    },

    release() {
      released = true;
    },
  };

  const pool = {
    async connect() {
      return client;
    },
  };

  return {
    pool,
    queries,
    isReleased: () => released,
  };
}

function createEntryData() {
  return {
    walletId: 1,
    idempotencyKey: "hold-001",
    entryType: "HOLD",
    availableDelta: "-200.00",
    heldDelta: "200.00",
    description: "Test hold",
  };
}

test("creates a ledger entry successfully", async () => {
  const mock = createMockPool();
  const repository = createLedgerRepository(mock.pool);

  const result = await repository.createEntry(createEntryData());

  assert.equal(result.ledger_entry_id, 1);

  assert.ok(
    mock.queries.some((query) =>
      query.sql.includes("INSERT INTO ledger_entry"),
    ),
  );

  assert.ok(
    mock.queries.some((query) =>
      query.sql.includes("UPDATE wallet"),
    ),
  );

  assert.equal(
    mock.queries.at(-1).sql,
    "COMMIT",
  );

  assert.equal(mock.isReleased(), true);
});

test("locks the idempotency key before checking existing entries", async () => {
  const mock = createMockPool();
  const repository = createLedgerRepository(mock.pool);

  await repository.createEntry(createEntryData());

  const lockIndex = mock.queries.findIndex((query) =>
    query.sql.includes("pg_advisory_xact_lock"),
  );

  const checkIndex = mock.queries.findIndex((query) =>
    query.sql.includes("FROM ledger_entry"),
  );

  assert.ok(lockIndex !== -1);
  assert.ok(checkIndex > lockIndex);
});

test("returns existing entry when the same request is repeated", async () => {
  const existingEntry = {
    ledger_entry_id: 1,
    wallet_id: 1,
    idempotency_key: "hold-001",
    entry_type: "HOLD",
    available_delta: "-200.00",
    held_delta: "200.00",
    description: "Test hold",
    same_request: true,
  };

  const mock = createMockPool({ existingEntry });
  const repository = createLedgerRepository(mock.pool);

  const result = await repository.createEntry(createEntryData());

  assert.equal(result.ledger_entry_id, 1);
  assert.equal(result.same_request, undefined);

  assert.equal(
    mock.queries.some((query) =>
      query.sql.includes("INSERT INTO ledger_entry"),
    ),
    false,
  );

  assert.equal(
    mock.queries.at(-1).sql,
    "COMMIT",
  );

  assert.equal(mock.isReleased(), true);
});

test("rejects an idempotency key used with a different request", async () => {
  const existingEntry = {
    ledger_entry_id: 1,
    same_request: false,
  };

  const mock = createMockPool({ existingEntry });
  const repository = createLedgerRepository(mock.pool);

  await assert.rejects(
    repository.createEntry(createEntryData()),
    { message: "Idempotency key already used" },
  );

  assert.equal(
    mock.queries.at(-1).sql,
    "ROLLBACK",
  );

  assert.equal(mock.isReleased(), true);
});

test("rejects when wallet does not exist", async () => {
  const mock = createMockPool({ wallet: null });
  const repository = createLedgerRepository(mock.pool);

  await assert.rejects(
    repository.createEntry(createEntryData()),
    { message: "Wallet not found" },
  );

  assert.equal(
    mock.queries.at(-1).sql,
    "ROLLBACK",
  );

  assert.equal(mock.isReleased(), true);
});

test("rejects when wallet is not active", async () => {
  const mock = createMockPool({
    wallet: {
      wallet_id: 1,
      status: "FROZEN",
    },
  });

  const repository = createLedgerRepository(mock.pool);

  await assert.rejects(
    repository.createEntry(createEntryData()),
    { message: "Wallet is not active" },
  );

  assert.equal(
    mock.queries.at(-1).sql,
    "ROLLBACK",
  );

  assert.equal(mock.isReleased(), true);
});

test("rejects when wallet has insufficient balance", async () => {
  const mock = createMockPool({
    updatedWallet: null,
  });

  const repository = createLedgerRepository(mock.pool);

  await assert.rejects(
    repository.createEntry(createEntryData()),
    { message: "Insufficient wallet balance" },
  );

  assert.equal(
    mock.queries.at(-1).sql,
    "ROLLBACK",
  );

  assert.equal(mock.isReleased(), true);
});

test("uses a database transaction for every new entry", async () => {
  const mock = createMockPool();
  const repository = createLedgerRepository(mock.pool);

  await repository.createEntry(createEntryData());

  assert.equal(mock.queries[0].sql, "BEGIN");

  assert.equal(
    mock.queries.at(-1).sql,
    "COMMIT",
  );
});

test("releases the database client after successful execution", async () => {
  const mock = createMockPool();
  const repository = createLedgerRepository(mock.pool);

  await repository.createEntry(createEntryData());

  assert.equal(mock.isReleased(), true);
});

test("releases the database client after a failed execution", async () => {
  const mock = createMockPool({ wallet: null });
  const repository = createLedgerRepository(mock.pool);

  await assert.rejects(
    repository.createEntry(createEntryData()),
  );

  assert.equal(mock.isReleased(), true);
});

test("stores payment and refund references on the ledger entry", async () => {
  const mock = createMockPool();
  const repository = createLedgerRepository(mock.pool);

  await repository.createEntry({
    ...createEntryData(),
    paymentId: 42,
    refundRequestId: null,
  });

  const insert = mock.queries.find((query) =>
    query.sql.includes("INSERT INTO ledger_entry"),
  );

  assert.ok(mock.queries.some(({ sql }) => sql.includes("FOR NO KEY UPDATE")));
  assert.match(insert.sql, /payment_id/);
  assert.match(insert.sql, /refund_request_id/);
  assert.match(insert.sql, /top_up_id/);
  assert.deepEqual(insert.params.slice(-3), [42, null, null]);
});

test("includes references in the idempotency same request comparison", async () => {
  const mock = createMockPool();
  const repository = createLedgerRepository(mock.pool);

  await repository.createEntry(createEntryData());

  const lookup = mock.queries.find((query) =>
    query.sql.includes("FROM ledger_entry"),
  );

  assert.match(lookup.sql, /payment_id IS NOT DISTINCT FROM/);
  assert.match(lookup.sql, /refund_request_id IS NOT DISTINCT FROM/);
});