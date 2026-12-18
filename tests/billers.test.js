const assert = require("node:assert/strict");
const { test } = require("node:test");
const BillerFactory = require("../src/modules/billers/biller.factory");
const { ElectroCoAdapter } = require("../src/modules/billers/adapters/electroco.adapter");
const { ElectroCoV2Adapter } = require("../src/modules/billers/adapters/electroco-v2.adapter");
const { AquaCoAdapter } = require("../src/modules/billers/adapters/aquaco.adapter");
const { TopUpNetAdapter } = require("../src/modules/billers/adapters/topupnet.adapter");
const { toPiasters, fromPiasters } = require("../src/modules/billers/money");

const reply = (body, status = 200) => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
};
const payment = { paymentReference: "PL-1", accountReference: "M-1", amount: "350.00" };

test("money converts without floating point errors", () => {
  assert.equal(toPiasters("0.29"), 29);
  assert.equal(fromPiasters(35250), "352.50");
  assert.throws(() => toPiasters("1.999"));
});

test("ElectroCo v1 maps a paid answer", async () => {
  const { fetchImpl } = reply({ status: "PAID", transactionId: "T1" });
  const adapter = new ElectroCoAdapter({ baseUrl: "http://e", fetchImpl });
  assert.deepEqual(await adapter.pay(payment), { status: "SUCCESS", billerReference: "T1" });
});

test("ElectroCo v2 sends piasters and signs the request", async () => {
  const { fetchImpl, calls } = reply({ status: "PAID" });
  const adapter = new ElectroCoV2Adapter({ baseUrl: "http://e", fetchImpl, secret: "s" });
  await adapter.pay(payment);
  const { headers, body } = calls[0].options;
  assert.equal(JSON.parse(body).amount_piasters, 35000);
  assert.equal(
    headers["X-Signature"],
    adapter.sign(headers["X-Timestamp"], "/api/bills/payment", body),
  );
});

test("AquaCo maps an error code to a clear failure", async () => {
  const { fetchImpl } = reply("<Envelope><ErrorCode>AMOUNT_EXCEEDS_BILL</ErrorCode></Envelope>", 500);
  const result = await new AquaCoAdapter({ baseUrl: "http://a", fetchImpl }).pay(payment);
  assert.deepEqual(result, { status: "FAILED", reason: "The amount is higher than the bill" });
});

test("TopUpNet answers accepted first", async () => {
  const { fetchImpl } = reply({ status: "accepted" });
  const adapter = new TopUpNetAdapter({ baseUrl: "http://t", callbackUrl: "http://p", fetchImpl });
  assert.deepEqual(await adapter.pay(payment), { status: "ACCEPTED" });
});

test("the factory picks the adapter and version", () => {
  const options = { baseUrl: "http://e", secret: "s" };
  const v2 = new BillerFactory({ electroCoVersion: "v2", electroCoOptions: options });
  assert.ok(v2.getAdapter("ElectroCo") instanceof ElectroCoV2Adapter);
  assert.throws(() => v2.getAdapter("constructor"), /Unsupported biller/);
});