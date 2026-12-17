/**
 * Money-core interface consumed by other modules.
 *
 * Every method delegates to the ledger service, which owns validation,
 * sign mapping and idempotency. Pass `client` (an open pg client inside your
 * transaction) to make the money entry commit or roll back with your own
 * changes. Never pass a client that is not inside BEGIN ... COMMIT.
 */
function createWalletInterface({ ledgerService, walletService }) {
  // Namespaced idempotency keys.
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

  const hold = (input) => apply("HOLD", input);
  const release = (input) => apply("RELEASE", input);
  const debit = (input) => apply("DEBIT", input);
  const credit = (input) => apply("CREDIT", input);
  const refund = (input) => apply("REFUND", input);
  const commission = (input) => apply("COMMISSION", input);

  function getWalletByCustomerId(customerId) {
    return walletService.getWalletByCustomerId(customerId);
  }

  return {
    hold,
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
