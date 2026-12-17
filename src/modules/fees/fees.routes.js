const express = require("express");

const createFeesRepository = require("./fees.repository");
const createFeeService = require("./fee.service");
const createFeesController = require("./fees.controller");
const createRequireAuth = require("../auth/auth.middleware");

function createFeesRoutes(pool) {
  const router = express.Router();

  const feesRepository = createFeesRepository(pool);
  const feeService = createFeeService(feesRepository);
  const feesController = createFeesController(feeService);
  const requireAuth = createRequireAuth();

  router.get("/quote", requireAuth, feesController.quote);

  return router;
}

module.exports = createFeesRoutes;
