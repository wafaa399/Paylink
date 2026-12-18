const express = require("express");
const createAuthRoutes = require("./modules/auth/auth.routes");
const createTopupRoutes = require("./modules/topup/topup.routes");
const createWalletRoutes = require("./modules/wallet/wallet.routes");
const createFeesRoutes = require("./modules/fees/fees.routes");
const createFraudRoutes = require("./modules/fraud/fraud.routes");
const createCatalogRoutes = require("./modules/billers/catalog.routes");
const createBillerAdminRoutes = require("./modules/billers/billerAdmin.routes");
const createAdminAuthRoutes = require("./modules/admin/admin.routes");
const createAccountsRoutes = require("./modules/accounts/accounts.routes");
const createPaymentRoutes = require("./modules/payments/payment.routes");
const createReconciliationRoutes = require("./modules/reconciliation/reconciliation.routes");

function createApp(pool, { paymentService, callbackSecret } = {}) {
  const app = express();

  app.use(express.json());

  app.use("/api/auth", createAuthRoutes(pool));
  app.use("/api/fees", createFeesRoutes(pool));
  app.use("/api/fraud", createFraudRoutes(pool));
  app.use("/api/catalog", createCatalogRoutes(pool));
  app.use("/api/admin/auth", createAdminAuthRoutes(pool));
  app.use("/api/admin", createAccountsRoutes(pool));
  app.use("/api/admin", createBillerAdminRoutes(pool));
  app.use("/api/topups", createTopupRoutes(pool));
  app.use("/api/wallets", createWalletRoutes(pool));
  app.use("/api/reconciliation", createReconciliationRoutes(pool));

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
