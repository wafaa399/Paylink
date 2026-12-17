const createWalletRepository = require("./wallet.repository");
const createWalletService = require("./wallet.service");
const createWalletInterface = require("./wallet.interface");
const createLedgerRepository = require("../ledger/ledger.repository");
const createLedgerService = require("../ledger/ledger.service");

function createWalletModule(pool) {
  const walletRepository = createWalletRepository(pool);
  const ledgerRepository = createLedgerRepository(pool);
  const ledgerService = createLedgerService(ledgerRepository);
  const walletService = createWalletService(walletRepository, ledgerService);

  const money = createWalletInterface({
    ledgerService,
    walletService,
    walletRepository,
  });

  return {
    repository: walletRepository,
    service: walletService,
    ledgerRepository,
    ledgerService,
    money,
  };
}

module.exports = createWalletModule;
