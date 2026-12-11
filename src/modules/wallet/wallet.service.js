function createWalletService(walletRepository) {
  async function getWalletByCustomerId(customerId) {
    if (!Number.isInteger(Number(customerId)) || Number(customerId) <= 0) {
      throw new Error("Invalid customer ID");
    }

    const wallet = await walletRepository.findByCustomerId(customerId);

    if (!wallet) {
      throw new Error("Wallet not found");
    }

    return wallet;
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

  return { getWalletByCustomerId, createWallet };
}

module.exports = createWalletService;
