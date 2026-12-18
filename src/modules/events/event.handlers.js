const { EVENT_TYPES } = require("./event.types");

function paymentFromEvent(data) {
  if (data && data.payment && typeof data.payment === "object") {
    return data.payment;
  }

  return data;
}

function createEventHandlers({ notificationService, reconciliationService } = {}) {
  const handlers = {};

  if (notificationService) {
    handlers[EVENT_TYPES.PAYMENT_COMPLETED] = async (data) => {
      await notificationService.notify("COMPLETED", paymentFromEvent(data));
    };

    handlers[EVENT_TYPES.PAYMENT_FAILED] = async (data) => {
      await notificationService.notify("FAILED", paymentFromEvent(data));
    };
  }

  if (reconciliationService) {
    handlers[EVENT_TYPES.SETTLEMENT_RECEIVED] = async (data) => {
      await reconciliationService.reconcileSettlementFile(data);
    };
  }

  return handlers;
}

module.exports = {
  createEventHandlers,
  paymentFromEvent
};
