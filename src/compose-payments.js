// Builds the Payment Processing service with the real Wallet, Fees, Fraud and
// Notification modules. server.js and the integration test both use this function,
// so the test checks the same wiring that runs in production.
const BillerFactory = require("./modules/billers/biller.factory");
const createPaymentRepository = require("./modules/payments/payment.repository");
const createPaymentService = require("./modules/payments/payment.service");
const { createEventNotifier } = require("./modules/payments/payment.events");
const createWalletModule = require("./modules/wallet");
const createFeeService = require("./modules/fees/fee.service");
const createFeesRepository = require("./modules/fees/fees.repository");
const createFraudService = require("./modules/fraud/fraud.service");
const { createFraudRepository } = require("./modules/fraud/fraud.repository");
const { createNotificationModule } = require("./modules/notifications");

function buildPaymentService(pool, { eventBus, billerFactory = new BillerFactory(), logger = console } = {}) {
  const directNotifier = createNotificationModule({ pool }).notifier;

  return createPaymentService({
    repository: createPaymentRepository(pool),
    billerFactory,
    wallet: createWalletModule(pool).money,
    fees: createFeeService(createFeesRepository(pool)),
    fraud: createFraudService(createFraudRepository(pool)),
    // With a bus, results are published as events; without one, notify directly.
    notifier: eventBus
      ? createEventNotifier({ bus: eventBus, fallback: directNotifier, logger })
      : directNotifier,
    logger,
  });
}

module.exports = buildPaymentService;
