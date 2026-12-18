const MAX_ATTEMPTS = 3;
const NOTIFICATION_CHANNELS = Object.freeze(["SMS", "EMAIL", "PUSH"]);

const EVENT_TYPES = Object.freeze({
  PAYMENT_COMPLETED: "PAYMENT_COMPLETED",
  PAYMENT_FAILED: "PAYMENT_FAILED"
});

const DEFAULT_CHANNELS_BY_EVENT = Object.freeze({
  [EVENT_TYPES.PAYMENT_COMPLETED]: ["SMS", "PUSH"],
  [EVENT_TYPES.PAYMENT_FAILED]: ["SMS", "PUSH"]
});

const SHORT_EVENT_MAP = Object.freeze({
  COMPLETED: EVENT_TYPES.PAYMENT_COMPLETED,
  FAILED: EVENT_TYPES.PAYMENT_FAILED
});

function normalizeEventType(event) {
  const value = String(event || "").trim().toUpperCase();

  if (!value) {
    throw new Error("Notification event is required");
  }

  return SHORT_EVENT_MAP[value] || value;
}

function defaultSleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function renderMessage({ eventType, channel, payment }) {
  const reference = payment.payment_reference || `#${payment.payment_id}`;
  const amount = payment.total_amount || payment.bill_amount || "0.00";
  const reason = payment.failure_reason || "Payment could not be completed";

  if (eventType === EVENT_TYPES.PAYMENT_COMPLETED) {
    if (channel === "PUSH") {
      return `PayLink: Payment ${reference} completed successfully.`;
    }

    return `PayLink: Your payment ${reference} of ${amount} EGP was successful.`;
  }

  if (eventType === EVENT_TYPES.PAYMENT_FAILED) {
    if (channel === "PUSH") {
      return `PayLink: Payment ${reference} failed. ${reason}.`;
    }

    return `PayLink: Your payment ${reference} failed. Reason: ${reason}.`;
  }

  return `PayLink: Update for payment ${reference}.`;
}

function createNotificationService({
  repository,
  subject,
  clock = () => new Date(),
  sleep = defaultSleep,
  retryDelayMs = Number(process.env.NOTIFICATION_RETRY_DELAY_MS) || 0,
  maxAttempts = MAX_ATTEMPTS,
  channelsByEvent = DEFAULT_CHANNELS_BY_EVENT
}) {
  if (!repository) {
    throw new Error("Notification repository is required");
  }

  if (!subject) {
    throw new Error("Notification subject is required");
  }

  function recipientFor(channel, customer) {
    if (channel === "SMS") {
      return customer.phone || null;
    }

    if (channel === "EMAIL") {
      return customer.email || null;
    }

    return customer.customer_id;
  }

  async function sendNotification({
    customerId,
    paymentId,
    channel,
    eventType,
    message,
    payment = null,
    customer = null
  }) {
    const normalizedChannel = String(channel || "").toUpperCase();
    const normalizedEvent = normalizeEventType(eventType);

    if (!NOTIFICATION_CHANNELS.includes(normalizedChannel)) {
      throw new Error(`Unsupported notification channel: ${channel}`);
    }

    if (!message || typeof message !== "string") {
      throw new Error("Notification message is required");
    }

    const customerRecord = customer || await repository.findCustomerById(customerId);

    if (!customerRecord) {
      throw new Error("Customer not found");
    }

    const notification = await repository.createNotification({
      customerId,
      paymentId,
      channel: normalizedChannel,
      eventType: normalizedEvent,
      message,
      createdAt: clock()
    });

    const payload = {
      ...notification,
      customer: customerRecord,
      payment,
      recipient: recipientFor(normalizedChannel, customerRecord)
    };

    const attempts = [];

    for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber += 1) {
      let result = "SUCCESS";
      let errorMessage = null;

      try {
        await subject.dispatch(payload);
      } catch (error) {
        result = "FAILED";
        errorMessage = error && error.message ? error.message : "Notification delivery failed";
      }

      const attempt = await repository.createAttempt({
        notificationId: notification.notification_id,
        attemptNumber,
        result,
        errorMessage,
        attemptedAt: clock()
      });
      attempts.push(attempt);

      if (result === "SUCCESS") {
        const updated = await repository.updateStatus(notification.notification_id, "SENT");
        return { notification: updated || { ...notification, status: "SENT" }, attempts };
      }

      if (attemptNumber < maxAttempts && retryDelayMs > 0) {
        await sleep(retryDelayMs);
      }
    }

    const updated = await repository.updateStatus(notification.notification_id, "UNDELIVERED");
    return { notification: updated || { ...notification, status: "UNDELIVERED" }, attempts };
  }

  // Port expected by Payment Processing (Person B): notifier.notify(event, payment).
  async function notify(event, payment) {
    if (!payment) {
      throw new Error("Payment is required for notification");
    }

    const eventType = normalizeEventType(event);
    const channels = channelsByEvent[eventType] || [];

    if (channels.length === 0) {
      return [];
    }

    const customer = await repository.findCustomerById(payment.customer_id);

    if (!customer) {
      throw new Error("Customer not found");
    }

    const results = [];

    for (const channel of channels) {
      const message = renderMessage({ eventType, channel, payment });
      const result = await sendNotification({
        customerId: payment.customer_id,
        paymentId: payment.payment_id,
        channel,
        eventType,
        message,
        payment,
        customer
      });
      results.push(result);
    }

    return results;
  }

  return {
    notify,
    sendNotification
  };
}

module.exports = {
  createNotificationService,
  NOTIFICATION_CHANNELS,
  EVENT_TYPES,
  MAX_ATTEMPTS,
  normalizeEventType,
  renderMessage
};
