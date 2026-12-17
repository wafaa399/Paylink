const express = require("express");

const createAccountsService = require("./accounts.service");
const createAccountsController = require("./accounts.controller");
const createRequireAdmin = require("../admin/admin.middleware");

function createAccountsRoutes(pool) {
  const router = express.Router();

  const accountsService = createAccountsService(pool);
  const accountsController = createAccountsController(accountsService);
  const requireAdmin = createRequireAdmin(["ADMIN", "SUPPORT"]);

  router.post(
    "/customers/:customerId/verify",
    requireAdmin,
    accountsController.upgradeVerification,
  );
  router.post(
    "/customers/:customerId/block",
    requireAdmin,
    accountsController.block,
  );
  router.post(
    "/customers/:customerId/unblock",
    requireAdmin,
    accountsController.unblock,
  );

  return router;
}

module.exports = createAccountsRoutes;
