const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const pool = require("./helpers/test-db");
const createLedgerRepository = require("../src/modules/ledger/ledger.repository");

const ledgerRepository = createLedgerRepository(pool);

test("HOLD creates a ledger entry and updates wallet balances", async () => {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Ledger Integration Test", "CUSTOMER"],
  );

  const customerId = customerResult.rows[0].customer_id;

  const walletResult = await pool.query(
    `INSERT INTO wallet (
      customer_id,
      cached_available_balance,
      cached_held_balance
    )
    VALUES ($1, $2, $3)
    RETURNING wallet_id`,
    [customerId, 100, 0],
  );

  const walletId = walletResult.rows[0].wallet_id;

  const entry = await ledgerRepository.createEntry({
    walletId,
    idempotencyKey: randomUUID(),
    entryType: "HOLD",
    availableDelta: "-25.00",
    heldDelta: "25.00",
    description: "Integration test HOLD",
  });

  assert.equal(entry.entry_type, "HOLD");
  assert.equal(entry.available_delta, "-25.00");
  assert.equal(entry.held_delta, "25.00");

  const updatedWallet = await pool.query(
    `SELECT cached_available_balance, cached_held_balance
     FROM wallet
     WHERE wallet_id = $1`,
    [walletId],
  );

  assert.equal(updatedWallet.rows[0].cached_available_balance, "75.00");
  assert.equal(updatedWallet.rows[0].cached_held_balance, "25.00");
});

test("Idempotency prevents duplicate balance updates", async () => {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Idempotency Integration Test", "CUSTOMER"],
  );

  const walletResult = await pool.query(
    `INSERT INTO wallet (customer_id, cached_available_balance)
     VALUES ($1, $2)
     RETURNING wallet_id`,
    [customerResult.rows[0].customer_id, 100],
  );

  const walletId = walletResult.rows[0].wallet_id;
  const idempotencyKey = randomUUID();

  const request = {
    walletId,
    idempotencyKey,
    entryType: "HOLD",
    availableDelta: "-30.00",
    heldDelta: "30.00",
    description: "Idempotency integration test",
  };

  const firstEntry = await ledgerRepository.createEntry(request);
  const secondEntry = await ledgerRepository.createEntry(request);

  assert.equal(firstEntry.ledger_entry_id, secondEntry.ledger_entry_id);

  const wallet = await pool.query(
    `SELECT cached_available_balance, cached_held_balance
     FROM wallet
     WHERE wallet_id = $1`,
    [walletId],
  );

  assert.equal(wallet.rows[0].cached_available_balance, "70.00");
  assert.equal(wallet.rows[0].cached_held_balance, "30.00");

  const entries = await pool.query(
    "SELECT COUNT(*) FROM ledger_entry WHERE idempotency_key = $1",
    [idempotencyKey],
  );

  assert.equal(entries.rows[0].count, "1");
});

test("Insufficient balance rejects HOLD without changing wallet or ledger", async () => {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Insufficient Balance Test", "CUSTOMER"],
  );

  const walletResult = await pool.query(
    `INSERT INTO wallet (customer_id, cached_available_balance)
     VALUES ($1, $2)
     RETURNING wallet_id`,
    [customerResult.rows[0].customer_id, 100],
  );

  const walletId = walletResult.rows[0].wallet_id;
  const idempotencyKey = randomUUID();

  await assert.rejects(
    ledgerRepository.createEntry({
      walletId,
      idempotencyKey,
      entryType: "HOLD",
      availableDelta: "-150.00",
      heldDelta: "150.00",
      description: "Insufficient balance test",
    }),
    { message: "Insufficient wallet balance" },
  );

  const wallet = await pool.query(
    `SELECT cached_available_balance, cached_held_balance
     FROM wallet
     WHERE wallet_id = $1`,
    [walletId],
  );

  assert.equal(wallet.rows[0].cached_available_balance, "100.00");
  assert.equal(wallet.rows[0].cached_held_balance, "0.00");

  const entries = await pool.query(
    "SELECT COUNT(*) FROM ledger_entry WHERE idempotency_key = $1",
    [idempotencyKey],
  );

  assert.equal(entries.rows[0].count, "0");
});

test("Reusing idempotency key with different request is rejected", async () => {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Different Request Test", "CUSTOMER"],
  );

  const walletResult = await pool.query(
    `INSERT INTO wallet (customer_id, cached_available_balance)
     VALUES ($1, $2)
     RETURNING wallet_id`,
    [customerResult.rows[0].customer_id, 100],
  );

  const walletId = walletResult.rows[0].wallet_id;
  const idempotencyKey = randomUUID();

  const firstRequest = {
    walletId,
    idempotencyKey,
    entryType: "HOLD",
    availableDelta: "-30.00",
    heldDelta: "30.00",
    description: "First request",
  };

  await ledgerRepository.createEntry(firstRequest);

  await assert.rejects(
    ledgerRepository.createEntry({
      ...firstRequest,
      availableDelta: "-50.00",
      heldDelta: "50.00",
      description: "Different request",
    }),
    { message: "Idempotency key already used" },
  );

  const wallet = await pool.query(
    `SELECT cached_available_balance, cached_held_balance
     FROM wallet
     WHERE wallet_id = $1`,
    [walletId],
  );

  assert.equal(wallet.rows[0].cached_available_balance, "70.00");
  assert.equal(wallet.rows[0].cached_held_balance, "30.00");
});

test("Creating entry for nonexistent wallet is rejected", async () => {
  await assert.rejects(
    ledgerRepository.createEntry({
      walletId: 999999999,
      idempotencyKey: randomUUID(),
      entryType: "HOLD",
      availableDelta: "-10.00",
      heldDelta: "10.00",
      description: "Nonexistent wallet test",
    }),
    { message: "Wallet not found" },
  );
});

test("Creating entry for frozen wallet is rejected", async () => {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Frozen Wallet Test", "CUSTOMER"],
  );

  const walletResult = await pool.query(
    `INSERT INTO wallet (
      customer_id,
      cached_available_balance,
      status
    )
    VALUES ($1, $2, $3)
    RETURNING wallet_id`,
    [customerResult.rows[0].customer_id, 100, "FROZEN"],
  );

  await assert.rejects(
    ledgerRepository.createEntry({
      walletId: walletResult.rows[0].wallet_id,
      idempotencyKey: randomUUID(),
      entryType: "HOLD",
      availableDelta: "-10.00",
      heldDelta: "10.00",
      description: "Frozen wallet test",
    }),
    { message: "Wallet is not active" },
  );
});

test("Concurrent duplicate requests create only one ledger entry", async () => {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Concurrent Idempotency Test", "CUSTOMER"],
  );

  const walletResult = await pool.query(
    `INSERT INTO wallet (customer_id, cached_available_balance)
     VALUES ($1, $2)
     RETURNING wallet_id`,
    [customerResult.rows[0].customer_id, 100],
  );

  const walletId = walletResult.rows[0].wallet_id;
  const idempotencyKey = randomUUID();

  const request = {
    walletId,
    idempotencyKey,
    entryType: "HOLD",
    availableDelta: "-40.00",
    heldDelta: "40.00",
    description: "Concurrent idempotency test",
  };

  const [firstEntry, secondEntry] = await Promise.all([
    ledgerRepository.createEntry(request),
    ledgerRepository.createEntry(request),
  ]);

  assert.equal(firstEntry.ledger_entry_id, secondEntry.ledger_entry_id);

  const wallet = await pool.query(
    `SELECT cached_available_balance, cached_held_balance
     FROM wallet WHERE wallet_id = $1`,
    [walletId],
  );

  assert.equal(wallet.rows[0].cached_available_balance, "60.00");
  assert.equal(wallet.rows[0].cached_held_balance, "40.00");

  const entries = await pool.query(
    "SELECT COUNT(*) FROM ledger_entry WHERE idempotency_key = $1",
    [idempotencyKey],
  );

  assert.equal(entries.rows[0].count, "1");
});

test("Concurrent holds cannot overspend wallet balance", async () => {
  const customerResult = await pool.query(
    `INSERT INTO customer (full_name, customer_type)
     VALUES ($1, $2)
     RETURNING customer_id`,
    ["Concurrent Holds Test", "CUSTOMER"],
  );

  const walletResult = await pool.query(
    `INSERT INTO wallet (customer_id, cached_available_balance)
     VALUES ($1, $2)
     RETURNING wallet_id`,
    [customerResult.rows[0].customer_id, 100],
  );

  const walletId = walletResult.rows[0].wallet_id;

  const createHold = (key) =>
    ledgerRepository.createEntry({
      walletId,
      idempotencyKey: key,
      entryType: "HOLD",
      availableDelta: "-70.00",
      heldDelta: "70.00",
      description: "Concurrent hold test",
    });

  const results = await Promise.allSettled([
    createHold(randomUUID()),
    createHold(randomUUID()),
  ]);

  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );

  assert.equal(
    results.filter((result) => result.status === "rejected").length,
    1,
  );

  const rejectedResult = results.find(
    (result) => result.status === "rejected",
  );

  assert.equal(rejectedResult.reason.message, "Insufficient wallet balance");

  const wallet = await pool.query(
    `SELECT cached_available_balance, cached_held_balance
     FROM wallet WHERE wallet_id = $1`,
    [walletId],
  );

  assert.equal(wallet.rows[0].cached_available_balance, "30.00");
  assert.equal(wallet.rows[0].cached_held_balance, "70.00");

  const entries = await pool.query(
    "SELECT COUNT(*) FROM ledger_entry WHERE wallet_id = $1",
    [walletId],
  );

  assert.equal(entries.rows[0].count, "1");
});

test.after(async () => {
  await pool.end();
});