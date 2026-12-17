const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const request = require("supertest");

const pool = require("./helpers/test-db");
const createApp = require("../src/app");
const { hashPassword } = require("../src/modules/auth/password");
const { verifyToken } = require("../src/modules/auth/token");
const { createFraudRepository } = require("../src/modules/fraud/fraud.repository");
const createFraudService = require("../src/modules/fraud/fraud.service");

const it = pool.dbConfigured() ? test : (name, fn) => test.skip(name, fn);
const PASSWORD = "password123";

async function createAdmin(role) {
  const suffix = randomUUID().slice(0, 10);
  const email = `admin-${suffix}@example.com`;
  const passwordHash = await hashPassword(PASSWORD);
  const result = await pool.query(
    `INSERT INTO admin_user (full_name, email, role, password_hash)
     VALUES ($1, $2, $3, $4)
     RETURNING admin_id, email, role`,
    [`Admin ${role}`, email, role, passwordHash],
  );

  return result.rows[0];
}

async function loginAdmin(app, admin) {
  const response = await request(app)
    .post("/api/admin/auth/login")
    .send({ email: admin.email, password: PASSWORD });

  assert.equal(response.status, 200);
  return response.body.data.token;
}

async function registerCustomer(app) {
  const suffix = randomUUID().slice(0, 8);
  const phone = `010${String(Math.floor(Math.random() * 100000000)).padStart(8, "0")}`;
  const response = await request(app)
    .post("/api/auth/register")
    .send({
      fullName: "Admin Flow Customer",
      email: `customer-${suffix}@example.com`,
      phone,
      password: PASSWORD,
    });

  assert.equal(response.status, 201);
  return {
    customer: response.body.data.customer,
    wallet: response.body.data.wallet,
    token: response.body.data.token,
    phone,
  };
}

async function billerIdByName(name) {
  const result = await pool.query(
    "SELECT biller_id FROM biller WHERE name = $1",
    [name],
  );
  return result.rows[0].biller_id;
}

it("admin login returns a role-bearing token and rejects bad credentials", async () => {
  const app = createApp(pool);
  const admin = await createAdmin("ADMIN");

  const token = await loginAdmin(app, admin);
  const payload = verifyToken(token);
  assert.equal(payload.role, "ADMIN");
  assert.equal(Number(payload.sub), Number(admin.admin_id));

  const wrong = await request(app)
    .post("/api/admin/auth/login")
    .send({ email: admin.email, password: "wrong-password" });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.message, "Invalid email or password");

  const missing = await request(app)
    .post("/api/admin/auth/login")
    .send({ email: "" });
  assert.equal(missing.status, 400);
});

it("non-admin callers are denied admin endpoints", async () => {
  const app = createApp(pool);
  const admin = await createAdmin("ADMIN");
  const adminToken = await loginAdmin(app, admin);
  const customer = await registerCustomer(app);

  const noToken = await request(app).post("/api/admin/billers").send({});
  assert.equal(noToken.status, 401);

  const customerToken = await request(app)
    .post("/api/admin/billers")
    .set("Authorization", `Bearer ${customer.token}`)
    .send({ name: "Nope", category: "WATER" });
  assert.equal(customerToken.status, 403);
  assert.equal(customerToken.body.message, "Admin access required");

  const customerOnAccounts = await request(app)
    .post(`/api/admin/customers/${customer.customer.customer_id}/block`)
    .set("Authorization", `Bearer ${customer.token}`)
    .send({ reason: "test" });
  assert.equal(customerOnAccounts.status, 403);

  const validAdminCall = await request(app)
    .post("/api/admin/billers")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ name: `Denied-${randomUUID().slice(0, 8)}`, category: "WATER" });
  assert.equal(validAdminCall.status, 201);
});

it("support verifies a customer, records an audit log and raises the daily limit", async () => {
  const app = createApp(pool);
  const support = await createAdmin("SUPPORT");
  const token = await loginAdmin(app, support);
  const { customer, wallet } = await registerCustomer(app);

  const response = await request(app)
    .post(`/api/admin/customers/${customer.customer_id}/verify`)
    .set("Authorization", `Bearer ${token}`)
    .send({ reason: "National ID checked" });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.verification_level, "VERIFIED");
  assert.equal(response.body.data.password_hash, undefined);

  const audit = await pool.query(
    `SELECT *
     FROM audit_log
     WHERE entity_type = 'customer'
       AND entity_id = $1
       AND action = 'CUSTOMER_VERIFIED'`,
    [customer.customer_id],
  );
  assert.equal(audit.rows.length, 1);
  assert.equal(Number(audit.rows[0].admin_id), Number(support.admin_id));
  assert.equal(audit.rows[0].reason, "National ID checked");
  assert.ok(audit.rows[0].performed_at);
  assert.deepEqual(JSON.parse(audit.rows[0].old_value), {
    verification_level: "BASIC",
  });
  assert.deepEqual(JSON.parse(audit.rows[0].new_value), {
    verification_level: "VERIFIED",
  });

  const electroCo = await billerIdByName("ElectroCo");
  for (const amount of ["10000.00", "10000.00", "5000.00"]) {
    const suffix = randomUUID().slice(0, 12);
    await pool.query(
      `INSERT INTO payment (
         payment_reference, idempotency_key, request_hash,
         customer_id, wallet_id, biller_id, biller_account_ref,
         bill_amount, fee_amount, total_amount, commission_amount, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, '123456789', $7, 0, $7, 0, 'COMPLETED')`,
      [
        `PAY-${suffix}`,
        `pay-${suffix}`,
        `hash-${suffix}`,
        customer.customer_id,
        wallet.wallet_id,
        electroCo,
        amount,
      ],
    );
  }

  const fraudService = createFraudService(createFraudRepository(pool));
  const notification = await fraudService.checkPayment({
    customerId: customer.customer_id,
    amount: "5000.00",
    billerId: electroCo,
  });
  assert.equal(notification.allowed, true);

  const again = await request(app)
    .post(`/api/admin/customers/${customer.customer_id}/verify`)
    .set("Authorization", `Bearer ${token}`)
    .send({ reason: "Second time" });
  assert.equal(again.status, 409);

  const noReason = await request(app)
    .post(`/api/admin/customers/${customer.customer_id}/verify`)
    .set("Authorization", `Bearer ${token}`)
    .send({});
  assert.equal(noReason.status, 400);
  assert.equal(noReason.body.message, "Reason is required");
});

it("support blocks and unblocks a customer with audit logs", async () => {
  const app = createApp(pool);
  const support = await createAdmin("SUPPORT");
  const token = await loginAdmin(app, support);
  const { customer, phone } = await registerCustomer(app);

  const blocked = await request(app)
    .post(`/api/admin/customers/${customer.customer_id}/block`)
    .set("Authorization", `Bearer ${token}`)
    .send({ reason: "Fraud review" });
  assert.equal(blocked.status, 200);
  assert.equal(blocked.body.data.account_status, "BLOCKED");

  const login = await request(app).post("/api/auth/login").send({
    phone,
    password: PASSWORD,
  });
  assert.equal(login.status, 403);
  assert.equal(login.body.message, "Customer account is blocked");

  const unblocked = await request(app)
    .post(`/api/admin/customers/${customer.customer_id}/unblock`)
    .set("Authorization", `Bearer ${token}`)
    .send({ reason: "Review complete" });
  assert.equal(unblocked.status, 200);
  assert.equal(unblocked.body.data.account_status, "ACTIVE");

  const loginAgain = await request(app).post("/api/auth/login").send({
    phone,
    password: PASSWORD,
  });
  assert.equal(loginAgain.status, 200);

  const audit = await pool.query(
    `SELECT action, reason, admin_id
     FROM audit_log
     WHERE entity_type = 'customer'
       AND entity_id = $1
       AND action IN ('ACCOUNT_BLOCKED', 'ACCOUNT_UNBLOCKED')
     ORDER BY audit_id ASC`,
    [customer.customer_id],
  );
  assert.deepEqual(
    audit.rows.map((row) => row.action),
    ["ACCOUNT_BLOCKED", "ACCOUNT_UNBLOCKED"],
  );
  assert.equal(audit.rows[0].reason, "Fraud review");
  assert.equal(audit.rows[1].reason, "Review complete");
});

it("admin adds, edits and disables a biller with services, fields and audit logs", async () => {
  const app = createApp(pool);
  const admin = await createAdmin("ADMIN");
  const token = await loginAdmin(app, admin);
  const suffix = randomUUID().slice(0, 8);
  const billerName = `AdminBiller-${suffix}`;

  const support = await createAdmin("SUPPORT");
  const supportToken = await loginAdmin(app, support);
  const denied = await request(app)
    .post("/api/admin/billers")
    .set("Authorization", `Bearer ${supportToken}`)
    .send({ name: `Denied-${suffix}`, category: "WATER" });
  assert.equal(denied.status, 403);

  const created = await request(app)
    .post("/api/admin/billers")
    .set("Authorization", `Bearer ${token}`)
    .send({
      name: billerName,
      category: "INTERNET",
      reason: "New provider",
      services: [
        {
          serviceName: "Fiber Bill",
          serviceCode: `FIBER_${suffix}`,
          description: "Home internet",
          minAmount: "5.00",
          maxAmount: "10000.00",
          inputFields: [
            {
              fieldName: "account_number",
              fieldLabel: "Account Number",
              dataType: "TEXT",
              displayOrder: 2,
            },
            {
              fieldName: "area_code",
              fieldLabel: "Area Code",
              dataType: "NUMBER",
              isRequired: false,
              displayOrder: 1,
            },
          ],
        },
      ],
    });
  assert.equal(created.status, 201);
  const billerId = created.body.data.biller_id;
  const serviceId = created.body.data.services[0].service_id;

  const catalog = await request(app).get("/api/catalog/billers");
  const listed = catalog.body.data.find((biller) => biller.name === billerName);
  assert.ok(listed);
  assert.equal(listed.services[0].service_code, `FIBER_${suffix}`);
  assert.deepEqual(
    listed.services[0].input_fields.map((field) => field.field_name),
    ["area_code", "account_number"],
  );

  const duplicate = await request(app)
    .post("/api/admin/billers")
    .set("Authorization", `Bearer ${token}`)
    .send({ name: billerName, category: "INTERNET" });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.message, "Biller name already exists");

  const editedService = await request(app)
    .patch(`/api/admin/services/${serviceId}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ status: "ACTIVE", maxAmount: "25000.00", reason: "Raise max" });
  assert.equal(editedService.status, 200);
  assert.equal(editedService.body.data.max_amount, "25000.00");

  const addedField = await request(app)
    .post(`/api/admin/services/${serviceId}/fields`)
    .set("Authorization", `Bearer ${token}`)
    .send({
      fieldName: "building_number",
      fieldLabel: "Building Number",
      dataType: "NUMBER",
      displayOrder: 3,
    });
  assert.equal(addedField.status, 201);

  const addedService = await request(app)
    .post(`/api/admin/billers/${billerId}/services`)
    .set("Authorization", `Bearer ${token}`)
    .send({
      serviceName: "Business Fiber",
      serviceCode: `BIZ_${suffix}`,
      description: "Business internet",
    });
  assert.equal(addedService.status, 201);

  const disabled = await request(app)
    .patch(`/api/admin/billers/${billerId}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ status: "INACTIVE", reason: "Contract ended" });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.data.status, "INACTIVE");

  const catalogAfter = await request(app).get("/api/catalog/billers");
  assert.equal(
    catalogAfter.body.data.some((biller) => biller.name === billerName),
    false,
  );
  const detailAfter = await request(app).get(
    `/api/catalog/billers/${billerId}`,
  );
  assert.equal(detailAfter.status, 404);

  const quoteAfter = await request(app)
    .get(`/api/fees/quote?billerId=${billerId}&amount=100.00`)
    .set("Authorization", `Bearer ${token}`);
  assert.equal(quoteAfter.status, 409);
  assert.equal(quoteAfter.body.message, "Biller is unavailable");

  const audit = await pool.query(
    `SELECT action, admin_id
     FROM audit_log
     WHERE (entity_type = 'biller' AND entity_id = $1)
        OR (entity_type = 'biller_service' AND entity_id = ANY($2::BIGINT[]))
     ORDER BY audit_id ASC`,
    [billerId, [serviceId, addedService.body.data.service_id]],
  );
  const actions = audit.rows.map((row) => row.action);
  assert.ok(actions.includes("BILLER_CREATED"));
  assert.ok(actions.includes("BILLER_UPDATED"));
  assert.ok(actions.includes("SERVICE_CREATED"));
  assert.ok(actions.includes("SERVICE_UPDATED"));
  assert.ok(
    audit.rows.every((row) => Number(row.admin_id) === Number(admin.admin_id)),
  );

  const fieldAudit = await pool.query(
    `SELECT action, admin_id
     FROM audit_log
     WHERE entity_type = 'service_input_field'
       AND entity_id = $1`,
    [addedField.body.data.field_id],
  );
  assert.equal(fieldAudit.rows.length, 1);
  assert.equal(fieldAudit.rows[0].action, "SERVICE_FIELD_CREATED");
  assert.equal(Number(fieldAudit.rows[0].admin_id), Number(admin.admin_id));
});

test.after(async () => {
  await pool.end();
});
