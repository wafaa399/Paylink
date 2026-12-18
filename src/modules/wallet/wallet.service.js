const { parseCents } = require("../ledger/money");

function createWalletService(walletRepository, ledgerService = null) {
  async function getWalletByCustomerId(customerId, client) {
    if (!Number.isInteger(Number(customerId)) || Number(customerId) <= 0) {
      throw new Error("Invalid customer ID");
    }

    const wallet = await walletRepository.findByCustomerId(customerId, client);

    if (!wallet) {
      throw new Error("Wallet not found");
    }

    return wallet;
  }

  async function getWalletSummary(customerId) {
    if (!ledgerService) {
      throw new Error("Ledger service is not configured");
    }

    const { wallet, balances } = await walletRepository.withBalanceSnapshot(
      async (client) => {
        const wallet = await getWalletByCustomerId(customerId, client);
        const balances = await ledgerService.getBalances(wallet.wallet_id, { client });
        return { wallet, balances };
      },
    );

    const cachedAvailable = parseCents(wallet.cached_available_balance);
    const cachedHeld = parseCents(wallet.cached_held_balance);
    const ledgerAvailable = parseCents(balances.available_balance);
    const ledgerHeld = parseCents(balances.held_balance);

    if (
      cachedAvailable !== ledgerAvailable ||
      cachedHeld !== ledgerHeld
    ) {
      throw new Error("Wallet balance mismatch");
    }

    const walletData = { ...wallet };
    delete walletData.cached_available_balance;
    delete walletData.cached_held_balance;

    return {
      ...walletData,
      available_balance: balances.available_balance,
      held_balance: balances.held_balance,
    };
  }

  async function getTransactionHistory(customerId, { limit, offset } = {}) {
    const wallet = await getWalletByCustomerId(customerId);

    if (!ledgerService) {
      throw new Error("Ledger service is not configured");
    }

    return ledgerService.listEntries(wallet.wallet_id, { limit, offset });
  }

  async function createWallet(customerId) {
    if (!Number.isInteger(Number(customerId)) || Number(customerId) <= 0) {
      throw new Error("Invalid customer ID");
    }

    const customer = await walletRepository.findCustomerById(customerId);

    if (!customer) {
      throw new Error("Customer not found");
    }

    if (customer.account_status !== "ACTIVE") {
      throw new Error("Customer account is blocked");
    }

    const existingWallet = await walletRepository.findByCustomerId(customerId);

    if (existingWallet) {
      throw new Error("Customer already has a wallet");
    }

    return walletRepository.create(customerId);
  }

  return {
    getWalletByCustomerId,
    getWalletSummary,
    getTransactionHistory,
    createWallet,
  };
}

module.exports = createWalletService;
