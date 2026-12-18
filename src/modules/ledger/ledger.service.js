const { parseCents, formatCents } = require("./money");

function createLedgerService(ledgerRepository) {
  const allowedTypes = [
    "HOLD",
    "RELEASE",
    "DEBIT",
    "FEE_INCOME",
    "REFUND",
    "CREDIT",
    "COMMISSION",
  ];

  function normalizeId(value, label) {
    if (Number.isSafeInteger(value) && value > 0) {
      return value;
    }

    if (typeof value === "bigint" || (typeof value === "string" && /^\d{1,19}$/.test(value))) {
      const id = BigInt(value);
      if (id > 0n && id <= 9223372036854775807n) {
        return id <= Number.MAX_SAFE_INTEGER ? Number(id) : id.toString();
      }
    }

    throw new Error(`Invalid ${label}`);
  }

  function normalizePagination({ limit = 50, offset = 0 } = {}) {
    const normalizedLimit = Number(limit);
    const normalizedOffset = Number(offset);

    if (
      !Number.isInteger(normalizedLimit) ||
      normalizedLimit < 1 ||
      normalizedLimit > 100
    ) {
      throw new Error("Invalid limit");
    }

    if (!Number.isInteger(normalizedOffset) || normalizedOffset < 0) {
      throw new Error("Invalid offset");
    }

    return { limit: normalizedLimit, offset: normalizedOffset };
  }

  function amountFromEntry(entry) {
    const availableDelta = parseCents(entry.available_delta);
    const heldDelta = parseCents(entry.held_delta);

    if (availableDelta !== 0n) {
      return availableDelta < 0n ? -availableDelta : availableDelta;
    }

    return heldDelta < 0n ? -heldDelta : heldDelta;
  }

  function normalizeReference(value, label) {
    if (value === undefined || value === null) {
      return null;
    }

    return normalizeId(value, label);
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
      topUpId,
    },
    options = {},
  ) {
    const normalizedWalletId = normalizeId(walletId, "wallet ID");

    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 150
    ) {
      throw new Error("Invalid idempotency key");
    }

    if (!allowedTypes.includes(entryType)) {
      throw new Error("Invalid ledger entry type");
    }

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

    if (amountInCents > 99999999999999n) {
      throw new Error("Amount is too large");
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
    const normalizedTopUpId = normalizeReference(topUpId, "top-up ID");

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
      case "FEE_INCOME":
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
        walletId: normalizedWalletId,
        idempotencyKey: idempotencyKey.trim(),
        entryType,
        availableDelta,
        heldDelta,
        description: description || null,
        paymentId: normalizedPaymentId,
        refundRequestId: normalizedRefundRequestId,
        topUpId: normalizedTopUpId,
      },
      options,
    );
  }

  async function getBalances(walletId, options = {}) {
    const normalizedWalletId = normalizeId(walletId, "wallet ID");

    const balances = await ledgerRepository.getBalances(
      normalizedWalletId,
      options,
    );

    return {
      available_balance: formatCents(parseCents(balances.available_balance)),
      held_balance: formatCents(parseCents(balances.held_balance)),
    };
  }

  async function listEntries(walletId, { limit, offset, client } = {}) {
    const normalizedWalletId = normalizeId(walletId, "wallet ID");
    const pagination = normalizePagination({ limit, offset });

    const entries = await ledgerRepository.listEntries(normalizedWalletId, {
      ...pagination,
      client,
    });

    return entries.map((entry) => ({
      ...entry,
      amount: formatCents(amountFromEntry(entry)),
      status: entry.status ?? "UNKNOWN",
    }));
  }

  return {
    createEntry,
    getBalances,
    listEntries,
  };
}

module.exports = createLedgerService;
