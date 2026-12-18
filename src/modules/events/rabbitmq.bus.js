const { EVENT_TYPES, isValidEventType } = require("./event.types");
const { createEventEnvelope, validateEventEnvelope } = require("./event.envelope");
const createProcessedEventStore = require("./processed-event.store");

function defaultConnect(url) {
  // Loaded lazily so tests and the HTTP server do not need a broker connection.
  const amqplib = require("amqplib");
  return amqplib.connect(url);
}

function errorMessageOf(error) {
  if (error && error.message) {
    return String(error.message).slice(0, 500);
  }

  return "Unknown event handler error";
}

function retryCountOf(message) {
  const headers = (message.properties && message.properties.headers) || {};
  const value = Number(headers["x-retry-count"]);

  return Number.isInteger(value) && value > 0 ? value : 0;
}

function createRabbitEventBus({
  url = process.env.RABBITMQ_URL || "amqp://guest:guest@localhost:5672",
  exchange = process.env.RABBITMQ_EXCHANGE || "paylink.events",
  queue = process.env.RABBITMQ_QUEUE || "paylink.events.main",
  retryQueue = process.env.RABBITMQ_RETRY_QUEUE || "paylink.events.retry",
  deadLetterQueue = process.env.RABBITMQ_DLQ || "paylink.events.dlq",
  bindings = [EVENT_TYPES.PAYMENT_COMPLETED, EVENT_TYPES.PAYMENT_FAILED],
  retryDelayMs = Number(process.env.RABBITMQ_RETRY_DELAY_MS) || 5000,
  maxRetries = Number(process.env.RABBITMQ_MAX_RETRIES) || 3,
  prefetch = Number(process.env.RABBITMQ_PREFETCH) || 10,
  idempotencyStore = createProcessedEventStore(),
  connect = defaultConnect,
  clock = () => new Date(),
  logger = console
} = {}) {
  if (!Array.isArray(bindings) || bindings.some((binding) => !isValidEventType(binding))) {
    throw new Error("Event bindings must be valid event types");
  }

  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0) {
    throw new Error("retryDelayMs must be a non-negative integer");
  }

  if (!Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new Error("maxRetries must be a non-negative integer");
  }

  if (!Number.isInteger(prefetch) || prefetch <= 0) {
    throw new Error("prefetch must be a positive integer");
  }

  if (typeof connect !== "function") {
    throw new Error("connect must be a function");
  }

  let connection = null;
  let channel = null;
  let consumerTag = null;
  let consumerQueue = null;

  async function assertTopology(activeChannel) {
    await activeChannel.assertExchange(exchange, "topic", { durable: true });
    await activeChannel.assertQueue(queue, { durable: true });

    for (const binding of bindings) {
      await activeChannel.bindQueue(queue, exchange, binding);
    }

    await activeChannel.assertQueue(retryQueue, {
      durable: true,
      arguments: {
        "x-message-ttl": retryDelayMs,
        "x-dead-letter-exchange": "",
        "x-dead-letter-routing-key": queue
      }
    });

    await activeChannel.assertQueue(deadLetterQueue, { durable: true });
  }

  async function ensureChannel() {
    if (channel) {
      return channel;
    }

    connection = await connect(url);
    channel = await connection.createChannel();

    if (typeof channel.on === "function") {
      channel.on("error", (error) => {
        if (logger && typeof logger.error === "function") {
          logger.error(`RabbitMQ channel error: ${errorMessageOf(error)}`);
        }
      });
    }

    await assertTopology(channel);
    return channel;
  }

  async function publish(type, data, options = {}) {
    const envelope = createEventEnvelope(
      { id: options.id, type, data, occurredAt: options.occurredAt },
      clock
    );

    return publishEnvelope(envelope);
  }

  async function publishEnvelope(envelope) {
    const validEnvelope = validateEventEnvelope(envelope);
    const activeChannel = await ensureChannel();
    const headers = { "x-retry-count": 0 };

    activeChannel.publish(
      exchange,
      validEnvelope.type,
      Buffer.from(JSON.stringify(validEnvelope), "utf8"),
      {
        persistent: true,
        contentType: "application/json",
        contentEncoding: "utf8",
        messageId: validEnvelope.id,
        type: validEnvelope.type,
        timestamp: Math.floor(clock().getTime() / 1000),
        headers
      }
    );

    return validEnvelope;
  }

  async function deadLetter(message, envelope, error, retryCount) {
    const properties = message.properties || {};
    const headers = {
      ...(properties.headers || {}),
      "x-retry-count": retryCount,
      "x-error": errorMessageOf(error),
      "x-failed-at": clock().toISOString()
    };

    if (envelope) {
      headers["x-event-id"] = envelope.id;
      headers["x-event-type"] = envelope.type;
    }

    await channel.sendToQueue(deadLetterQueue, message.content, {
      persistent: true,
      contentType: properties.contentType || "application/json",
      messageId: (envelope && envelope.id) || properties.messageId,
      headers
    });
  }

  async function handleMessage(message, handlers) {
    const properties = message.properties || {};
    let envelope;

    try {
      const payload = JSON.parse(message.content.toString("utf8"));
      envelope = validateEventEnvelope(payload);
    } catch (error) {
      await deadLetter(message, null, error, retryCountOf(message));
      channel.ack(message);
      return { status: "DEAD_LETTERED", reason: "INVALID_MESSAGE" };
    }

    if (idempotencyStore.has(envelope.id)) {
      channel.ack(message);
      return { status: "DUPLICATE", eventId: envelope.id };
    }

    const handler = handlers[envelope.type];

    if (typeof handler !== "function") {
      channel.ack(message);
      return { status: "IGNORED", eventId: envelope.id };
    }

    try {
      await handler(envelope.data, envelope);
      idempotencyStore.markProcessed(envelope.id);
      channel.ack(message);
      return { status: "PROCESSED", eventId: envelope.id };
    } catch (error) {
      const retryCount = retryCountOf(message);

      if (retryCount < maxRetries) {
        const headers = {
          ...(properties.headers || {}),
          "x-retry-count": retryCount + 1,
          "x-last-error": errorMessageOf(error)
        };

        channel.sendToQueue(retryQueue, message.content, {
          persistent: true,
          contentType: properties.contentType || "application/json",
          messageId: envelope.id,
          type: envelope.type,
          headers
        });
        channel.ack(message);

        return {
          status: "RETRY_SCHEDULED",
          eventId: envelope.id,
          retryCount: retryCount + 1
        };
      }

      await deadLetter(message, envelope, error, retryCount);
      channel.ack(message);

      return { status: "DEAD_LETTERED", eventId: envelope.id, retryCount };
    }
  }

  async function subscribe(handlers = {}) {
    if (!handlers || typeof handlers !== "object" || Array.isArray(handlers)) {
      throw new Error("Event handlers must be an object");
    }

    for (const [type, handler] of Object.entries(handlers)) {
      if (!isValidEventType(type)) {
        throw new Error(`Invalid event type: ${type}`);
      }

      if (typeof handler !== "function") {
        throw new Error(`Handler for ${type} must be a function`);
      }
    }

    const activeChannel = await ensureChannel();
    await activeChannel.prefetch(prefetch);

    const response = await activeChannel.consume(queue, (message) => handleMessage(message, handlers)
      .catch((error) => {
        if (logger && typeof logger.error === "function") {
          logger.error(`RabbitMQ message handling failed: ${errorMessageOf(error)}`);
        }

        try {
          activeChannel.nack(message, false, false);
        } catch {
          // The channel may already be closed during shutdown.
        }
      }));

    consumerTag = response && response.consumerTag ? response.consumerTag : null;
    consumerQueue = queue;

    return consumerTag;
  }

  async function close() {
    const activeChannel = channel;
    const activeConnection = connection;

    channel = null;
    connection = null;

    if (activeChannel && consumerTag && consumerQueue && typeof activeChannel.cancel === "function") {
      try {
        await activeChannel.cancel(consumerTag);
      } catch {
        // Continue closing even if the broker already cancelled the consumer.
      }
    }

    consumerTag = null;
    consumerQueue = null;

    if (activeChannel && typeof activeChannel.close === "function") {
      await activeChannel.close();
    }

    if (activeConnection && typeof activeConnection.close === "function") {
      await activeConnection.close();
    }
  }

  return {
    publish,
    publishEnvelope,
    subscribe,
    close,
    isChannelReady: () => Boolean(channel)
  };
}

module.exports = {
  createRabbitEventBus,
  retryCountOf
};
