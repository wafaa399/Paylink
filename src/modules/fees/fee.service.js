const { normalizeId, parseCents, formatCents } = require("../ledger/money");
const {
  calculateFeeCents,
  clampFee,
  roundDivide,
  roundToCents,
  toScaled,
} = require("./strategies/fixedFee");

const DEFAULT_COMMISSION_PERCENT = 400000n;

function checkWalletCapacity(cents) {
  if (cents > 99999999999999n) {
    throw new Error("Amount is too large");
  }
}

function createFeeService(feesRepository) {
  async function resolveBaseConfig({ billerId, at, client }) {
    const configs = await feesRepository.findActiveFeeConfigs({
      billerId,
      at,
      client,
    });

    if (configs.length === 0) {
      throw new Error("No active fee configuration found");
    }

    const baseConfig =
      configs.find((config) => config.fee_type !== "PROMOTIONAL") || null;

    if (!baseConfig) {
      throw new Error("No active fee configuration found");
    }

    if (baseConfig.fee_type === "TIERED") {
      baseConfig.tiers = await feesRepository.findTiers(
        baseConfig.fee_config_id,
        client,
      );
    }

    const promotion =
      configs.find(
        (config) =>
          config.fee_type === "PROMOTIONAL" &&
          String(config.base_fee_config_id) ===
            String(baseConfig.fee_config_id),
      ) || null;

    return { baseConfig, promotion };
  }

  async function calculateFeeCentsFor({ billerId, amountCents, at, client }) {
    const { baseConfig, promotion } = await resolveBaseConfig({
      billerId,
      at,
      client,
    });

    const baseFeeCents = calculateFeeCents(amountCents, baseConfig);
    const applied = promotion || baseConfig;
    const feeCents = promotion
      ? calculateFeeCents(amountCents, promotion, baseConfig)
      : baseFeeCents;

    return {
      feeCents,
      baseFeeCents,
      feeConfigId: applied.fee_config_id,
      baseFeeConfigId: baseConfig.fee_config_id,
      feeType: applied.fee_type,
      promotionApplied: Boolean(promotion),
    };
  }

  function getCommission(feeCents, rate) {
    if (!rate) {
      return roundDivide(feeCents * DEFAULT_COMMISSION_PERCENT, 1000000n);
    }

    if (rate.commission_type === "FLAT") {
      const flat = roundToCents(rate.commission_value);
      return feeCents > flat ? flat : feeCents;
    }

    const percent = toScaled(rate.commission_value, 4);
    return clampFee(roundDivide(feeCents * percent, 1000000n), {
      max_fee: formatCents(feeCents),
    });
  }

  async function buildQuote({ billerId, amount, at = new Date(), client } = {}) {
    const numericBillerId = normalizeId(billerId, "biller ID");

    const amountString = String(amount ?? "");

    if (!/^\d+(\.\d{1,2})?$/.test(amountString)) {
      throw new Error("Invalid amount");
    }

    const amountCents = parseCents(amountString);

    if (amountCents <= 0n) {
      throw new Error("Amount must be greater than zero");
    }

    checkWalletCapacity(amountCents);

    const biller = await feesRepository.findBiller(numericBillerId, client);

    if (!biller) {
      throw new Error("Biller not found");
    }

    if (biller.status !== "ACTIVE") {
      throw new Error("Biller is unavailable");
    }

    const result = await calculateFeeCentsFor({
      billerId: numericBillerId,
      amountCents,
      at,
      client,
    });
    const totalCents = amountCents + result.feeCents;
    checkWalletCapacity(totalCents);

    const rate = await feesRepository.findActiveCommissionRate({
      billerId: numericBillerId,
      at,
      client,
    });

    return {
      biller_id: numericBillerId,
      amount: formatCents(amountCents),
      fee: formatCents(result.feeCents),
      base_fee: formatCents(result.baseFeeCents),
      total: formatCents(totalCents),
      fee_config_id: result.feeConfigId,
      fee_type: result.feeType,
      promotion_applied: result.promotionApplied,
      commission: formatCents(getCommission(result.feeCents, rate)),
      commission_rate_id: rate?.commission_rate_id ?? null,
    };
  }

  async function quote(input) {
    const result = await buildQuote(input);
    delete result.commission_rate_id;
    return result;
  }

  async function calculate(client, { billerId, billAmount, agentId }) {
    const result = await buildQuote({ billerId, amount: billAmount, client });
    return {
      fee: result.fee,
      feeConfigId: result.fee_config_id,
      commission: agentId ? result.commission : "0.00",
      commissionRateId: agentId ? result.commission_rate_id : null,
    };
  }

  async function calculateForPayment({ billerId, amount, at, client } = {}) {
    const quoteResult = await quote({ billerId, amount, at, client });

    return {
      fee: quoteResult.fee,
      fee_config_id: quoteResult.fee_config_id,
      fee_type: quoteResult.fee_type,
      promotion_applied: quoteResult.promotion_applied,
      commission: quoteResult.commission,
    };
  }

  return { quote, calculateForPayment, calculate };
}

module.exports = createFeeService;
