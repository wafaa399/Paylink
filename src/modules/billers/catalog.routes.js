const express = require("express");

const createCatalogRepository = require("./catalog.repository");
const createCatalogService = require("./catalog.service");
const createCatalogController = require("./catalog.controller");

function createCatalogRoutes(pool) {
  const router = express.Router();

  const catalogRepository = createCatalogRepository(pool);
  const catalogService = createCatalogService(catalogRepository);
  const catalogController = createCatalogController(catalogService);

  router.get("/billers", catalogController.listBillers);
  router.get("/billers/:billerId", catalogController.getBiller);
  router.get("/services/:serviceId", catalogController.getService);

  return router;
}

module.exports = createCatalogRoutes;
