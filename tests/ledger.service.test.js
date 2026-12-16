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