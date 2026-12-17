const express = require("express");

const { createFraudRepository } = require("./fraud.repository");
const createFraudService = require("./fraud.service");
const createFraudController = require("./fraud.controller");
const createRequireAuth = require("../auth/auth.middleware");

function createFraudRoutes(pool) {
  const router = express.Router();

  const fraudRepository = createFraudRepository(pool);
  const fraudService = createFraudService(fraudRepository);
  const fraudController = createFraudController(fraudService);
  const requireAuth = createRequireAuth();

  router.post("/check", requireAuth, fraudController.check);

  return router;
}

module.exports = createFraudRoutes;
