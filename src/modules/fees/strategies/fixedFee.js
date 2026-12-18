const { parseCents, formatCents } = require("../../ledger/money");

function toScaled(value, decimals) {
  const raw = String(value ?? "0").trim();
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const digits = (fraction + "0".repeat(decimals)).slice(0, decimals);
  const scaled = BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(digits || "0");

  return negative ? -scaled : scaled;
}

function roundDivide(numerator, denominator) {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;

  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

function roundToCents(value) {
  return roundDivide(toScaled(value, 4), 100n);
}

function clampFee(feeCents, config) {
  let result = feeCents;

  if (config.min_fee !== null && config.min_fee !== undefined) {
    const minCents = parseCents(config.min_fee);
    if (result < minCents) {
      result = minCents;
    }
  }

  if (config.max_fee !== null && config.max_fee !== undefined) {
    const maxCents = parseCents(config.max_fee);
    if (result > maxCents) {
      result = maxCents;
    }
  }

  return result;
}

const fixedFeeStrategy = {
  type: "FLAT",
  calculate(amountCents, config) {
    return clampFee(roundToCents(config.fee_value), config);
  },
};

const percentageFeeStrategy = {
  type: "PERCENT",
  calculate(amountCents, config) {
    const percent = toScaled(config.fee_value, 4);
    const rawFee = roundDivide(amountCents * percent, 1000000n);

    return clampFee(rawFee, config);
  },
};

const tieredFeeStrategy = {
  type: "TIERED",
  calculate(amountCents, config) {
    const tiers = config.tiers || [];
    let matched;
    for (const tier of tiers) {
      const minCents = parseCents(tier.min_amount);
      const maxCents =
        tier.max_amount === null || tier.max_amount === undefined
          ? null
          : parseCents(tier.max_amount);

      if (amountCents < minCents || (maxCents !== null && amountCents > maxCents)) {
        continue;
      }

      matched = tier;
      if (amountCents === maxCents) break;
    }

    if (!matched) {
      throw new Error("No matching fee tier");
    }

    return clampFee(roundToCents(matched.fee_value), config);
  },
};

const baseStrategies = new Map([
  [fixedFeeStrategy.type, fixedFeeStrategy],
  [percentageFeeStrategy.type, percentageFeeStrategy],
  [tieredFeeStrategy.type, tieredFeeStrategy],
]);

const promotionalFeeStrategy = {
  type: "PROMOTIONAL",
  calculate(amountCents, config, baseConfig) {
    const baseStrategy = baseStrategies.get(baseConfig.fee_type);

    if (!baseStrategy) {
      throw new Error("Unsupported base fee type");
    }

    const baseFee = baseStrategy.calculate(amountCents, baseConfig);

    if (config.promotion_type === "FREE") {
      return 0n;
    }

    if (config.promotion_type === "PERCENT_DISCOUNT") {
      const discountPercent = toScaled(config.promotion_value, 4);
      const remaining = 1000000n - discountPercent;
      const discounted =
        remaining <= 0n ? 0n : roundDivide(baseFee * remaining, 1000000n);

      return clampFee(discounted, config);
    }

    if (config.promotion_type === "FLAT_DISCOUNT") {
      const discount = roundToCents(config.promotion_value);
      const discounted = baseFee - discount;

      return clampFee(discounted < 0n ? 0n : discounted, config);
    }

    throw new Error("Unsupported promotion type");
  },
};

function getStrategy(feeType) {
  if (feeType === promotionalFeeStrategy.type) {
    return promotionalFeeStrategy;
  }

  return baseStrategies.get(feeType) || null;
}

function calculateFeeCents(amountCents, config, baseConfig) {
  const strategy = getStrategy(config.fee_type);

  if (!strategy) {
    throw new Error("Unsupported fee type");
  }

  return strategy.calculate(amountCents, config, baseConfig);
}

module.exports = {
  fixedFeeStrategy,
  percentageFeeStrategy,
  tieredFeeStrategy,
  promotionalFeeStrategy,
  getStrategy,
  calculateFeeCents,
  clampFee,
  roundDivide,
  roundToCents,
  toScaled,
  formatCents,
};
