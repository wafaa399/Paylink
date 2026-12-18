const { parseCents } = require("../ledger/money");
const BlockedAccountHandler = require("./handlers/blockedAccount.handler");
const DailyLimitHandler = require("./handlers/dailyLimit.handler");
const VelocityHandler = require("./handlers/velocity.handler");

function createFraudService(fraudRepository) {
  const blockedAccountHandler = new BlockedAccountHandler(fraudRepository);
  blockedAccountHandler
    .setNext(new DailyLimitHandler(fraudRepository))
    .setNext(new VelocityHandler(fraudRepository));

  function normalizeAt(at) {
    if (at === undefined || at === null) {
      return new Date();
    }

    const date = at instanceof Date ? at : new Date(at);

    if (Number.isNaN(date.getTime())) {
      throw new Error("Invalid timestamp");
    }

    return date;
  }

  function normalizeAmount(amount) {
    const amountString = String(amount ?? "");

    if (!/^\d+(\.\d{1,2})?$/.test(amountString)) {
      throw new Error("Invalid amount");
    }

    const amountCents = parseCents(amountString);

    if (amountCents <= 0n) {
      throw new Error("Amount must be greater than zero");
    }

    return amountCents;
  }

  async function checkPayment({
    customerId,
    amount,
    billerId = null,
    currentPaymentId = null,
    at = null,
    client = null,
  } = {}) {
    const numericCustomerId = Number(customerId);

    if (!Number.isInteger(numericCustomerId) || numericCustomerId <= 0) {
      throw new Error("Invalid customer ID");
    }

    const amountCents = normalizeAmount(amount);
    const normalizedAt = normalizeAt(at);
    const numericBillerId =
      billerId === undefined || billerId === null ? null : Number(billerId);

    if (
      numericBillerId !== null &&
      (!Number.isInteger(numericBillerId) || numericBillerId <= 0)
    ) {
      throw new Error("Invalid biller ID");
    }

    const customer = await fraudRepository.findCustomer(
      numericCustomerId,
      client,
    );

    if (!customer) {
      throw new Error("Customer not found");
    }

    return blockedAccountHandler.handle({
      customerId: numericCustomerId,
      customer,
      amountCents,
      billerId: numericBillerId,
      currentPaymentId,
      at: normalizedAt,
      client,
    });
  }

  async function check(client, request) {
    const payment = await fraudRepository.findInitiatedPayment(client, request);
    return checkPayment({
      customerId: request.customerId,
      amount: payment.bill_amount,
      billerId: payment.biller_id,
      currentPaymentId: payment.payment_id,
      client,
    });
  }

  return { checkPayment, check };
}

module.exports = createFraudService;
