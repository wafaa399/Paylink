function createWalletInterface({
  ledgerService,
  walletService,
  walletRepository,
}) {
  const keys = {
    hold: (paymentId) => `payment:${paymentId}:hold`,
    release: (paymentId) => `payment:${paymentId}:release`,
    debit: (paymentId) => `payment:${paymentId}:debit`,
    fee: (paymentId) => `payment:${paymentId}:fee`,
    commission: (paymentId) => `payment:${paymentId}:commission`,
    refund: (refundRequestId) => `refund:${refundRequestId}`,
    topUp: (topUpId) => `topup:${topUpId}`,
  };

  function apply(entryType, input = {}) {
    const {
      walletId,
      amount,
      idempotencyKey,
      paymentId,
      refundRequestId,
      topUpId,
      description,
      client,
    } = input;

    return ledgerService.createEntry(
      {
        walletId,
        entryType,
        amount,
        idempotencyKey,
        description,
        paymentId,
        refundRequestId,
        topUpId,
      },
      { client },
    );
  }

  function paymentInput(client, payment, key) {
    if (!client || !payment.payment_id) {
      throw new Error("Payment ID and transaction client are required");
    }

    return {
      walletId: payment.wallet_id,
      amount: payment.total_amount,
      paymentId: payment.payment_id,
      idempotencyKey: key(payment.payment_id),
      client,
    };
  }

  async function hold(input, request) {
    if (request === undefined) {
      return apply("HOLD", input);
    }

    const client = input;
    const payment = await walletRepository.findPaymentForHold(client, request);
    if (!payment) {
      throw new Error("Payment does not match hold");
    }

    if (payment.agent_id) {
      await walletRepository.requireAgentWallet(client, payment.agent_id);
    }

    try {
      await apply("HOLD", paymentInput(client, payment, keys.hold));
      return true;
    } catch (error) {
      if (error.message === "Insufficient wallet balance") {
        return false;
      }
      throw error;
    }
  }

  function release(input, payment) {
    if (payment === undefined) {
      return apply("RELEASE", input);
    }
    return apply("RELEASE", paymentInput(input, payment, keys.release));
  }

  async function capture(client, payment) {
    if (payment.status !== "COMPLETED") {
      throw new Error("Only completed payments can be captured");
    }

    const entry = await debit({
      ...paymentInput(client, payment, keys.debit),
      amount: payment.bill_amount,
    });
    if (payment.fee_amount !== "0.00") {
      await apply("FEE_INCOME", {
        ...paymentInput(client, payment, keys.fee),
        amount: payment.fee_amount,
      });
    }

    if (payment.agent_id && payment.commission_amount !== "0.00") {
      const walletId = await walletRepository.requireAgentWallet(
        client,
        payment.agent_id,
      );
      await commission({
        walletId,
        amount: payment.commission_amount,
        paymentId: payment.payment_id,
        idempotencyKey: keys.commission(payment.payment_id),
        client,
      });
    }

    return entry;
  }

  const debit = (input) => apply("DEBIT", input);
  const credit = (input) => apply("CREDIT", input);
  const refund = (input) => apply("REFUND", input);
  const commission = (input) => apply("COMMISSION", input);

  function getWalletByCustomerId(customerId) {
    return walletService.getWalletByCustomerId(customerId);
  }

  return {
    hold,
    capture,
    release,
    debit,
    credit,
    refund,
    commission,
    getWalletByCustomerId,
    keys,
  };
}

module.exports = createWalletInterface;
