require("dotenv").config();

const pool = require("./db");
const { createNotificationModule } = require("./modules/notifications");
const {
  createReconciliationRepository,
  createReconciliationService
} = require("./modules/reconciliation");
const {
  EVENT_TYPES,
  createRabbitEventBus,
  createEventHandlers
} = require("./modules/events");

async function startWorker() {
  const notificationModule = createNotificationModule({ pool });
  const reconciliationService = createReconciliationService({
    repository: createReconciliationRepository(pool)
  });
  const handlers = createEventHandlers({
    notificationService: notificationModule.service,
    reconciliationService
  });
  const bus = createRabbitEventBus({
    bindings: Object.values(EVENT_TYPES)
  });

  await bus.subscribe(handlers);
  console.log("PayLink event worker is listening for events");

  async function shutdown() {
    await bus.close();
    await pool.end();
    process.exit(0);
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return bus;
}

if (require.main === module) {
  startWorker().catch((error) => {
    console.error(`Failed to start event worker: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { startWorker };
