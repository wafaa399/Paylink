const express = require("express");

const createWalletRepository = require("./wallet.repository");
const createWalletService = require("./wallet.service");
const createWalletController = require("./wallet.controller");
const createLedgerRepository = require("../ledger/ledger.repository");
const createLedgerService = require("../ledger/ledger.service");
const createRequireAuth = require("../auth/auth.middleware");

function createWalletRoutes(pool) {
  const router = express.Router();

  const walletRepository = createWalletRepository(pool);
  const ledgerRepository = createLedgerRepository(pool);
  const ledgerService = createLedgerService(ledgerRepository);
  const walletService = createWalletService(walletRepository, ledgerService);
  const walletController = createWalletController(walletService);
  const requireAuth = createRequireAuth();

  router.get(
    "/:customerId/transactions",
    requireAuth,
    walletController.getTransactions,
  );

  router.get("/:customerId", requireAuth, walletController.getWallet);

  router.post("/", requireAuth, walletController.createWallet);

  return router;
}

module.exports = createWalletRoutes;
