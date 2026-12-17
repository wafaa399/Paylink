const test = require("node:test");
const assert = require("node:assert/strict");

const createLedgerRepository = require("../src/modules/ledger/ledger.repository");

const TRANSACTION_SQL =
  /^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT)/;

function createMockClient({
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

      if (TRANSACTION_SQL.test(sql)) {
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

      if (sql.includes("FROM wallet") && sql.includes("FOR UPDATE")) {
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

  return {
    client,
    queries,
    isReleased: () => released,
  };
}

function createPoolThatMustNotBeUsed() {
  return {
    async connect() {
      throw new Error("pool.connect() must not be called when a client is passed");
    },
  };
}

function createEntryData(overrides = {}) {
  return {
    walletId: 1,
    idempotencyKey: "hold-001",
    entryType: "HOLD",
    availableDelta: "-200.00",
    heldDelta: "200.00",
    description: "Test hold",
    ...overrides,
  };
}

test("does not open its own transaction when the caller passes a client", async () => {
  const mock = createMockClient();
  const repository = createLedgerRepository(createPoolThatMustNotBeUsed());

  const entry = await repository.createEntry(createEntryData(), {
    client: mock.client,
  });

  assert.equal(entry.ledger_entry_id, 1);

  assert.equal(
    mock.queries.some((query) => query.sql === "BEGIN"),
    false,
  );

  assert.equal(
    mock.queries.some((query) => query.sql === "COMMIT"),
    false,
  );

  assert.equal(
    mock.queries.some((query) => query.sql === "ROLLBACK"),
    false,
  );

  assert.ok(
    mock.queries.some((query) => query.sql.startsWith("SAVEPOINT ")),
  );

  assert.ok(
    mock.queries.some((query) => query.sql.startsWith("RELEASE SAVEPOINT ")),
  );

  assert.equal(mock.isReleased(), false);
});

test("never releases a client it does not own", async () => {
  const mock = createMockClient({ updatedWallet: null });
  const repository = createLedgerRepository(createPoolThatMustNotBeUsed());

  await assert.rejects(
    repository.createEntry(createEntryData(), { client: mock.client }),
    { message: "Insufficient wallet balance" },
  );

  assert.equal(mock.isReleased(), false);
});

test("rolls back to its savepoint so the caller transaction survives", async () => {
  const mock = createMockClient({ updatedWallet: null });
  const repository = createLedgerRepository(createPoolThatMustNotBeUsed());

  await assert.rejects(
    repository.createEntry(createEntryData(), { client: mock.client }),
    { message: "Insufficient wallet balance" },
  );

  const rollbackToSavepointIndex = mock.queries.findIndex((query) =>
    query.sql.startsWith("ROLLBACK TO SAVEPOINT "),
  );

  assert.ok(rollbackToSavepointIndex !== -1);

  assert.equal(
    mock.queries.some((query) => query.sql === "ROLLBACK"),
    false,
  );

  assert.equal(
    mock.queries.at(-1).sql.startsWith("RELEASE SAVEPOINT "),
    true,
  );
});

test("rejects a reused idempotency key without aborting the caller transaction", async () => {
  const mock = createMockClient({
    existingEntry: {
      ledger_entry_id: 1,
      same_request: false,
    },
  });

  const repository = createLedgerRepository(createPoolThatMustNotBeUsed());

  await assert.rejects(
    repository.createEntry(createEntryData(), { client: mock.client }),
    { message: "Idempotency key already used" },
  );

  assert.equal(
    mock.queries.some((query) => query.sql.startsWith("ROLLBACK TO SAVEPOINT ")),
    true,
  );

  assert.equal(
    mock.queries.some((query) => query.sql === "ROLLBACK"),
    false,
  );
});

test("returns the existing entry inside the caller transaction", async () => {
  const mock = createMockClient({
    existingEntry: {
      ledger_entry_id: 7,
      wallet_id: 1,
      idempotency_key: "hold-001",
      entry_type: "HOLD",
      available_delta: "-200.00",
      held_delta: "200.00",
      description: "Test hold",
      same_request: true,
    },
  });

  const repository = createLedgerRepository(createPoolThatMustNotBeUsed());

  const entry = await repository.createEntry(createEntryData(), {
    client: mock.client,
  });

  assert.equal(entry.ledger_entry_id, 7);
  assert.equal(entry.same_request, undefined);

  assert.equal(
    mock.queries.some((query) => query.sql.includes("INSERT INTO ledger_entry")),
    false,
  );

  assert.equal(
    mock.queries.some((query) => query.sql.startsWith("RELEASE SAVEPOINT ")),
    true,
  );
});

test("uses a distinct savepoint for every call", async () => {
  const first = createMockClient();
  const second = createMockClient();
  const repository = createLedgerRepository(createPoolThatMustNotBeUsed());

  await repository.createEntry(createEntryData(), { client: first.client });
  await repository.createEntry(createEntryData(), { client: second.client });

  const firstSavepoint = first.queries.find((query) =>
    query.sql.startsWith("SAVEPOINT "),
  ).sql;

  const secondSavepoint = second.queries.find((query) =>
    query.sql.startsWith("SAVEPOINT "),
  ).sql;

  assert.notEqual(firstSavepoint, secondSavepoint);
});

test("keeps using its own transaction when no client is passed", async () => {
  const mock = createMockClient();
  const pool = {
    async connect() {
      return mock.client;
    },
  };

  const repository = createLedgerRepository(pool);

  await repository.createEntry(createEntryData());

  assert.equal(mock.queries[0].sql, "BEGIN");
  assert.equal(mock.queries.at(-1).sql, "COMMIT");
  assert.equal(mock.isReleased(), true);

  assert.equal(
    mock.queries.some((query) => query.sql.startsWith("SAVEPOINT ")),
    false,
  );
});
