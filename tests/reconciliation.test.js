const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");
const createApp = require("../src/app");
const {
  createReconciliationService,
  reconcile,
  parseSettlementFile,
  detectFormat,
  SettlementParseError,
  toCents,
  formatCents,
  RECONCILIATION_RESULTS
} = require("../src/modules/reconciliation");

const settlementDate = "2026-12-16";
const fixedClock = () => new Date("2026-12-17T08:00:00.000Z");

const payments = [
  {
    payment_id: 1,
    payment_reference: "PL-001",
    bill_amount: "100.00",
    total_amount: "105.00",
    status: "COMPLETED",
    created_at: "2026-12-16T09:00:00.000Z"
  },
  {
    payment_id: 2,
    payment_reference: "PL-002",
    bill_amount: "250.50",
    total_amount: "255.50",
    status: "COMPLETED",
    created_at: "2026-12-16T10:00:00.000Z"
  },
  {
    payment_id: 3,
    payment_reference: "PL-003",
    bill_amount: "75.00",
    total_amount: "80.00",
    status: "COMPLETED",
    created_at: "2026-12-16T11:00:00.000Z"
  }
];

function createFakeRepository(options = {}) {
  const {
    biller = { biller_id: 5, name: "ElectroCo", status: "ACTIVE" },
    systemPayments = payments,
    failCreateReport = null
  } = options;

  const calls = [];
  const state = {
    settlementFiles: [],
    reports: [],
    items: []
  };
  let nextSettlementId = 0;
  let nextReportId = 0;
  let nextItemId = 0;

  const repository = {
    calls,
    state,

    async findBillerById(billerId) {
      calls.push({ fn: "findBillerById", billerId });
      return biller && biller.biller_id === billerId ? biller : null;
    },

    async findCompletedPaymentsForSettlement(billerId, date) {
      calls.push({ fn: "findCompletedPaymentsForSettlement", billerId, date });
      return systemPayments;
    },

    async withTransaction(work) {
      calls.push({ fn: "withTransaction" });
      return work({ query: async () => ({ rows: [] }) });
    },

    async createSettlementFile(data, client) {
      assert.ok(client, "createSettlementFile should receive the transaction client");
      const row = {
        settlement_file_id: ++nextSettlementId,
        biller_id: data.billerId,
        settlement_date: data.settlementDate,
        file_name: data.fileName,
        record_count: data.recordCount,
        total_amount: data.totalAmount,
        received_at: data.receivedAt
      };
      state.settlementFiles.push(row);
      return row;
    },

    async createReport(data, client) {
      assert.ok(client, "createReport should receive the transaction client");

      if (failCreateReport) {
        throw failCreateReport;
      }

      const row = {
        report_id: ++nextReportId,
        settlement_file_id: data.settlementFileId,
        report_date: data.reportDate,
        matched_count: data.matchedCount,
        mismatched_count: data.mismatchedCount,
        missing_count: data.missingCount,
        total_discrepancy: data.totalDiscrepancy,
        generated_at: data.generatedAt
      };
      state.reports.push(row);
      return row;
    },

    async createItem(data, client) {
      assert.ok(client, "createItem should receive the transaction client");
      const row = {
        item_id: ++nextItemId,
        report_id: data.reportId,
        payment_id: data.paymentId,
        biller_txn_ref: data.billerTxnRef,
        settlement_amount: data.settlementAmount,
        system_amount: data.systemAmount,
        result: data.result
      };
      state.items.push(row);
      return row;
    },

    async findReportById(reportId) {
      const report = state.reports.find((item) => item.report_id === reportId);

      if (!report) {
        return null;
      }

      return {
        report,
        items: state.items.filter((item) => item.report_id === reportId)
      };
    }
  };

  return repository;
}

function createMockPool({
  biller = { biller_id: 5, name: "ElectroCo", status: "ACTIVE" },
  systemPayments = payments,
  failInsertReport = false
} = {}) {
  const queries = [];
  const transaction = [];
  let reportId = 0;
  let itemId = 0;

  async function answer(sql, params) {
    queries.push({ sql, params });

    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
      transaction.push(sql);
      return { rows: [] };
    }

    if (sql.includes("FROM biller")) {
      return { rows: biller && biller.biller_id === Number(params[0]) ? [biller] : [] };
    }

    if (sql.includes("FROM payment")) {
      return { rows: systemPayments };
    }

    if (sql.includes("INSERT INTO settlement_file")) {
      return {
        rows: [{
          settlement_file_id: 31,
          biller_id: params[0],
          settlement_date: params[1],
          file_name: params[2],
          record_count: params[3],
          total_amount: params[4],
          received_at: params[5]
        }]
      };
    }

    if (sql.includes("INSERT INTO reconciliation_report")) {
      if (failInsertReport) {
        throw new Error("insert report failed");
      }

      reportId += 1;
      return {
        rows: [{
          report_id: reportId,
          settlement_file_id: params[0],
          report_date: params[1],
          matched_count: params[2],
          mismatched_count: params[3],
          missing_count: params[4],
          total_discrepancy: params[5],
          generated_at: params[6]
        }]
      };
    }

    if (sql.includes("INSERT INTO reconciliation_item")) {
      itemId += 1;
      return {
        rows: [{
          item_id: itemId,
          report_id: params[0],
          payment_id: params[1],
          biller_txn_ref: params[2],
          settlement_amount: params[3],
          system_amount: params[4],
          result: params[5]
        }]
      };
    }

    if (sql.includes("FROM reconciliation_report")) {
      if (Number(params[0]) !== 1) {
        return { rows: [] };
      }

      return {
        rows: [{
          report_id: 1,
          settlement_file_id: 31,
          report_date: settlementDate,
          matched_count: 1,
          mismatched_count: 1,
          missing_count: 1,
          total_discrepancy: "175.00",
          generated_at: "2026-12-17T08:00:00.000Z"
        }]
      };
    }

    if (sql.includes("FROM reconciliation_item")) {
      return {
        rows: [{
          item_id: 1,
          report_id: 1,
          payment_id: 1,
          biller_txn_ref: "EC-TXN-1",
          settlement_amount: "100.00",
          system_amount: "100.00",
          result: "MATCHED"
        }]
      };
    }

    if (sql.includes("SELECT 1")) {
      return { rows: [{ "?column?": 1 }] };
    }

    throw new Error(`Unexpected query: ${sql}`);
  }

  const pool = {
    async query(sql, params = []) {
      return answer(sql, params);
    }
  };

  function createClient() {
    let released = false;

    return {
      query: answer,
      release() {
        released = true;
      },
      get released() {
        return released;
      }
    };
  }

  const clients = [];
  pool.connect = async () => {
    const client = createClient();
    clients.push(client);
    return client;
  };
  pool.queries = queries;
  pool.transaction = transaction;
  pool.clients = clients;

  return pool;
}

test("amount helpers convert between string amounts and exact cents", () => {
  assert.equal(toCents("350"), 35000);
  assert.equal(toCents("125.75"), 12575);
  assert.equal(toCents("0.5"), 50);
  assert.equal(toCents(10.25), 1025);
  assert.equal(formatCents(12575), "125.75");
  assert.equal(formatCents(5), "0.05");
  assert.throws(() => toCents("12.345"), /Invalid amount/);
  assert.throws(() => toCents("abc"), /Invalid amount/);
  assert.throws(() => toCents(-5), /Invalid amount/);
  assert.throws(() => toCents(null), /Invalid amount/);
  assert.throws(() => formatCents(-1), /Invalid cents/);
});

test("parseSettlementFile parses CSV with header aliases, quotes and CRLF", () => {
  const csv = [
    "\uFEFFPayment_Reference,Biller_Txn_Ref,Amount",
    "PL-001,EC-TXN-1,100.00",
    "\"PL-002\",\"EC,TXN-2\",\" 250.5 \"",
    "",
    " ,EC-TXN-3,42.10"
  ].join("\r\n");

  const records = parseSettlementFile(csv, "csv");

  assert.equal(records.length, 3);
  assert.deepEqual(records[0], {
    paymentReference: "PL-001",
    billerTxnRef: "EC-TXN-1",
    amount: "100.00"
  });
  assert.deepEqual(records[1], {
    paymentReference: "PL-002",
    billerTxnRef: "EC,TXN-2",
    amount: "250.50"
  });
  assert.deepEqual(records[2], {
    paymentReference: "",
    billerTxnRef: "EC-TXN-3",
    amount: "42.10"
  });
});

test("parseSettlementFile supports JSON arrays and wrapped records", () => {
  const arrayRecords = parseSettlementFile(JSON.stringify([
    { payment_reference: "PL-001", biller_txn_ref: "EC-1", amount: "100" }
  ]), "json");
  const wrappedRecords = parseSettlementFile({
    records: [
      { paymentReference: "PL-002", billerTxnRef: "EC-2", amount: 250.5 }
    ]
  }, "json");

  assert.equal(arrayRecords.length, 1);
  assert.equal(arrayRecords[0].amount, "100.00");
  assert.equal(wrappedRecords.length, 1);
  assert.equal(wrappedRecords[0].amount, "250.50");
});

test("parseSettlementFile rejects malformed files with clear errors", () => {
  assert.throws(() => parseSettlementFile("", "csv"), SettlementParseError);
  assert.throws(
    () => parseSettlementFile("payment_reference,biller_txn_ref\nPL-001,EC-1", "csv"),
    /missing the amount column/
  );
  assert.throws(
    () => parseSettlementFile("payment_reference,amount\nPL-001,abc", "csv"),
    /Row 2: invalid amount/
  );
  assert.throws(
    () => parseSettlementFile("payment_reference,amount\nPL-001,10\nPL-002,10,extra", "csv"),
    /too many columns/
  );
  assert.throws(
    () => parseSettlementFile("not json", "json"),
    /not valid JSON/
  );
  assert.throws(
    () => parseSettlementFile({ records: "nope" }, "json"),
    /records array/
  );
  assert.throws(
    () => parseSettlementFile([{ biller_txn_ref: "EC-1" }], "json"),
    /missing amount/
  );
  assert.throws(
    () => parseSettlementFile([{ amount: "10.00" }], "json"),
    /payment_reference or biller_txn_ref is required/
  );
  assert.throws(
    () => parseSettlementFile("\"unterminated", "csv"),
    /unterminated quoted field/
  );
  assert.throws(
    () => parseSettlementFile("x", "xml"),
    /Unsupported settlement file format/
  );
});

test("detectFormat prefers the explicit format and otherwise uses the extension", () => {
  assert.equal(detectFormat("settlement.CSV"), "csv");
  assert.equal(detectFormat("settlement.json"), "json");
  assert.equal(detectFormat("settlement.txt", "JSON"), "json");
  assert.equal(detectFormat("settlement"), null);
});

test("reconcile flags matched, mismatched, missing and duplicate records", () => {
  const result = reconcile({
    settlementRecords: [
      { paymentReference: "PL-001", billerTxnRef: "EC-1", amount: "100.00" },
      { paymentReference: "PL-002", billerTxnRef: "EC-2", amount: "240.00" },
      { paymentReference: "PL-404", billerTxnRef: "EC-404", amount: "30.00" },
      { paymentReference: "PL-001", billerTxnRef: "EC-1-DUP", amount: "100.00" },
      { paymentReference: "", billerTxnRef: "EC-UNKNOWN", amount: "12.50" }
    ],
    systemPayments: payments
  });

  assert.deepEqual(result.summary, {
    recordCount: 5,
    totalAmount: "482.50",
    matchedCount: 1,
    mismatchedCount: 3,
    missingCount: 2,
    totalDiscrepancy: "228.00"
  });

  assert.deepEqual(
    result.items.map((item) => ({
      ref: item.paymentId,
      result: item.result,
      settlement: item.settlementAmount,
      system: item.systemAmount
    })),
    [
      { ref: 1, result: RECONCILIATION_RESULTS.MATCHED, settlement: "100.00", system: "100.00" },
      { ref: 2, result: RECONCILIATION_RESULTS.AMOUNT_MISMATCH, settlement: "240.00", system: "250.50" },
      { ref: null, result: RECONCILIATION_RESULTS.MISSING_IN_SYSTEM, settlement: "30.00", system: null },
      { ref: 1, result: RECONCILIATION_RESULTS.DUPLICATE_IN_SETTLEMENT, settlement: "100.00", system: "100.00" },
      { ref: null, result: RECONCILIATION_RESULTS.UNMATCHED, settlement: "12.50", system: null },
      { ref: 3, result: RECONCILIATION_RESULTS.MISSING_IN_SETTLEMENT, settlement: null, system: "75.00" }
    ]
  );

  assert.equal(result.items[0].billerTxnRef, "EC-1");
  assert.equal(result.items[3].billerTxnRef, "EC-1-DUP");
  assert.equal(result.items[4].billerTxnRef, "EC-UNKNOWN");
});

test("reconcile returns zero discrepancy when everything matches", () => {
  const result = reconcile({
    settlementRecords: [
      { paymentReference: "PL-001", billerTxnRef: "EC-1", amount: "100" },
      { paymentReference: "PL-002", billerTxnRef: "EC-2", amount: "250.50" },
      { paymentReference: "PL-003", billerTxnRef: "EC-3", amount: "75" }
    ],
    systemPayments: payments
  });

  assert.deepEqual(result.summary, {
    recordCount: 3,
    totalAmount: "425.50",
    matchedCount: 3,
    mismatchedCount: 0,
    missingCount: 0,
    totalDiscrepancy: "0.00"
  });
  assert.ok(result.items.every((item) => item.result === RECONCILIATION_RESULTS.MATCHED));
});

test("reconcile uses bill_amount rather than total_amount including fees", () => {
  const result = reconcile({
    settlementRecords: [
      { paymentReference: "PL-001", billerTxnRef: "EC-1", amount: "105.00" }
    ],
    systemPayments: [payments[0]]
  });

  assert.equal(result.items[0].result, RECONCILIATION_RESULTS.AMOUNT_MISMATCH);
  assert.equal(result.items[0].systemAmount, "100.00");
  assert.equal(result.summary.totalDiscrepancy, "5.00");
});

test("service creates settlement file, report and items inside one transaction", async () => {
  const repository = createFakeRepository();
  const service = createReconciliationService({ repository, clock: fixedClock });

  const csv = "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00\nPL-002,EC-2,240.00";
  const result = await service.reconcileSettlementFile({
    billerId: 5,
    fileName: "electroco-2026-12-16.csv",
    settlementDate,
    content: csv
  });

  assert.equal(result.settlementFile.biller_id, 5);
  assert.equal(result.settlementFile.record_count, 2);
  assert.equal(result.settlementFile.total_amount, "340.00");
  assert.equal(result.settlementFile.received_at.toISOString(), "2026-12-17T08:00:00.000Z");

  assert.equal(result.report.settlement_file_id, result.settlementFile.settlement_file_id);
  assert.equal(result.report.report_date, settlementDate);
  assert.equal(result.report.matched_count, 1);
  assert.equal(result.report.mismatched_count, 1);
  assert.equal(result.report.missing_count, 1);
  assert.equal(result.report.total_discrepancy, "85.50");

  assert.deepEqual(
    result.items.map((item) => item.result),
    ["MATCHED", "AMOUNT_MISMATCH", "MISSING_IN_SETTLEMENT"]
  );
  assert.equal(result.items[2].payment_id, 3);
  assert.equal(repository.calls[0].fn, "findBillerById");
  assert.equal(repository.calls[1].fn, "findCompletedPaymentsForSettlement");
  assert.equal(repository.calls[1].date, settlementDate);
  assert.equal(repository.calls[2].fn, "withTransaction");
});

test("service accepts JSON files and derives the format from the extension", async () => {
  const repository = createFakeRepository();
  const service = createReconciliationService({ repository, clock: fixedClock });

  const result = await service.reconcileSettlementFile({
    billerId: 5,
    fileName: "electroco-2026-12-16.json",
    settlementDate,
    content: JSON.stringify([
      { payment_reference: "PL-001", biller_txn_ref: "EC-1", amount: "100.00" }
    ])
  });

  assert.equal(result.settlementFile.record_count, 1);
  assert.equal(result.report.matched_count, 1);
  assert.equal(result.report.missing_count, 2);
});

test("service rejects invalid input before touching the database", async () => {
  const repository = createFakeRepository();
  const service = createReconciliationService({ repository, clock: fixedClock });
  const base = {
    billerId: 5,
    fileName: "file.csv",
    settlementDate,
    content: "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00"
  };

  await assert.rejects(
    () => service.reconcileSettlementFile({ ...base, billerId: 0 }),
    /Invalid biller ID/
  );
  await assert.rejects(
    () => service.reconcileSettlementFile({ ...base, fileName: "  " }),
    /Settlement file name is required/
  );
  await assert.rejects(
    () => service.reconcileSettlementFile({ ...base, settlementDate: "2026-02-30" }),
    /Invalid settlement date/
  );
  await assert.rejects(
    () => service.reconcileSettlementFile({ ...base, fileName: "file.txt" }),
    /Unsupported settlement file format/
  );
  await assert.rejects(
    () => service.reconcileSettlementFile({ ...base, content: "payment_reference,amount\nPL-1,abc" }),
    SettlementParseError
  );
  assert.equal(repository.calls.length, 0);
});

test("service rejects an unknown biller and does not start a transaction", async () => {
  const repository = createFakeRepository({ biller: null });
  const service = createReconciliationService({ repository, clock: fixedClock });

  await assert.rejects(
    () => service.reconcileSettlementFile({
      billerId: 99,
      fileName: "file.csv",
      settlementDate,
      content: "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00"
    }),
    /Biller not found/
  );
  assert.deepEqual(repository.calls.map((call) => call.fn), ["findBillerById"]);
});

test("service propagates persistence errors so the transaction can roll back", async () => {
  const repository = createFakeRepository({ failCreateReport: new Error("db failure") });
  const service = createReconciliationService({ repository, clock: fixedClock });

  await assert.rejects(
    () => service.reconcileSettlementFile({
      billerId: 5,
      fileName: "file.csv",
      settlementDate,
      content: "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00"
    }),
    /db failure/
  );
});

test("service getReport validates the id and returns report with items", async () => {
  const repository = createFakeRepository();
  const service = createReconciliationService({ repository, clock: fixedClock });

  await service.reconcileSettlementFile({
    billerId: 5,
    fileName: "file.csv",
    settlementDate,
    content: "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00"
  });

  const found = await service.getReport(1);
  assert.equal(found.report.report_id, 1);
  assert.equal(found.items.length, 3);

  await assert.rejects(() => service.getReport("abc"), /Invalid report ID/);
  await assert.rejects(() => service.getReport(999), /Reconciliation report not found/);
});

test("POST /api/reconciliation/settlements stores a report and GET returns it", async () => {
  const pool = createMockPool();
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/reconciliation/settlements")
    .send({
      billerId: 5,
      fileName: "electroco.csv",
      settlementDate,
      content: "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00\nPL-002,EC-2,240.00"
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.status, "success");
  assert.equal(response.body.data.settlementFile.settlement_file_id, 31);
  assert.equal(response.body.data.report.report_id, 1);
  assert.equal(response.body.data.items.length, 3);
  assert.deepEqual(pool.transaction, ["BEGIN", "COMMIT"]);

  const insertQueries = pool.queries.filter((query) => query.sql.startsWith("INSERT INTO"));
  assert.deepEqual(
    insertQueries.map((query) => query.sql.match(/INSERT INTO (\w+)/)[1]),
    ["settlement_file", "reconciliation_report", "reconciliation_item", "reconciliation_item", "reconciliation_item"]
  );
  assert.ok(
    pool.queries.every((query) => !/UPDATE\s+(payment|ledger_entry)/i.test(query.sql)),
    "reconciliation must be report-only and never mutate payment or ledger_entry"
  );
  assert.equal(pool.clients[0].released, true);

  const reportResponse = await request(app).get("/api/reconciliation/reports/1");
  assert.equal(reportResponse.status, 200);
  assert.equal(reportResponse.body.data.report.report_id, 1);
  assert.equal(reportResponse.body.data.items.length, 1);
});

test("Hard Case #7: settlement amount discrepancy is reported without mutating payment or ledger", async () => {
  const payment = {
    payment_id: 7,
    payment_reference: "PL-HC7",
    bill_amount: "350.00",
    total_amount: "352.50",
    status: "COMPLETED",
    created_at: "2026-12-16T09:00:00.000Z"
  };
  const originalPayment = { ...payment };
  const pool = createMockPool({ systemPayments: [payment] });
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/reconciliation/settlements")
    .send({
      billerId: 5,
      fileName: "electroco-2026-12-16.csv",
      settlementDate,
      content: "payment_reference,biller_txn_ref,amount\nPL-HC7,EC-HC7,347.50"
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.status, "success");
  assert.equal(response.body.data.items.length, 1);

  const [item] = response.body.data.items;
  assert.equal(item.payment_id, payment.payment_id);
  assert.equal(item.result, RECONCILIATION_RESULTS.AMOUNT_MISMATCH);
  assert.equal(item.settlement_amount, "347.50");
  assert.equal(item.system_amount, "350.00");
  assert.equal(response.body.data.report.mismatched_count, 1);
  assert.equal(response.body.data.report.total_discrepancy, "2.50");

  assert.deepEqual(payment, originalPayment);
  const protectedWrites = pool.queries.filter(({ sql }) =>
    /^(INSERT INTO|UPDATE|DELETE FROM)\s+(payment|ledger_entry)\b/i.test(sql.trim())
  );
  assert.deepEqual(protectedWrites, []);
  assert.ok(pool.queries.every(({ sql }) => !/ledger_entry/i.test(sql)));
});

test("POST /api/reconciliation/settlements rolls back when persistence fails", async () => {
  const pool = createMockPool({ failInsertReport: true });
  const app = createApp(pool);

  const response = await request(app)
    .post("/api/reconciliation/settlements")
    .send({
      billerId: 5,
      fileName: "electroco.csv",
      settlementDate,
      content: "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00"
    });

  assert.equal(response.status, 400);
  assert.match(response.body.message, /insert report failed/);
  assert.deepEqual(pool.transaction, ["BEGIN", "ROLLBACK"]);
  assert.equal(pool.clients[0].released, true);
});

test("reconciliation routes map validation, missing biller and missing report errors", async () => {
  const pool = createMockPool();
  const app = createApp(pool);

  const badBody = await request(app)
    .post("/api/reconciliation/settlements")
    .send({ billerId: 5, fileName: "electroco.csv", settlementDate, content: "" });
  assert.equal(badBody.status, 400);
  assert.match(badBody.body.message, /empty/);

  const badDate = await request(app)
    .post("/api/reconciliation/settlements")
    .send({
      billerId: 5,
      fileName: "electroco.csv",
      settlementDate: "16-12-2026",
      content: "payment_reference,amount\nPL-1,10.00"
    });
  assert.equal(badDate.status, 400);

  const missingBiller = await request(app)
    .post("/api/reconciliation/settlements")
    .send({
      billerId: 77,
      fileName: "electroco.csv",
      settlementDate,
      content: "payment_reference,biller_txn_ref,amount\nPL-001,EC-1,100.00"
    });
  assert.equal(missingBiller.status, 404);
  assert.equal(missingBiller.body.message, "Biller not found");

  const missingReport = await request(app).get("/api/reconciliation/reports/999");
  assert.equal(missingReport.status, 404);

  const invalidReport = await request(app).get("/api/reconciliation/reports/abc");
  assert.equal(invalidReport.status, 400);
});
