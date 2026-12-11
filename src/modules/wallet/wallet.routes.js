const express = require("express");

const createWalletRepository = require("./wallet.repository");
const createWalletService = require("./wallet.service");
const createWalletController = require("./wallet.controller");

function createWalletRoutes(pool) {
  const router = express.Router();

  const walletRepository = createWalletRepository(pool);
  const walletService = createWalletService(walletRepository);
  const walletController = createWalletController(walletService);

  router.get("/:customerId", walletController.getWallet);

  router.post("/", walletController.createWallet);

  return router;
}

module.exports = createWalletRoutes;
