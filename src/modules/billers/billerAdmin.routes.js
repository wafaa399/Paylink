const express = require("express");

const createBillerAdminService = require("./billerAdmin.service");
const createBillerAdminController = require("./billerAdmin.controller");
const createRequireAdmin = require("../admin/admin.middleware");

function createBillerAdminRoutes(pool) {
  const router = express.Router();

  const billerAdminService = createBillerAdminService(pool);
  const billerAdminController = createBillerAdminController(billerAdminService);
  const requireAdmin = createRequireAdmin(["ADMIN"]);

  router.post("/billers", requireAdmin, billerAdminController.createBiller);
  router.patch(
    "/billers/:billerId",
    requireAdmin,
    billerAdminController.updateBiller,
  );
  router.post(
    "/billers/:billerId/services",
    requireAdmin,
    billerAdminController.createService,
  );
  router.patch(
    "/services/:serviceId",
    requireAdmin,
    billerAdminController.updateService,
  );
  router.post(
    "/services/:serviceId/fields",
    requireAdmin,
    billerAdminController.addField,
  );

  return router;
}

module.exports = createBillerAdminRoutes;
