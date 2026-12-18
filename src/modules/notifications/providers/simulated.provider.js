// Simulated provider for Phase 2: real SMS/email/push gateways are out of scope.
// A new provider only needs a send(notification) method.
function createSimulatedProvider({ channel, sendImpl, logger = console } = {}) {
  const deliveries = [];

  return {
    channel,
    deliveries,

    async send(notification) {
      if (typeof sendImpl === "function") {
        return sendImpl(notification);
      }

      deliveries.push({
        notificationId: notification.notification_id,
        channel: notification.channel,
        recipient: notification.recipient,
        eventType: notification.event_type,
        message: notification.message
      });

      if (logger && typeof logger.info === "function") {
        logger.info(`[simulated:${channel}] notification ${notification.notification_id} delivered`);
      }

      return { delivered: true };
    }
  };
}

module.exports = createSimulatedProvider;
