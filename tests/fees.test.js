const { test } = require("node:test");
const assert = require("node:assert/strict");

const { calculateFeeCents } = require("../src/modules/fees/strategies/fixedFee");
const { parseCents, formatCents } = require("../src/modules/ledger/money");

function fee(amount, config, baseConfig) {
  return formatCents(
    calculateFeeCents(parseCents(amount), config, baseConfig),
  );
}

test("fixed fee is 2.50 EGP regardless of amount", () => {
  const config = { fee_type: "FLAT", fee_value: "2.5000" };

  assert.equal(fee("100.00", config), "2.50");
  assert.equal(fee("10000.00", config), "2.50");
});

test("percentage fee is 1.5% with a 1 EGP minimum", () => {
  const config = { fee_type: "PERCENT", fee_value: "1.5000", min_fee: "1.00" };

  assert.equal(fee("50.00", config), "1.00");
  assert.equal(fee("66.66", config), "1.00");
  assert.equal(fee("200.00", config), "3.00");
  assert.equal(fee("1000.00", config), "15.00");
  assert.equal(fee("123.45", config), "1.85");
});

test("internet fees use the lower tier at 200 EGP regardless of tier order", () => {
  const lower = { min_amount: "0", max_amount: "200", fee_value: "2" };
  const upper = { min_amount: "200", max_amount: null, fee_value: "4" };

  for (const tiers of [[lower, upper], [upper, lower]]) {
    const config = { fee_type: "TIERED", tiers };
    assert.equal(fee("50.00", config), "2.00");
    assert.equal(fee("199.99", config), "2.00");
    assert.equal(fee("200.00", config), "2.00");
    assert.equal(fee("200.01", config), "4.00");
    assert.equal(fee("2000.00", config), "4.00");
  }
});

test("free promotion makes the fee zero", () => {
  const base = { fee_type: "FLAT", fee_value: "2.5000" };
  const promo = {
    fee_type: "PROMOTIONAL",
    promotion_type: "FREE",
    promotion_value: null,
  };

  assert.equal(fee("300.00", promo, base), "0.00");
});

test("percentage promotion discounts the base fee", () => {
  const base = { fee_type: "FLAT", fee_value: "2.5000" };
  const promo = {
    fee_type: "PROMOTIONAL",
    promotion_type: "PERCENT_DISCOUNT",
    promotion_value: "50",
  };

  assert.equal(fee("300.00", promo, base), "1.25");
});

test("flat promotion discounts the base fee without going below zero", () => {
  const base = { fee_type: "FLAT", fee_value: "2.5000" };
  const promo = {
    fee_type: "PROMOTIONAL",
    promotion_type: "FLAT_DISCOUNT",
    promotion_value: "1.00",
  };

  assert.equal(fee("300.00", promo, base), "1.50");

  const fullDiscount = {
    fee_type: "PROMOTIONAL",
    promotion_type: "FLAT_DISCOUNT",
    promotion_value: "5.00",
  };
  assert.equal(fee("300.00", fullDiscount, base), "0.00");
});

test("flat and tiered fees round half up to cents", () => {
  assert.equal(fee("100", { fee_type: "FLAT", fee_value: "2.5049" }), "2.50");
  assert.equal(fee("100", { fee_type: "FLAT", fee_value: "2.5050" }), "2.51");
  assert.equal(fee("100", {
    fee_type: "TIERED",
    tiers: [{ min_amount: "0", fee_value: "2.5099" }],
  }), "2.51");
});

test("flat discounts round to cents before subtraction", () => {
  const base = { fee_type: "FLAT", fee_value: "2.50" };
  assert.equal(fee("100", {
    fee_type: "PROMOTIONAL",
    promotion_type: "FLAT_DISCOUNT",
    promotion_value: "1.0099",
  }, base), "1.49");
});

test("flat agent commissions round half up to cents", async () => {
  const createFeeService = require("../src/modules/fees/fee.service");
  const service = createFeeService({
    findBiller: async () => ({ status: "ACTIVE" }),
    findActiveFeeConfigs: async () => [{ fee_type: "FLAT", fee_value: "2.50" }],
    findActiveCommissionRate: async () => ({
      commission_type: "FLAT",
      commission_value: "1.0050",
    }),
  });
  const quote = await service.quote({ billerId: 1, amount: "100" });
  assert.equal(quote.commission, "1.01");
});
