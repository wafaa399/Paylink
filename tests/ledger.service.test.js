const test = require("node:test");
const assert = require("node:assert/strict");

const createLedgerService = require("../src/modules/ledger/ledger.service");

function createMockRepository() {
  return {
    createEntry: async (entry) => entry,
  };
}

test("HOLD moves money from available to held", async () => {
  const service = createLedgerService(createMockRepository());

  const result = await service.createEntry({
    walletId: 1,
    idempotencyKey: "hold-001",
    entryType: "HOLD",
    amount: "200.00",
  });

  assert.equal(result.availableDelta, "-200.00");
  assert.equal(result.heldDelta, "200.00");
});

test("RELEASE moves money from held to available", async () => {
  const service = createLedgerService(createMockRepository());

  const result = await service.createEntry({
    walletId: 1,
    idempotencyKey: "release-001",
    entryType: "RELEASE",
    amount: "200.00",
  });

  assert.equal(result.availableDelta, "200.00");
  assert.equal(result.heldDelta, "-200.00");
});

test("DEBIT deducts money from held balance", async () => {
  const service = createLedgerService(createMockRepository());

  const result = await service.createEntry({
    walletId: 1,
    idempotencyKey: "debit-001",
    entryType: "DEBIT",
    amount: "200.00",
  });

  assert.equal(result.availableDelta, "0.00");
  assert.equal(result.heldDelta, "-200.00");
});

test("CREDIT adds money to available balance", async () => {
  const service = createLedgerService(createMockRepository());

  const result = await service.createEntry({
    walletId: 1,
    idempotencyKey: "credit-001",
    entryType: "CREDIT",
    amount: "100.50",
  });

  assert.equal(result.availableDelta, "100.50");
  assert.equal(result.heldDelta, "0.00");
});

test("REFUND adds money to available balance", async () => {
  const service = createLedgerService(createMockRepository());

  const result = await service.createEntry({
    walletId: 1,
    idempotencyKey: "refund-001",
    entryType: "REFUND",
    amount: "50.25",
  });

  assert.equal(result.availableDelta, "50.25");
  assert.equal(result.heldDelta, "0.00");
});

test("COMMISSION adds money to available balance", async () => {
  const service = createLedgerService(createMockRepository());

  const result = await service.createEntry({
    walletId: 1,
    idempotencyKey: "commission-001",
    entryType: "COMMISSION",
    amount: "10.00",
  });

  assert.equal(result.availableDelta, "10.00");
  assert.equal(result.heldDelta, "0.00");
});

test("rejects invalid wallet ID", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 0,
      idempotencyKey: "test-001",
      entryType: "HOLD",
      amount: "100",
    }),
    { message: "Invalid wallet ID" },
  );
});

test("rejects invalid idempotency key", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 1,
      idempotencyKey: "",
      entryType: "HOLD",
      amount: "100",
    }),
    { message: "Invalid idempotency key" },
  );
});

test("rejects invalid entry type", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 1,
      idempotencyKey: "test-002",
      entryType: "INVALID",
      amount: "100",
    }),
    { message: "Invalid ledger entry type" },
  );
});

test("rejects zero amount", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 1,
      idempotencyKey: "test-003",
      entryType: "HOLD",
      amount: "0",
    }),
    { message: "Amount must be greater than zero" },
  );
});

test("rejects negative amount", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 1,
      idempotencyKey: "test-004",
      entryType: "HOLD",
      amount: "-100",
    }),
    { message: "Invalid amount" },
  );
});

test("rejects amount with more than two decimal places", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 1,
      idempotencyKey: "test-005",
      entryType: "HOLD",
      amount: "10.555",
    }),
    { message: "Invalid amount" },
  );
});

test("normalizes decimal amounts correctly", async () => {
  const service = createLedgerService(createMockRepository());

  const result = await service.createEntry({
    walletId: 1,
    idempotencyKey: "test-006",
    entryType: "HOLD",
    amount: "1.5",
  });

  assert.equal(result.availableDelta, "-1.50");
  assert.equal(result.heldDelta, "1.50");
});

function createCapturingRepository() {
  const calls = [];

  return {
    calls,
    async createEntry(entry, options) {
      calls.push({ entry, options });

      return entry;
    },
  };
}

test("forwards payment and refund references to the repository", async () => {
  const repository = createCapturingRepository();
  const service = createLedgerService(repository);

  await service.createEntry({
    walletId: 1,
    idempotencyKey: "reference-001",
    entryType: "HOLD",
    amount: "200.00",
    paymentId: 42,
    refundRequestId: 7,
  });

  assert.equal(repository.calls[0].entry.paymentId, 42);
  assert.equal(repository.calls[0].entry.refundRequestId, 7);
});

test("defaults missing references to null", async () => {
  const repository = createCapturingRepository();
  const service = createLedgerService(repository);

  await service.createEntry({
    walletId: 1,
    idempotencyKey: "reference-002",
    entryType: "CREDIT",
    amount: "10.00",
  });

  assert.equal(repository.calls[0].entry.paymentId, null);
  assert.equal(repository.calls[0].entry.refundRequestId, null);
});

test("rejects an invalid payment ID", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 1,
      idempotencyKey: "reference-003",
      entryType: "HOLD",
      amount: "10.00",
      paymentId: 0,
    }),
    { message: "Invalid payment ID" },
  );
});

test("rejects an invalid refund request ID", async () => {
  const service = createLedgerService(createMockRepository());

  await assert.rejects(
    service.createEntry({
      walletId: 1,
      idempotencyKey: "reference-004",
      entryType: "REFUND",
      amount: "10.00",
      refundRequestId: "not-a-number",
    }),
    { message: "Invalid refund request ID" },
  );
});

test("forwards the caller database client to the repository", async () => {
  const repository = createCapturingRepository();
  const service = createLedgerService(repository);
  const client = { query: async () => ({ rows: [] }) };

  await service.createEntry(
    {
      walletId: 1,
      idempotencyKey: "client-001",
      entryType: "HOLD",
      amount: "10.00",
    },
    { client },
  );

  assert.equal(repository.calls[0].options.client, client);
});

test("preserves PostgreSQL BIGINT IDs across ledger writes and reads", async () => {
  const walletId = "9007199254740993";
  const repository = createCapturingRepository();
  repository.getBalances = async (id) => {
    assert.equal(id, walletId);
    return { available_balance: "0.00", held_balance: "0.00" };
  };
  repository.listEntries = async (id) => {
    assert.equal(id, walletId);
    return [];
  };
  const service = createLedgerService(repository);
  const entry = await service.createEntry({
    walletId,
    idempotencyKey: "large-ids",
    entryType: "CREDIT",
    amount: "10.00",
    paymentId: "9007199254740992",
    refundRequestId: 9007199254740993n,
    topUpId: "9223372036854775807",
  });

  assert.equal(entry.walletId, walletId);
  assert.equal(entry.paymentId, "9007199254740992");
  assert.equal(entry.refundRequestId, "9007199254740993");
  assert.equal(entry.topUpId, "9223372036854775807");
  await service.getBalances(walletId);
  await service.listEntries(walletId);
});

test("rejects unsafe numbers and invalid BIGINT IDs before writing", async () => {
  const repository = createCapturingRepository();
  const service = createLedgerService(repository);
  const input = { walletId: 1, idempotencyKey: "invalid-id", entryType: "HOLD", amount: "1.00" };

  for (const id of [Number.MAX_SAFE_INTEGER + 1, "9223372036854775808", "1e3", true]) {
    await assert.rejects(service.createEntry({ ...input, walletId: id }), /Invalid wallet ID/);
    await assert.rejects(service.createEntry({ ...input, paymentId: id }), /Invalid payment ID/);
  }
  assert.equal(repository.calls.length, 0);
});
