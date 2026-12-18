const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createApp = require("../src/app");
const { BillerFactory } = require("../src/modules/billers");
const createPaymentService = require("../src/modules/payments/payment.service");
const createPaymentRepository = require("../src/modules/payments/payment.repository");
const createWalletModule = require("../src/modules/wallet");
const createFeeService = require("../src/modules/fees/fee.service");
const createFeesRepository = require("../src/modules/fees/fees.repository");
const createFraudService = require("../src/modules/fraud/fraud.service");
const { createFraudRepository } = require("../src/modules/fraud/fraud.repository");
const createCatalogRepository = require("../src/modules/billers/catalog.repository");
const createCatalogService = require("../src/modules/billers/catalog.service");

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);

it("catalog lists active billers with their services and required fields", async () => {
  const app = createApp(pool);

  const response = await request(app).get("/api/catalog/billers");

  assert.equal(response.status, 200);
  const billers = response.body.data;
  const names = billers.map((biller) => biller.name);
  assert.ok(names.includes("ElectroCo"));
  assert.ok(names.includes("AquaCo"));
  assert.ok(names.includes("TopUpNet"));

  const electroCo = billers.find((biller) => biller.name === "ElectroCo");
  assert.equal(electroCo.category, "ELECTRICITY");
  const electricity = electroCo.services.find(
    (service) => service.service_code === "ELECTRICITY_BILL",
  );
  assert.ok(electricity);
  const meterField = electricity.input_fields.find(
    (field) => field.field_name === "meter_number",
  );
  assert.ok(meterField);
  assert.equal(meterField.is_required, true);

  const topUpNet = billers.find((biller) => biller.name === "TopUpNet");
  const mobile = topUpNet.services.find(
    (service) => service.service_code === "MOBILE_TOPUP",
  );
  const phoneField = mobile.input_fields.find(
    (field) => field.field_name === "phone_number",
  );
  assert.ok(phoneField);
  assert.equal(phoneField.data_type, "PHONE");
});

it("catalog service detail returns the biller and ordered input fields", async () => {
  const app = createApp(pool);
  const serviceResult = await pool.query(
    `SELECT s.service_id
     FROM biller_service s
     JOIN biller b ON b.biller_id = s.biller_id
     WHERE b.name = 'ElectroCo' AND s.service_code = 'ELECTRICITY_BILL'`,
  );
  const serviceId = serviceResult.rows[0].service_id;

  const response = await request(app).get(
    `/api/catalog/services/${serviceId}`,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.biller.name, "ElectroCo");
  assert.equal(response.body.data.service_code, "ELECTRICITY_BILL");
  assert.equal(response.body.data.input_fields[0].field_name, "meter_number");

  const missing = await request(app).get("/api/catalog/services/99999999");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.message, "Service not found");
});

it("Hard Case #8: a new catalog biller and AquaCo both accept payments", async (t) => {
  const suffix = randomUUID().slice(0, 8);
  const billerName = `DirectBiller-${suffix}`;
  const billerResult = await pool.query(
    `INSERT INTO biller (name, category, status)
     VALUES ($1, 'INTERNET', 'ACTIVE')
     RETURNING biller_id`,
    [billerName],
  );
  const billerId = billerResult.rows[0].biller_id;
  const serviceResult = await pool.query(
    `INSERT INTO biller_service (
       biller_id, service_name, service_code, description, min_amount, max_amount
     )
     VALUES ($1, 'Fiber Bill', $2, 'Direct service', 5.00, 10000.00)
     RETURNING service_id`,
    [billerId, `FIBER_${suffix}`],
  );
  const serviceId = serviceResult.rows[0].service_id;

  await pool.query(
    `INSERT INTO service_input_field (
       service_id, field_name, field_label, data_type, is_required, display_order
     )
     VALUES ($1, 'account_number', 'Account Number', 'TEXT', true, 1),
            ($1, 'area_code', 'Area Code', 'NUMBER', false, 2)`,
    [serviceId],
  );

  const app = createApp(pool);
  const response = await request(app).get("/api/catalog/billers");

  assert.equal(response.status, 200);
  const biller = response.body.data.find((item) => item.name === billerName);
  assert.ok(biller);
  assert.equal(biller.category, "INTERNET");
  assert.equal(biller.services.length, 1);
  assert.equal(biller.services[0].service_code, `FIBER_${suffix}`);
  assert.equal(biller.services[0].min_amount, "5.00");
  assert.equal(biller.services[0].max_amount, "10000.00");
  assert.deepEqual(
    biller.services[0].input_fields.map((field) => field.field_name),
    ["account_number", "area_code"],
  );

  await pool.query(
    `INSERT INTO fee_config (biller_id, fee_type, fee_value, is_active, effective_from)
     VALUES ($1, 'FLAT', 1.50, true, NOW())`,
    [billerId],
  );
  const { rows: [wallet] } = await pool.query(
    `WITH customer_row AS (
       INSERT INTO customer (full_name, customer_type)
       VALUES ('Catalog Test', 'CUSTOMER') RETURNING customer_id
     )
     INSERT INTO wallet (customer_id) SELECT customer_id FROM customer_row
     RETURNING wallet_id, customer_id`,
  );
  const pay = t.mock.fn(async () => ({ status: "SUCCESS" }));
  const aquaFetch = t.mock.fn(async () => new Response("<Result>PAID</Result>"));
  const billerFactory = new BillerFactory({
    adapters: { [billerName.toUpperCase()]: { pay } },
    aquaCoOptions: { baseUrl: "https://aqua.example", fetchImpl: aquaFetch },
  });
  const { money, ledgerService } = createWalletModule(pool);
  const payments = createPaymentService({
    repository: createPaymentRepository(pool),
    wallet: money,
    fees: createFeeService(createFeesRepository(pool)),
    fraud: createFraudService(createFraudRepository(pool)),
    billerFactory,
    notifier: { notify: async () => {} },
  });
  const walletId = wallet.wallet_id;
  await money.credit({ walletId, amount: "100.00", idempotencyKey: randomUUID() });
  const aqua = response.body.data.find((item) => item.name === "AquaCo");

  for (const [target, fee] of [[biller, "1.50"], [aqua, "2.50"]]) {
    const { payment } = await payments.pay(randomUUID(), {
      customerId: wallet.customer_id,
      walletId,
      billerId: target.biller_id,
      accountRef: "123456",
      amount: "20.00",
    });
    assert.equal(payment.status, "COMPLETED");
    assert.equal(payment.fee_amount, fee);
  }

  assert.equal(pay.mock.callCount(), 1);
  assert.equal(pay.mock.calls[0].arguments[0].accountReference, "123456");
  assert.equal(aquaFetch.mock.callCount(), 1);
  assert.deepEqual(await ledgerService.getBalances(walletId), {
    available_balance: "56.00",
    held_balance: "0.00",
  });
});

it("disabled billers are hidden from the catalog and rejected as unavailable", async () => {
  const suffix = randomUUID().slice(0, 8);
  const billerName = `DisabledBiller-${suffix}`;
  const billerResult = await pool.query(
    `INSERT INTO biller (name, category, status)
     VALUES ($1, 'WATER', 'INACTIVE')
     RETURNING biller_id`,
    [billerName],
  );
  const billerId = billerResult.rows[0].biller_id;
  const serviceResult = await pool.query(
    `INSERT INTO biller_service (biller_id, service_name, service_code)
     VALUES ($1, 'Hidden Service', $2)
     RETURNING service_id`,
    [billerId, `HIDDEN_${suffix}`],
  );
  const serviceId = serviceResult.rows[0].service_id;
  const app = createApp(pool);

  const catalog = await request(app).get("/api/catalog/billers");
  assert.equal(catalog.status, 200);
  assert.equal(
    catalog.body.data.some((biller) => biller.name === billerName),
    false,
  );

  const billerDetail = await request(app).get(
    `/api/catalog/billers/${billerId}`,
  );
  assert.equal(billerDetail.status, 404);
  assert.equal(billerDetail.body.message, "Biller not found");

  const serviceDetail = await request(app).get(
    `/api/catalog/services/${serviceId}`,
  );
  assert.equal(serviceDetail.status, 404);
  assert.equal(serviceDetail.body.message, "Service not found");

  const catalogService = createCatalogService(
    createCatalogRepository(pool),
  );
  await assert.rejects(
    () => catalogService.assertBillerAvailable(billerId),
    { message: "biller unavailable" },
  );
});

test.after(async () => {
  await pool.end();
});
