function createWalletInterface({
  ledgerService,
  walletService,
  walletRepository,
}) {
  const keys = {
    hold: (paymentId) => `payment:${paymentId}:hold`,
    release: (paymentId) => `payment:${paymentId}:release`,
    debit: (paymentId) => `payment:${paymentId}:debit`,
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

  function capture(client, payment) {
    return debit(paymentInput(client, payment, keys.debit));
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
