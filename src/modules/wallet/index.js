const createWalletRepository = require("./wallet.repository");
const createWalletService = require("./wallet.service");
const createWalletInterface = require("./wallet.interface");
const createLedgerRepository = require("../ledger/ledger.repository");
const createLedgerService = require("../ledger/ledger.service");

/**
 * Wires the wallet repository, wallet service and the money-core interface
 * consumed by other modules.
 */
function createWalletModule(pool) {
  const walletRepository = createWalletRepository(pool);
  const walletService = createWalletService(walletRepository);

  const ledgerRepository = createLedgerRepository(pool);
  const ledgerService = createLedgerService(ledgerRepository);

  const money = createWalletInterface({ ledgerService, walletService });

  return {
    repository: walletRepository,
    service: walletService,
    ledgerRepository,
    ledgerService,
    money,
  };
}

module.exports = createWalletModule;
