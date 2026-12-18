const test = require("node:test");
const assert = require("node:assert/strict");

const createWalletInterface = require("../src/modules/wallet/wallet.interface");
const createLedgerService = require("../src/modules/ledger/ledger.service");

function createMockLedgerService() {
  const calls = [];

  return {
    calls,
    service: {
      async createEntry(data, options) {
        calls.push({ data, options });

        return { ...data };
      },
    },
  };
}

function createMockWalletService() {
  const calls = [];

  return {
    calls,
    service: {
      async getWalletByCustomerId(customerId) {
        calls.push(customerId);

        return { wallet_id: 10, customer_id: customerId };
      },
    },
  };
}

function createInterface(ledgerService = createMockLedgerService().service) {
  return createWalletInterface({
    ledgerService,
    walletService: createMockWalletService().service,
  });
}

const operations = [
  ["hold", "HOLD"],
  ["release", "RELEASE"],
  ["debit", "DEBIT"],
  ["credit", "CREDIT"],
  ["refund", "REFUND"],
  ["commission", "COMMISSION"],
];

for (const [method, entryType] of operations) {
  test(`${method} creates a ${entryType} ledger entry`, async () => {
    const ledger = createMockLedgerService();
    const wallet = createWalletInterface({
      ledgerService: ledger.service,
      walletService: createMockWalletService().service,
    });

    const entry = await wallet[method]({
      walletId: 1,
      amount: "200.00",
      idempotencyKey: "test-key",
      description: "Test entry",
    });

    assert.equal(ledger.calls.length, 1);
    assert.equal(ledger.calls[0].data.entryType, entryType);
    assert.equal(ledger.calls[0].data.amount, "200.00");
    assert.equal(ledger.calls[0].data.walletId, 1);
    assert.equal(entry.entryType, entryType);
  });
}

test("passes the caller database client to the ledger", async () => {
  const ledger = createMockLedgerService();
  const wallet = createWalletInterface({
    ledgerService: ledger.service,
    walletService: createMockWalletService().service,
  });

  const client = { query: async () => ({ rows: [] }) };

  await wallet.hold({
    walletId: 1,
    amount: "200.00",
    idempotencyKey: "test-key",
    client,
  });

  assert.equal(ledger.calls[0].options.client, client);
});

test("passes payment, refund and top-up references to the ledger", async () => {
  const ledger = createMockLedgerService();
  const wallet = createWalletInterface({
    ledgerService: ledger.service,
    walletService: createMockWalletService().service,
  });

  await wallet.hold({
    walletId: 1,
    amount: "200.00",
    idempotencyKey: "test-key",
    paymentId: 42,
  });

  assert.equal(ledger.calls[0].data.paymentId, 42);

  await wallet.refund({
    walletId: 1,
    amount: "200.00",
    idempotencyKey: "test-key-2",
    refundRequestId: 9,
  });

  assert.equal(ledger.calls[1].data.refundRequestId, 9);

  await wallet.credit({
    walletId: 1,
    amount: "200.00",
    idempotencyKey: "test-key-3",
    topUpId: 17,
  });

  assert.equal(ledger.calls[2].data.topUpId, 17);
});

test("capturing a payment with a free promotion posts only the bill", async () => {
  const ledger = createMockLedgerService();
  const wallet = createInterface(ledger.service);
  await wallet.capture({}, {
    status: "COMPLETED",
    payment_id: 42,
    wallet_id: 1,
    bill_amount: "20.00",
    fee_amount: "0.00",
    total_amount: "20.00",
  });

  assert.equal(ledger.calls.length, 1);
  assert.equal(ledger.calls[0].data.entryType, "DEBIT");
  assert.equal(ledger.calls[0].data.amount, "20.00");
});

test("builds namespaced idempotency keys", () => {
  const wallet = createInterface();

  assert.equal(wallet.keys.hold(42), "payment:42:hold");
  assert.equal(wallet.keys.release(42), "payment:42:release");
  assert.equal(wallet.keys.debit(42), "payment:42:debit");
  assert.equal(wallet.keys.commission(42), "payment:42:commission");
  assert.equal(wallet.keys.refund(7), "refund:7");
  assert.equal(wallet.keys.topUp("abc"), "topup:abc");
});

test("rejects a non positive amount using the ledger rules", async () => {
  const wallet = createInterface(createLedgerService({
    async createEntry(data) {
      return data;
    },
  }));

  await assert.rejects(
    wallet.credit({
      walletId: 1,
      amount: "0",
      idempotencyKey: "zero-amount",
    }),
    { message: "Amount must be greater than zero" },
  );

  await assert.rejects(
    wallet.credit({
      walletId: 1,
      amount: "-5.00",
      idempotencyKey: "negative-amount",
    }),
    { message: "Invalid amount" },
  );

  await assert.rejects(
    wallet.credit({
      walletId: 1,
      amount: "1.234",
      idempotencyKey: "too-many-decimals",
    }),
    { message: "Invalid amount" },
  );
});

test("requires an idempotency key for every operation", async () => {
  const wallet = createInterface(createLedgerService({
    async createEntry(data) {
      return data;
    },
  }));

  await assert.rejects(
    wallet.debit({ walletId: 1, amount: "10.00" }),
    { message: "Invalid idempotency key" },
  );
});

test("resolves a wallet by customer ID through the wallet service", async () => {
  const walletService = createMockWalletService();
  const wallet = createWalletInterface({
    ledgerService: createMockLedgerService().service,
    walletService: walletService.service,
  });

  const result = await wallet.getWalletByCustomerId(5);

  assert.equal(result.customer_id, 5);
  assert.deepEqual(walletService.calls, [5]);
});
