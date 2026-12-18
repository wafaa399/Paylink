const { parseCents, formatCents } = require("../../ledger/money");
const { getCairoDayBounds } = require("../time");

const DEFAULT_LIMITS = {
  min_transaction_amount: "5.00",
  max_transaction_amount: "10000.00",
  BASIC: "5000.00",
  VERIFIED: "30000.00",
};

class DailyLimitHandler {
  constructor(repository) {
    this.repository = repository;
    this.next = null;
  }

  setNext(handler) {
    this.next = handler;
    return handler;
  }

  async handle(context) {
    const { customer, amountCents, billerId, at } = context;
    const config = await this.repository.findLimitConfig(
      {
        customerType: customer.customer_type,
        verificationLevel: customer.verification_level,
        billerId,
        at,
      },
      context.client,
    );

    const minAmount = parseCents(
      config?.min_transaction_amount ?? DEFAULT_LIMITS.min_transaction_amount,
    );
    const maxAmount = parseCents(
      config?.max_transaction_amount ?? DEFAULT_LIMITS.max_transaction_amount,
    );
    const dailyLimit = parseCents(
      config?.daily_amount_limit ??
        DEFAULT_LIMITS[customer.verification_level] ??
        DEFAULT_LIMITS.BASIC,
    );

    if (amountCents < minAmount) {
      return {
        allowed: false,
        reason: `Minimum payment amount is ${formatCents(minAmount)} EGP`,
        code: "MINIMUM_AMOUNT",
      };
    }

    if (amountCents > maxAmount) {
      return {
        allowed: false,
        reason: `Single-payment limit of ${formatCents(maxAmount)} EGP exceeded`,
        code: "SINGLE_PAYMENT_LIMIT",
      };
    }

    const { dayStart, dayEnd } = getCairoDayBounds(at);
    const spentToday = await this.repository.sumDailyPayments(
      {
        customerId: context.customerId,
        dayStart,
        dayEnd,
      },
      context.client,
    );

    if (parseCents(spentToday) + amountCents > dailyLimit) {
      return {
        allowed: false,
        reason: `Daily limit of ${formatCents(dailyLimit)} EGP exceeded`,
        code: "DAILY_LIMIT",
      };
    }

    return this.next ? this.next.handle(context) : { allowed: true };
  }
}

module.exports = DailyLimitHandler;
