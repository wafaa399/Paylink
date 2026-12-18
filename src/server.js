require("dotenv").config();

const createApp = require("./app");
const pool = require("./db");
const BillerFactory = require("./modules/billers/biller.factory");
const createPaymentRepository = require("./modules/payments/payment.repository");
const createPaymentService = require("./modules/payments/payment.service");
const startRetryJob = require("./modules/payments/paymentRetry");
const buildPaymentService = require("./compose-payments");
const { createRabbitEventBus } = require("./modules/events");

const PORT = process.env.PORT || 3000;

// Real modules by default; stubs only when PAYMENT_USE_STUBS=true.
let paymentService;
if (process.env.PAYMENT_USE_STUBS === "true") {
    paymentService = createPaymentService({
        repository: createPaymentRepository(pool),
        billerFactory: new BillerFactory(),
        ...require("./modules/payments/payment.stubs")
    });
    console.warn("Payments are running with STUB modules: no money moves");
} else {
    const eventBus = process.env.RABBITMQ_URL ? createRabbitEventBus() : null;
    paymentService = buildPaymentService(pool, { eventBus });
}
startRetryJob(paymentService);

const app = createApp(pool, {
    paymentService,
    callbackSecret: process.env.TOPUPNET_CALLBACK_SECRET
});

app.listen(PORT, () => {
    console.log(`PayLink server is running on port ${PORT}`);
});
