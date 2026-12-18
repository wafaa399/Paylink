const express = require("express");

const createAdminRepository = require("./admin.repository");
const createAdminService = require("./admin.service");
const createAdminController = require("./admin.controller");

function createAdminAuthRoutes(pool) {
  const router = express.Router();

  const adminRepository = createAdminRepository(pool);
  const adminService = createAdminService(adminRepository);
  const adminController = createAdminController(adminService);

  router.post("/login", adminController.login);

  return router;
}

module.exports = createAdminAuthRoutes;
