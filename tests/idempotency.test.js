const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createRequestHash, checkIdempotency } = require("../src/modules/payments/idempotency");

const data = {
  customer_id: 1, wallet_id: 2, biller_id: 3,
  biller_account_ref: "M-1", bill_amount: "350.00",
};
const clientWith = (rows) => ({ query: async () => ({ rows }) });

test("the same request gives the same hash, however numbers are written", () => {
  const twin = { ...data, customer_id: "1", bill_amount: 350 };
  assert.equal(createRequestHash(data), createRequestHash(twin));
});

test("a new key is not a duplicate", async () => {
  const result = await checkIdempotency(clientWith([]), "k1", data);
  assert.equal(result.isDuplicate, false);
});

test("a repeated request returns the first payment", async () => {
  const row = { payment_reference: "PL-1", request_hash: createRequestHash(data) };
  const result = await checkIdempotency(clientWith([row]), "k1", data);
  assert.equal(result.payment.payment_reference, "PL-1");
});

test("a reused key with a different request is a conflict", async () => {
  const row = { request_hash: "other" };
  await assert.rejects(checkIdempotency(clientWith([row]), "k1", data), { statusCode: 409 });
});

test("a missing key is rejected", async () => {
  await assert.rejects(checkIdempotency(clientWith([]), "", data), { statusCode: 400 });
});
