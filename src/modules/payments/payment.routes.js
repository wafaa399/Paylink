const express = require("express");

const createPaymentController = require("./payment.controller");

function createPaymentRoutes(service, options) {
  const router = express.Router();
  const controller = createPaymentController(service, options);

  router.post("/payments/inquiry", controller.inquire);
  router.post("/payments", controller.pay);
  router.get("/payments/:reference", controller.get);
  router.post("/callbacks/topupnet", controller.topUpNetCallback);

  return router;
}

module.exports = createPaymentRoutes;
