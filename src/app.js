const express = require("express");
const createWalletRoutes = require("./modules/wallet/wallet.routes");
const createPaymentRoutes = require("./modules/payments/payment.routes");

function createApp(pool, { paymentService, callbackSecret } = {}) {
  const app = express();

  app.use(express.json());

  app.use("/api/wallets", createWalletRoutes(pool));

  if (paymentService) {
    app.use("/api", createPaymentRoutes(paymentService, { callbackSecret }));
  }

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");

      res.status(200).json({
        status: "OK",
        application: "PayLink",
        database: "Connected",
      });
    } catch {
      res.status(503).json({
        status: "ERROR",
        application: "PayLink",
        database: "Disconnected",
      });
    }
  });

  return app;
}

module.exports = createApp;