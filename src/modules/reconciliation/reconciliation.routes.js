const express = require("express");

const createReconciliationRepository = require("./reconciliation.repository");
const createReconciliationService = require("./reconciliation.service");
const createReconciliationController = require("./reconciliation.controller");

function createReconciliationRoutes(pool, options = {}) {
  const router = express.Router();

  const repository = options.repository || createReconciliationRepository(pool);
  const service = createReconciliationService({
    repository,
    ...(options.serviceOptions || {})
  });
  const controller = createReconciliationController(service);

  router.post("/settlements", controller.reconcileSettlementFile);
  router.get("/reports/:reportId", controller.getReport);

  return router;
}

module.exports = createReconciliationRoutes;
