const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createApp = require("../src/app");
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

it("Hard Case #8: a biller inserted directly in the database appears in the catalog without code changes", async () => {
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
