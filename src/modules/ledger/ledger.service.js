function createLedgerService(ledgerRepository) {
  const allowedTypes = [
    "HOLD",
    "RELEASE",
    "DEBIT",
    "REFUND",
    "CREDIT",
    "COMMISSION",
  ];

  function normalizeReference(value, label) {
    if (value === undefined || value === null) {
      return null;
    }

    if (!Number.isInteger(Number(value)) || Number(value) <= 0) {
      throw new Error(`Invalid ${label}`);
    }

    return Number(value);
  }

  async function createEntry(
    {
      walletId,
      idempotencyKey,
      entryType,
      amount,
      description,
      paymentId,
      refundRequestId,
    },
    options = {},
  ) {
    // Validate wallet ID
    if (!Number.isInteger(Number(walletId)) || Number(walletId) <= 0) {
      throw new Error("Invalid wallet ID");
    }

    // Validate idempotency key
    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 150
    ) {
      throw new Error("Invalid idempotency key");
    }

    // Validate entry type
    if (!allowedTypes.includes(entryType)) {
      throw new Error("Invalid ledger entry type");
    }

    // Validate amount
    const amountString = String(amount);

    if (!/^\d+(\.\d{1,2})?$/.test(amountString)) {
      throw new Error("Invalid amount");
    }

    const [wholePart, decimalPart = ""] = amountString.split(".");

    const amountInCents =
      BigInt(wholePart) * 100n +
      BigInt(decimalPart.padEnd(2, "0"));

    if (amountInCents <= 0n) {
      throw new Error("Amount must be greater than zero");
    }

    if (
      description !== undefined &&
      description !== null &&
      typeof description !== "string"
    ) {
      throw new Error("Invalid description");
    }

    const normalizedPaymentId = normalizeReference(paymentId, "payment ID");
    const normalizedRefundRequestId = normalizeReference(
      refundRequestId,
      "refund request ID",
    );

    const normalizedAmount =
      (amountInCents / 100n).toString() +
      "." +
      (amountInCents % 100n).toString().padStart(2, "0");

    let availableDelta = "0.00";
    let heldDelta = "0.00";

    switch (entryType) {
      case "HOLD":
        availableDelta = `-${normalizedAmount}`;
        heldDelta = normalizedAmount;
        break;

      case "RELEASE":
        availableDelta = normalizedAmount;
        heldDelta = `-${normalizedAmount}`;
        break;

      case "DEBIT":
        heldDelta = `-${normalizedAmount}`;
        break;

      case "REFUND":
      case "CREDIT":
      case "COMMISSION":
        availableDelta = normalizedAmount;
        break;
    }

    return ledgerRepository.createEntry(
      {
        walletId: Number(walletId),
        idempotencyKey: idempotencyKey.trim(),
        entryType,
        availableDelta,
        heldDelta,
        description: description || null,
        paymentId: normalizedPaymentId,
        refundRequestId: normalizedRefundRequestId,
      },
      options,
    );
  }

  return {
    createEntry,
  };
}

module.exports = createLedgerService;
