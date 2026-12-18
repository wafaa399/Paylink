const { parseCents, formatCents } = require("../ledger/money");

const MAX_CENTS = 99999999999999n;

function createTopupService({ pool, topupRepository, ledgerService }) {
  function normalizeAmount(amount) {
    const amountString = String(amount);

    if (!/^\d+(\.\d{1,2})?$/.test(amountString)) {
      throw new Error("Invalid amount");
    }

    const cents = parseCents(amountString);

    if (cents <= 0n) {
      throw new Error("Amount must be greater than zero");
    }

    if (cents > MAX_CENTS) {
      throw new Error("Amount is too large");
    }

    return formatCents(cents);
  }

  function normalizeKey(idempotencyKey) {
    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 150 - "topup:".length
    ) {
      throw new Error("Invalid idempotency key");
    }

    return idempotencyKey.trim();
  }

  function isSameRequest(existing, request) {
    return (
      Number(existing.customer_id) === Number(request.customerId) &&
      parseCents(existing.amount) === parseCents(request.amount) &&
      existing.method === request.method &&
      (existing.agent_id === null
        ? request.agentId === null || request.agentId === undefined
        : Number(existing.agent_id) === Number(request.agentId))
    );
  }

  function assertAccountActive(account) {
    if (!account) {
      throw new Error("Customer not found");
    }

    if (account.account_status !== "ACTIVE") {
      throw new Error("Customer account is blocked");
    }

    if (!account.wallet_id) {
      throw new Error("Wallet not found");
    }

    if (account.wallet_status !== "ACTIVE") {
      throw new Error("Wallet is not active");
    }
  }

  async function completeTopUp(request) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await topupRepository.lockIdempotencyKey(
        `topup:${request.idempotencyKey}`,
        client,
      );

      const existing = await topupRepository.findByIdempotencyKey(
        request.idempotencyKey,
        client,
      );

      if (existing) {
        if (!isSameRequest(existing, request)) {
          throw new Error("Idempotency key already used");
        }

        await client.query("COMMIT");
        return existing;
      }

      const account = await topupRepository.findCustomerWithWallet(
        request.customerId,
        client,
      );
      assertAccountActive(account);

      const topUp = await topupRepository.createTopUp(
        {
          customerId: request.customerId,
          walletId: account.wallet_id,
          agentId: request.agentId ?? null,
          amount: request.amount,
          method: request.method,
          idempotencyKey: request.idempotencyKey,
        },
        client,
      );

      const entry = await ledgerService.createEntry(
        {
          walletId: account.wallet_id,
          entryType: "CREDIT",
          amount: request.amount,
          idempotencyKey: `topup:${request.idempotencyKey}`,
          topUpId: topUp.top_up_id,
          description:
            request.method === "CARD"
              ? "Card top-up"
              : "Agent cash top-up",
        },
        { client },
      );

      const completed = await topupRepository.attachLedgerEntry(
        topUp.top_up_id,
        entry.ledger_entry_id,
        client,
      );

      await client.query("COMMIT");

      return completed;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        void 0;
      }

      throw error;
    } finally {
      client.release();
    }
  }

  async function topUpCard({
    customerId,
    amount,
    idempotencyKey,
    cardNumber,
    simulateDecline,
  }) {
    const normalizedAmount = normalizeAmount(amount);
    const key = normalizeKey(idempotencyKey);

    if (simulateDecline !== undefined && typeof simulateDecline !== "boolean") {
      throw new Error("simulateDecline must be a boolean");
    }

    if (simulateDecline) {
      throw new Error("Card declined");
    }

    const digits = typeof cardNumber === "string" ? cardNumber.replace(/ /g, "") : "";
    if (!/^\d{16}$/.test(digits)) {
      throw new Error("Invalid card number");
    }

    if (digits.endsWith("0000")) {
      throw new Error("Card declined");
    }

    return completeTopUp({
      customerId: Number(customerId),
      walletId: null,
      agentId: null,
      amount: normalizedAmount,
      method: "CARD",
      idempotencyKey: key,
    });
  }

  async function topUpAgentCash({ agentId, customerId, amount, idempotencyKey }) {
    const numericAgentId = Number(agentId);
    const numericCustomerId = Number(customerId);

    if (
      !Number.isInteger(numericCustomerId) ||
      numericCustomerId <= 0
    ) {
      throw new Error("Invalid customer ID");
    }

    const normalizedAmount = normalizeAmount(amount);
    const key = normalizeKey(idempotencyKey);

    const agent = await topupRepository.findCustomerWithWallet(numericAgentId);

    if (
      !agent ||
      agent.customer_type !== "AGENT" ||
      agent.account_status !== "ACTIVE"
    ) {
      throw new Error("Agent account is not authorized");
    }

    return completeTopUp({
      customerId: numericCustomerId,
      walletId: null,
      agentId: numericAgentId,
      amount: normalizedAmount,
      method: "AGENT_CASH",
      idempotencyKey: key,
    });
  }

  return { topUpCard, topUpAgentCash };
}

module.exports = createTopupService;
