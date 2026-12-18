const express = require("express");

const createTopupRepository = require("./topup.repository");
const createTopupService = require("./topup.service");
const createTopupController = require("./topup.controller");
const createLedgerRepository = require("../ledger/ledger.repository");
const createLedgerService = require("../ledger/ledger.service");
const createRequireAuth = require("../auth/auth.middleware");

function createTopupRoutes(pool) {
  const router = express.Router();

  const topupRepository = createTopupRepository(pool);
  const ledgerRepository = createLedgerRepository(pool);
  const ledgerService = createLedgerService(ledgerRepository);
  const topupService = createTopupService({
    pool,
    topupRepository,
    ledgerService,
  });
  const topupController = createTopupController(topupService);
  const requireAuth = createRequireAuth();

  router.post("/card", requireAuth, topupController.topUpCard);
  router.post(
    "/agent-cash",
    requireAuth,
    topupController.topUpAgentCash,
  );

  return router;
}

module.exports = createTopupRoutes;
