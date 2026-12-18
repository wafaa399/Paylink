const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  EVENT_TYPES,
  isValidEventType,
  createEventEnvelope,
  validateEventEnvelope,
  createProcessedEventStore,
  createRabbitEventBus,
  retryCountOf,
  createEventHandlers,
  paymentFromEvent
} = require("../src/modules/events");
const { createNotificationModule } = require("../src/modules/notifications");

const fixedClock = () => new Date("2026-12-17T09:00:00.000Z");

function createFakeAmqp() {
  const calls = {
    assertExchange: [],
    assertQueue: [],
    bindQueue: [],
    publish: [],
    sendToQueue: [],
    ack: [],
    nack: [],
    prefetch: [],
    consume: [],
    cancel: [],
    channelClose: 0,
    connectionClose: 0,
    connectUrls: []
  };
  let consumerCallback = null;

  const channel = {
    async assertExchange(...args) {
      calls.assertExchange.push(args);
      return {};
    },
    async assertQueue(...args) {
      calls.assertQueue.push(args);
      return { queue: args[0] };
    },
    async bindQueue(...args) {
      calls.bindQueue.push(args);
      return {};
    },
    publish(...args) {
      calls.publish.push(args);
      return true;
    },
    sendToQueue(...args) {
      calls.sendToQueue.push(args);
      return true;
    },
    async prefetch(value) {
      calls.prefetch.push(value);
    },
    async consume(queueName, onMessage) {
      calls.consume.push(queueName);
      consumerCallback = onMessage;
      return { consumerTag: "consumer-1" };
    },
    async cancel(tag) {
      calls.cancel.push(tag);
    },
    async close() {
      calls.channelClose += 1;
    },
    ack(...args) {
      calls.ack.push(args);
    },
    nack(...args) {
      calls.nack.push(args);
    }
  };

  const connection = {
    async createChannel() {
      return channel;
    },
    async close() {
      calls.connectionClose += 1;
    }
  };

  return {
    calls,
    channel,
    connection,
    connect: async (url) => {
      calls.connectUrls.push(url);
      return connection;
    },
    deliver: (message) => consumerCallback(message)
  };
}

function makeMessage(envelope, overrides = {}) {
  const properties = {
    contentType: "application/json",
    headers: { "x-retry-count": 0, ...(overrides.headers || {}) }
  };

  if (overrides.omitHeaders) {
    delete properties.headers;
  }

  return {
    content: overrides.raw !== undefined
      ? Buffer.from(overrides.raw, "utf8")
      : Buffer.from(JSON.stringify(envelope), "utf8"),
    properties: overrides.omitProperties ? undefined : properties
  };
}

test("event types expose the Phase 2 routing keys", () => {
  assert.deepEqual(EVENT_TYPES, {
    PAYMENT_COMPLETED: "payment.completed",
    PAYMENT_FAILED: "payment.failed",
    SETTLEMENT_RECEIVED: "settlement.received"
  });
  assert.equal(isValidEventType("payment.completed"), true);
  assert.equal(isValidEventType("settlement.received"), true);
  assert.equal(isValidEventType("PaymentCompleted"), false);
  assert.equal(isValidEventType("payment"), false);
  assert.equal(isValidEventType(null), false);
});

test("createEventEnvelope builds a complete envelope and validates input", () => {
  const envelope = createEventEnvelope(
    { type: "payment.completed", data: { payment_id: 7 } },
    fixedClock
  );

  assert.equal(typeof envelope.id, "string");
  assert.ok(envelope.id.length > 0);
  assert.equal(envelope.type, "payment.completed");
  assert.equal(envelope.occurredAt, "2026-12-17T09:00:00.000Z");
  assert.deepEqual(envelope.data, { payment_id: 7 });

  const explicit = createEventEnvelope({
    id: "evt-1",
    type: "payment.failed",
    data: { payment_id: 8 },
    occurredAt: new Date("2026-12-16T10:00:00.000Z")
  });
  assert.equal(explicit.id, "evt-1");
  assert.equal(explicit.occurredAt, "2026-12-16T10:00:00.000Z");

  assert.throws(
    () => createEventEnvelope({ type: "INVALID", data: {} }),
    /Invalid event type/
  );
  assert.throws(
    () => createEventEnvelope({ type: "payment.completed", data: null }),
    /Event data must be an object/
  );
  assert.throws(
    () => createEventEnvelope({ type: "payment.completed", data: [] }),
    /Event data must be an object/
  );
  assert.throws(
    () => createEventEnvelope({
      type: "payment.completed",
      data: {},
      occurredAt: "not-a-date"
    }),
    /valid date/
  );
});

test("validateEventEnvelope rejects malformed envelopes", () => {
  assert.throws(() => validateEventEnvelope(null), /must be an object/);
  assert.throws(() => validateEventEnvelope([]), /must be an object/);
  assert.throws(() => validateEventEnvelope({ type: "payment.completed", data: {} }), /id is required/);
  assert.throws(
    () => validateEventEnvelope({ id: "1", type: "payment", data: {} }),
    /Invalid event type/
  );
  assert.throws(
    () => validateEventEnvelope({ id: "1", type: "payment.completed", data: "x" }),
    /Event data must be an object/
  );
  assert.throws(
    () => validateEventEnvelope({ id: "1", type: "payment.completed", data: {}, occurredAt: "bad" }),
    /valid date/
  );

  const valid = validateEventEnvelope({
    id: "evt-9",
    type: "payment.completed",
    data: { payment_id: 1 }
  });
  assert.equal(valid.id, "evt-9");
  assert.equal(valid.occurredAt, undefined);
});

test("processed event store remembers ids and evicts the oldest entries", () => {
  const store = createProcessedEventStore({ maxEntries: 2 });

  assert.equal(store.has("a"), false);
  store.markProcessed("a");
  store.markProcessed("b");
  store.markProcessed("a");
  assert.equal(store.size(), 2);
  assert.equal(store.has("a"), true);

  store.markProcessed("c");
  assert.equal(store.size(), 2);
  assert.equal(store.has("a"), false);
  assert.equal(store.has("b"), true);
  assert.equal(store.has("c"), true);

  assert.throws(() => createProcessedEventStore({ maxEntries: 0 }), /positive integer/);
});

test("retryCountOf reads only positive integer retry headers", () => {
  assert.equal(retryCountOf({ properties: {} }), 0);
  assert.equal(retryCountOf({ properties: { headers: { "x-retry-count": 2 } } }), 2);
  assert.equal(retryCountOf({ properties: { headers: { "x-retry-count": "3" } } }), 3);
  assert.equal(retryCountOf({ properties: { headers: { "x-retry-count": -1 } } }), 0);
  assert.equal(retryCountOf({ properties: { headers: { "x-retry-count": "abc" } } }), 0);
});

test("rabbit event bus validates its configuration", () => {
  assert.throws(
    () => createRabbitEventBus({ bindings: ["bad"] }),
    /valid event types/
  );
  assert.throws(
    () => createRabbitEventBus({ bindings: "payment.completed" }),
    /valid event types/
  );
  assert.throws(
    () => createRabbitEventBus({ retryDelayMs: -1 }),
    /retryDelayMs/
  );
  assert.throws(
    () => createRabbitEventBus({ maxRetries: 1.5 }),
    /maxRetries/
  );
  assert.throws(
    () => createRabbitEventBus({ prefetch: 0 }),
    /prefetch/
  );
  assert.throws(
    () => createRabbitEventBus({ connect: "nope" }),
    /connect must be a function/
  );
});

test("publish declares the topology once and publishes a persistent JSON event", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({
    url: "amqp://test",
    exchange: "paylink.events",
    queue: "paylink.events.main",
    retryQueue: "paylink.events.retry",
    deadLetterQueue: "paylink.events.dlq",
    retryDelayMs: 2500,
    maxRetries: 3,
    connect: fake.connect,
    clock: fixedClock
  });

  const first = await bus.publish("payment.completed", { payment_id: 5 });
  const second = await bus.publish("payment.failed", { payment_id: 6 }, { id: "evt-fixed" });

  assert.equal(fake.calls.connectUrls.length, 1);
  assert.equal(fake.calls.connectUrls[0], "amqp://test");
  assert.equal(bus.isChannelReady(), true);

  assert.deepEqual(fake.calls.assertExchange, [
    ["paylink.events", "topic", { durable: true }]
  ]);
  assert.deepEqual(fake.calls.assertQueue, [
    ["paylink.events.main", { durable: true }],
    ["paylink.events.retry", {
      durable: true,
      arguments: {
        "x-message-ttl": 2500,
        "x-dead-letter-exchange": "",
        "x-dead-letter-routing-key": "paylink.events.main"
      }
    }],
    ["paylink.events.dlq", { durable: true }]
  ]);
  assert.deepEqual(fake.calls.bindQueue, [
    ["paylink.events.main", "paylink.events", "payment.completed"],
    ["paylink.events.main", "paylink.events", "payment.failed"]
  ]);

  assert.equal(fake.calls.publish.length, 2);
  const [exchangeName, routingKey, content, options] = fake.calls.publish[0];
  assert.equal(exchangeName, "paylink.events");
  assert.equal(routingKey, "payment.completed");
  assert.deepEqual(JSON.parse(content.toString("utf8")), {
    id: first.id,
    type: "payment.completed",
    occurredAt: "2026-12-17T09:00:00.000Z",
    data: { payment_id: 5 }
  });
  assert.equal(options.persistent, true);
  assert.equal(options.contentType, "application/json");
  assert.equal(options.messageId, first.id);
  assert.equal(options.type, "payment.completed");
  assert.equal(options.timestamp, Math.floor(fixedClock().getTime() / 1000));
  assert.deepEqual(options.headers, { "x-retry-count": 0 });

  assert.equal(second.id, "evt-fixed");
  assert.equal(fake.calls.publish[1][1], "payment.failed");
});

test("publish and publishEnvelope reject invalid events before touching the channel", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({ connect: fake.connect, clock: fixedClock });

  await assert.rejects(() => bus.publish("bad", {}), /Invalid event type/);
  await assert.rejects(() => bus.publish("payment.completed", null), /Event data must be an object/);
  await assert.rejects(() => bus.publishEnvelope(null), /must be an object/);

  assert.equal(fake.calls.connectUrls.length, 0);
  assert.equal(bus.isChannelReady(), false);
});

test("subscribe consumes events, runs handlers and marks processed ids", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({ connect: fake.connect, clock: fixedClock, prefetch: 4 });
  const handled = [];
  const handlers = {
    "payment.completed": async (data, envelope) => {
      handled.push({ data, id: envelope.id });
    }
  };

  const tag = await bus.subscribe(handlers);
  assert.equal(tag, "consumer-1");
  assert.deepEqual(fake.calls.prefetch, [4]);
  assert.deepEqual(fake.calls.consume, ["paylink.events.main"]);

  const envelope = createEventEnvelope(
    { id: "evt-1", type: "payment.completed", data: { payment_id: 1 } },
    fixedClock
  );

  const first = await fake.deliver(makeMessage(envelope));
  const duplicate = await fake.deliver(makeMessage(envelope));

  assert.equal(first.status, "PROCESSED");
  assert.equal(duplicate.status, "DUPLICATE");
  assert.equal(handled.length, 1);
  assert.deepEqual(handled[0], { data: { payment_id: 1 }, id: "evt-1" });
  assert.equal(fake.calls.ack.length, 2);
  assert.equal(fake.calls.sendToQueue.length, 0);
});

test("events without a handler are acknowledged and ignored", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({ connect: fake.connect, clock: fixedClock });
  await bus.subscribe({});

  const envelope = createEventEnvelope(
    { id: "evt-ignored", type: "settlement.received", data: {} },
    fixedClock
  );
  const result = await fake.deliver(makeMessage(envelope));

  assert.equal(result.status, "IGNORED");
  assert.equal(fake.calls.ack.length, 1);
});

test("failed handlers are retried through the retry queue then dead-lettered", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({
    connect: fake.connect,
    clock: fixedClock,
    maxRetries: 2
  });
  let attempts = 0;
  const handlers = {
    "payment.completed": async () => {
      attempts += 1;
      throw new Error(`boom ${attempts}`);
    }
  };
  await bus.subscribe(handlers);

  const envelope = createEventEnvelope(
    { id: "evt-retry", type: "payment.completed", data: { payment_id: 1 } },
    fixedClock
  );

  const retryOne = await fake.deliver(makeMessage(envelope, { headers: { "x-retry-count": 0 } }));
  assert.equal(retryOne.status, "RETRY_SCHEDULED");
  assert.equal(retryOne.retryCount, 1);
  assert.equal(fake.calls.sendToQueue.length, 1);

  const [retryQueueName, retryContent, retryOptions] = fake.calls.sendToQueue[0];
  assert.equal(retryQueueName, "paylink.events.retry");
  assert.deepEqual(JSON.parse(retryContent.toString("utf8")), envelope);
  assert.equal(retryOptions.persistent, true);
  assert.equal(retryOptions.messageId, "evt-retry");
  assert.equal(retryOptions.headers["x-retry-count"], 1);
  assert.equal(retryOptions.headers["x-last-error"], "boom 1");

  const retryTwo = await fake.deliver(makeMessage(envelope, { headers: { "x-retry-count": 1 } }));
  assert.equal(retryTwo.retryCount, 2);
  assert.equal(fake.calls.sendToQueue.length, 2);
  assert.equal(fake.calls.sendToQueue[1][2].headers["x-retry-count"], 2);

  const deadLettered = await fake.deliver(makeMessage(envelope, { headers: { "x-retry-count": 2 } }));
  assert.equal(deadLettered.status, "DEAD_LETTERED");
  assert.equal(deadLettered.retryCount, 2);
  assert.equal(fake.calls.sendToQueue.length, 3);

  const [dlqName, dlqContent, dlqOptions] = fake.calls.sendToQueue[2];
  assert.equal(dlqName, "paylink.events.dlq");
  assert.deepEqual(JSON.parse(dlqContent.toString("utf8")), envelope);
  assert.equal(dlqOptions.headers["x-error"], "boom 3");
  assert.equal(dlqOptions.headers["x-retry-count"], 2);
  assert.equal(dlqOptions.headers["x-event-id"], "evt-retry");
  assert.equal(dlqOptions.headers["x-event-type"], "payment.completed");
  assert.equal(dlqOptions.headers["x-failed-at"], "2026-12-17T09:00:00.000Z");
  assert.equal(fake.calls.ack.length, 3);
  assert.equal(attempts, 3);
});

test("invalid messages are dead-lettered and acknowledged", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({ connect: fake.connect, clock: fixedClock });
  let called = false;
  await bus.subscribe({
    "payment.completed": async () => {
      called = true;
    }
  });

  const result = await fake.deliver(makeMessage(null, { raw: "{not json" }));

  assert.equal(result.status, "DEAD_LETTERED");
  assert.equal(result.reason, "INVALID_MESSAGE");
  assert.equal(called, false);
  assert.equal(fake.calls.sendToQueue.length, 1);
  assert.equal(fake.calls.sendToQueue[0][0], "paylink.events.dlq");
  assert.equal(fake.calls.sendToQueue[0][2].headers["x-retry-count"], 0);
  assert.match(fake.calls.sendToQueue[0][2].headers["x-error"], /JSON/);
  assert.equal(fake.calls.ack.length, 1);
});

test("messages without properties or headers are handled safely", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({ connect: fake.connect, clock: fixedClock, maxRetries: 1 });
  await bus.subscribe({
    "payment.completed": async () => {
      throw "plain failure";
    }
  });

  const envelope = createEventEnvelope(
    { id: "evt-plain", type: "payment.completed", data: {} },
    fixedClock
  );
  const result = await fake.deliver(makeMessage(envelope, { omitProperties: true }));

  assert.equal(result.status, "RETRY_SCHEDULED");
  assert.equal(fake.calls.sendToQueue[0][2].headers["x-last-error"], "Unknown event handler error");
  assert.equal(retryCountOf(makeMessage(envelope, { omitHeaders: true })), 0);
});

test("subscribe validates handlers and close cancels the consumer and closes resources", async () => {
  const fake = createFakeAmqp();
  const bus = createRabbitEventBus({ connect: fake.connect, clock: fixedClock });

  await assert.rejects(() => bus.subscribe(null), /handlers must be an object/);
  await assert.rejects(() => bus.subscribe([]), /handlers must be an object/);
  await assert.rejects(() => bus.subscribe({ bad: async () => {} }), /Invalid event type/);
  await assert.rejects(
    () => bus.subscribe({ "payment.completed": "nope" }),
    /must be a function/
  );
  assert.equal(fake.calls.connectUrls.length, 0);

  await bus.subscribe({ "payment.completed": async () => {} });
  await bus.close();

  assert.deepEqual(fake.calls.cancel, ["consumer-1"]);
  assert.equal(fake.calls.channelClose, 1);
  assert.equal(fake.calls.connectionClose, 1);
  assert.equal(bus.isChannelReady(), false);

  await bus.close();
  assert.equal(fake.calls.channelClose, 1);
});

test("event handlers route payment events and settlement files to their services", async () => {
  const notified = [];
  const reconciled = [];
  const handlers = createEventHandlers({
    notificationService: {
      async notify(event, payment) {
        notified.push({ event, payment });
      }
    },
    reconciliationService: {
      async reconcileSettlementFile(data) {
        reconciled.push(data);
      }
    }
  });

  assert.deepEqual(Object.keys(handlers).sort(), [
    "payment.completed",
    "payment.failed",
    "settlement.received"
  ]);

  const payment = { payment_id: 12, customer_id: 3 };
  await handlers["payment.completed"]({ payment });
  await handlers["payment.completed"](payment);
  await handlers["payment.failed"]({ payment });
  await handlers["settlement.received"]({
    billerId: 1,
    fileName: "file.csv",
    settlementDate: "2026-12-16",
    content: "payment_reference,biller_txn_ref,amount\nPL-1,EC-1,10.00"
  });

  assert.deepEqual(notified, [
    { event: "COMPLETED", payment },
    { event: "COMPLETED", payment: payment },
    { event: "FAILED", payment }
  ]);
  assert.equal(reconciled.length, 1);
  assert.equal(reconciled[0].billerId, 1);
  assert.deepEqual(createEventHandlers(), {});
  assert.deepEqual(paymentFromEvent(null), null);
});

test("payment completed event triggers real notifications through the observer module", async () => {
  const customer = {
    customer_id: 10,
    full_name: "Test Customer",
    phone: "01000000000",
    email: "test@example.com"
  };
  const notifications = [];
  const attempts = [];
  let sequence = 0;
  const repository = {
    async findCustomerById(customerId) {
      return Number(customerId) === customer.customer_id ? customer : null;
    },
    async createNotification(data) {
      const row = {
        notification_id: ++sequence,
        customer_id: data.customerId,
        payment_id: data.paymentId,
        channel: data.channel,
        event_type: data.eventType,
        message: data.message,
        status: "PENDING",
        created_at: data.createdAt
      };
      notifications.push(row);
      return { ...row };
    },
    async createAttempt(data) {
      const row = {
        attempt_id: attempts.length + 1,
        notification_id: data.notificationId,
        attempt_number: data.attemptNumber,
        result: data.result,
        error_message: data.errorMessage,
        attempted_at: data.attemptedAt
      };
      attempts.push(row);
      return { ...row };
    },
    async updateStatus(notificationId, status) {
      const row = notifications.find((item) => item.notification_id === notificationId);
      row.status = status;
      return { ...row };
    }
  };
  const notificationModule = createNotificationModule({
    repository,
    serviceOptions: { clock: fixedClock }
  });
  notificationModule.providers.SMS.send = async () => ({ delivered: true });
  notificationModule.providers.PUSH.send = async () => ({ delivered: true });
  const handlers = createEventHandlers({ notificationService: notificationModule.service });

  await handlers["payment.completed"]({
    payment: {
      payment_id: 77,
      customer_id: 10,
      payment_reference: "PL-EVT",
      total_amount: "105.00"
    }
  });

  assert.equal(notifications.length, 2);
  assert.deepEqual(notifications.map((item) => item.channel).sort(), ["PUSH", "SMS"]);
  assert.ok(notifications.every((item) => item.status === "SENT"));
  assert.ok(notifications.every((item) => item.event_type === "PAYMENT_COMPLETED"));
  assert.equal(attempts.length, 2);
});
