const assert = require("node:assert/strict");
const { test } = require("node:test");
const NotificationSubject = require("../src/modules/notifications/notification.subject");
const createChannelObserver = require("../src/modules/notifications/notification.observer");
const createSimulatedProvider = require("../src/modules/notifications/providers/simulated.provider");
const createNotificationRepository = require("../src/modules/notifications/notification.repository");
const createPaymentService = require("../src/modules/payments/payment.service");
const {
  createNotificationModule,
  createNotificationService
} = require("../src/modules/notifications");

const customer = {
  customer_id: 10,
  full_name: "Test Customer",
  phone: "01000000000",
  email: "test@example.com"
};

const payment = {
  payment_id: 77,
  customer_id: 10,
  payment_reference: "PL-ABC",
  total_amount: "352.50",
  bill_amount: "350.00",
  failure_reason: "Insufficient funds"
};

function createFakeRepository({ customerRecord = customer } = {}) {
  let notificationId = 0;
  let attemptId = 0;
  const notifications = [];
  const attempts = [];

  return {
    notifications,
    attempts,

    async findCustomerById(customerId) {
      if (!customerRecord || Number(customerId) !== customerRecord.customer_id) {
        return null;
      }

      return customerRecord;
    },

    async createNotification(data) {
      const row = {
        notification_id: ++notificationId,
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
        attempt_id: ++attemptId,
        notification_id: data.notificationId,
        attempt_number: data.attemptNumber,
        result: data.result,
        error_message: data.errorMessage,
        attempted_at: data.attemptedAt
      };
      attempts.push(row);
      return { ...row };
    },

    async updateStatus(notificationIdToUpdate, status) {
      const row = notifications.find((item) => item.notification_id === notificationIdToUpdate);

      if (!row) {
        return null;
      }

      row.status = status;
      return { ...row };
    }
  };
}

function createClock() {
  let tick = 0;
  const start = new Date("2026-12-17T12:00:00.000Z").getTime();

  return () => {
    const value = new Date(start + tick * 1000);
    tick += 1;
    return value;
  };
}

function quietProviders() {
  return {
    SMS: createSimulatedProvider({ channel: "SMS", logger: null }),
    EMAIL: createSimulatedProvider({ channel: "EMAIL", logger: null }),
    PUSH: createSimulatedProvider({ channel: "PUSH", logger: null })
  };
}

test("payment COMPLETED sends SMS and PUSH notifications and records attempts", async () => {
  const repository = createFakeRepository();
  const providers = quietProviders();
  const module = createNotificationModule({
    repository,
    providers,
    serviceOptions: { clock: createClock() }
  });

  const results = await module.notifier.notify("COMPLETED", payment);

  assert.equal(results.length, 2);
  assert.deepEqual(
    repository.notifications.map((item) => item.channel).sort(),
    ["PUSH", "SMS"]
  );
  assert.ok(repository.notifications.every((item) => item.status === "SENT"));
  assert.ok(repository.notifications.every((item) => item.event_type === "PAYMENT_COMPLETED"));
  assert.ok(repository.notifications.every((item) => item.payment_id === payment.payment_id));
  assert.ok(repository.notifications.every((item) => item.customer_id === payment.customer_id));
  assert.equal(repository.attempts.length, 2);
  assert.ok(repository.attempts.every((item) => item.attempt_number === 1));
  assert.ok(repository.attempts.every((item) => item.result === "SUCCESS"));
  assert.ok(repository.attempts.every((item) => item.error_message === null));

  assert.equal(providers.SMS.deliveries.length, 1);
  assert.equal(providers.SMS.deliveries[0].recipient, customer.phone);
  assert.match(providers.SMS.deliveries[0].message, /PL-ABC/);
  assert.equal(providers.PUSH.deliveries.length, 1);
  assert.equal(providers.PUSH.deliveries[0].recipient, customer.customer_id);
  assert.equal(providers.EMAIL.deliveries.length, 0);
});

test("payment FAILED notification includes the failure reason", async () => {
  const repository = createFakeRepository();
  const providers = quietProviders();
  const module = createNotificationModule({
    repository,
    providers,
    serviceOptions: { clock: createClock() }
  });

  await module.notifier.notify("FAILED", payment);

  assert.ok(repository.notifications.every((item) => item.event_type === "PAYMENT_FAILED"));
  assert.ok(repository.notifications.every((item) => item.status === "SENT"));
  assert.ok(repository.notifications.every((item) => item.message.includes("Insufficient funds")));
});

test("failed delivery is retried and marked SENT when the third attempt succeeds", async () => {
  const repository = createFakeRepository();
  const providers = quietProviders();
  let smsCalls = 0;
  const sleepCalls = [];

  providers.SMS = createSimulatedProvider({
    channel: "SMS",
    logger: null,
    sendImpl: async () => {
      smsCalls += 1;

      if (smsCalls < 3) {
        throw new Error(`temporary failure ${smsCalls}`);
      }

      return { delivered: true };
    }
  });

  const module = createNotificationModule({
    repository,
    providers,
    serviceOptions: {
      clock: createClock(),
      retryDelayMs: 25,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      }
    }
  });

  const result = await module.service.sendNotification({
    customerId: customer.customer_id,
    paymentId: payment.payment_id,
    channel: "SMS",
    eventType: "PAYMENT_COMPLETED",
    message: "Payment completed"
  });

  assert.equal(result.notification.status, "SENT");
  assert.equal(result.attempts.length, 3);
  assert.deepEqual(result.attempts.map((item) => item.attempt_number), [1, 2, 3]);
  assert.deepEqual(result.attempts.map((item) => item.result), ["FAILED", "FAILED", "SUCCESS"]);
  assert.deepEqual(
    result.attempts.map((item) => item.error_message),
    ["temporary failure 1", "temporary failure 2", null]
  );
  assert.equal(smsCalls, 3);
  assert.deepEqual(sleepCalls, [25, 25]);
  assert.equal(repository.notifications[0].status, "SENT");
});

test("notification becomes UNDELIVERED after the third failed attempt", async () => {
  const repository = createFakeRepository();
  const providers = quietProviders();
  let smsCalls = 0;

  providers.SMS = createSimulatedProvider({
    channel: "SMS",
    logger: null,
    sendImpl: async () => {
      smsCalls += 1;
      throw new Error("provider is down");
    }
  });

  const module = createNotificationModule({
    repository,
    providers,
    serviceOptions: { clock: createClock() }
  });

  const result = await module.service.sendNotification({
    customerId: customer.customer_id,
    paymentId: payment.payment_id,
    channel: "SMS",
    eventType: "PAYMENT_FAILED",
    message: "Payment failed"
  });

  assert.equal(smsCalls, 3);
  assert.equal(result.notification.status, "UNDELIVERED");
  assert.equal(result.attempts.length, 3);
  assert.deepEqual(result.attempts.map((item) => item.attempt_number), [1, 2, 3]);
  assert.ok(result.attempts.every((item) => item.result === "FAILED"));
  assert.ok(result.attempts.every((item) => item.error_message === "provider is down"));
  assert.equal(repository.notifications[0].status, "UNDELIVERED");
  assert.equal(repository.attempts.length, 3);
});

test("Hard Case #5: permanent SMS failure leaves a completed payment and its ledger unchanged", async () => {
  const repository = createFakeRepository();
  const providers = quietProviders();
  let smsCalls = 0;

  providers.SMS = createSimulatedProvider({
    channel: "SMS",
    logger: null,
    sendImpl: async () => {
      smsCalls += 1;
      throw new Error("SMS provider unavailable");
    }
  });

  const notificationModule = createNotificationModule({
    repository,
    providers,
    serviceOptions: { clock: createClock() }
  });

  let paymentRow = {
    payment_id: payment.payment_id,
    payment_reference: payment.payment_reference,
    customer_id: payment.customer_id,
    wallet_id: 5,
    bill_amount: payment.bill_amount,
    total_amount: payment.total_amount,
    status: "SENT_TO_BILLER"
  };
  const statusUpdates = [];
  const ledgerEntries = [];
  const paymentService = createPaymentService({
    repository: {
      async transaction(work) {
        return work({});
      },
      async lockByReference() {
        return { ...paymentRow };
      },
      async updateStatus(client, current, status, options) {
        statusUpdates.push({
          from: current.status,
          to: status,
          reason: options.reason
        });
        paymentRow = { ...current, status };
        return { ...paymentRow };
      }
    },
    billerFactory: { getAdapter: () => { throw new Error("not used"); } },
    fees: { calculate: async () => ({ fee: "2.50", commission: "0.00" }) },
    fraud: { check: async () => ({ allowed: true }) },
    wallet: {
      async capture(client, completedPayment) {
        ledgerEntries.push({
          type: "DEBIT",
          paymentReference: completedPayment.payment_reference,
          amount: completedPayment.total_amount
        });
      },
      async release() {
        throw new Error("completed payment must not be released");
      }
    },
    notifier: notificationModule.notifier,
    logger: { info() {}, warn() {}, error() {} },
    clock: createClock()
  });

  const completed = await paymentService.applyResult(
    payment.payment_reference,
    { status: "SUCCESS" },
    "ElectroCo"
  );

  assert.equal(completed.status, "COMPLETED");
  assert.equal(paymentRow.status, "COMPLETED");
  assert.deepEqual(statusUpdates, [{
    from: "SENT_TO_BILLER",
    to: "COMPLETED",
    reason: "COMPLETED reported by ElectroCo"
  }]);
  assert.deepEqual(ledgerEntries, [{
    type: "DEBIT",
    paymentReference: payment.payment_reference,
    amount: payment.total_amount
  }]);

  assert.equal(smsCalls, 3);
  const smsNotification = repository.notifications.find((item) => item.channel === "SMS");
  const smsAttempts = repository.attempts.filter(
    (item) => item.notification_id === smsNotification.notification_id
  );
  assert.equal(smsNotification.status, "UNDELIVERED");
  assert.equal(smsAttempts.length, 3);
  assert.deepEqual(smsAttempts.map((item) => item.attempt_number), [1, 2, 3]);
  assert.ok(smsAttempts.every((item) => item.result === "FAILED"));
  assert.ok(smsAttempts.every((item) => item.error_message === "SMS provider unavailable"));

  const pushNotification = repository.notifications.find((item) => item.channel === "PUSH");
  assert.equal(pushNotification.status, "SENT");
  assert.equal(providers.PUSH.deliveries.length, 1);
});

test("EMAIL channel is supported and uses the customer email", async () => {
  const repository = createFakeRepository();
  const providers = quietProviders();
  const module = createNotificationModule({
    repository,
    providers,
    serviceOptions: { clock: createClock() }
  });

  const result = await module.service.sendNotification({
    customerId: customer.customer_id,
    paymentId: payment.payment_id,
    channel: "EMAIL",
    eventType: "PAYMENT_FAILED",
    message: "Payment failed"
  });

  assert.equal(result.notification.status, "SENT");
  assert.equal(providers.EMAIL.deliveries.length, 1);
  assert.equal(providers.EMAIL.deliveries[0].recipient, customer.email);
});

test("events without configured channels do not create notifications", async () => {
  const repository = createFakeRepository();
  const module = createNotificationModule({
    repository,
    providers: quietProviders(),
    serviceOptions: { clock: createClock() }
  });

  const results = await module.notifier.notify("SOMETHING_ELSE", payment);

  assert.deepEqual(results, []);
  assert.equal(repository.notifications.length, 0);
});

test("unknown customer rejects without creating a notification", async () => {
  const repository = createFakeRepository({ customerRecord: null });
  const module = createNotificationModule({
    repository,
    providers: quietProviders(),
    serviceOptions: { clock: createClock() }
  });

  await assert.rejects(
    () => module.notifier.notify("COMPLETED", payment),
    /Customer not found/
  );
  assert.equal(repository.notifications.length, 0);
});

test("unsupported channel is rejected before creating a notification", async () => {
  const repository = createFakeRepository();
  const module = createNotificationModule({
    repository,
    providers: quietProviders(),
    serviceOptions: { clock: createClock() }
  });

  await assert.rejects(
    () => module.service.sendNotification({
      customerId: customer.customer_id,
      paymentId: payment.payment_id,
      channel: "WHATSAPP",
      eventType: "PAYMENT_COMPLETED",
      message: "Payment completed"
    }),
    /Unsupported notification channel/
  );
  assert.equal(repository.notifications.length, 0);
});

test("missing observer is recorded as failed attempts and ends UNDELIVERED", async () => {
  const repository = createFakeRepository();
  const subject = new NotificationSubject();
  subject.subscribe(createChannelObserver({
    channel: "SMS",
    provider: { send: async () => {} }
  }));

  const service = createNotificationService({
    repository,
    subject,
    clock: createClock()
  });

  const result = await service.sendNotification({
    customerId: customer.customer_id,
    paymentId: payment.payment_id,
    channel: "EMAIL",
    eventType: "PAYMENT_COMPLETED",
    message: "Payment completed"
  });

  assert.equal(result.notification.status, "UNDELIVERED");
  assert.equal(result.attempts.length, 3);
  assert.match(result.attempts[0].error_message, /No notification provider registered/);
});

test("a new provider plugs into the subject without changing the service", async () => {
  const repository = createFakeRepository();
  const subject = new NotificationSubject();
  const delivered = [];
  const customProvider = {
    async send(notification) {
      delivered.push(notification);
    }
  };
  const unsubscribe = subject.subscribe(createChannelObserver({
    channel: "SMS",
    provider: customProvider
  }));

  const service = createNotificationService({
    repository,
    subject,
    clock: createClock(),
    channelsByEvent: { PAYMENT_COMPLETED: ["SMS"] }
  });

  await service.notify("COMPLETED", payment);

  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].payment.payment_reference, "PL-ABC");

  unsubscribe();
  await assert.rejects(
    () => subject.dispatch({ channel: "SMS" }),
    /No notification provider registered/
  );
});

test("observer and subject validate their inputs", () => {
  assert.throws(() => createChannelObserver({ channel: "SMS" }), /send/);
  assert.throws(
    () => createChannelObserver({ provider: { send() {} } }),
    /channel/
  );

  const subject = new NotificationSubject();
  assert.throws(() => subject.subscribe({ channel: "SMS" }), /update/);
  assert.throws(() => subject.subscribe({ update() {} }), /channel/);
});

test("simulated provider stores deliveries and logs when configured", async () => {
  const logs = [];
  const provider = createSimulatedProvider({
    channel: "SMS",
    logger: { info: (message) => logs.push(message) }
  });

  await provider.send({
    notification_id: 5,
    channel: "SMS",
    recipient: customer.phone,
    event_type: "PAYMENT_COMPLETED",
    message: "Done"
  });

  assert.equal(provider.deliveries.length, 1);
  assert.equal(provider.deliveries[0].notificationId, 5);
  assert.equal(logs.length, 1);
});

test("notification repository issues the expected SQL queries", async () => {
  const queries = [];
  const pool = {
    async query(sql, params) {
      queries.push({ sql, params });

      if (sql.includes("FROM customer")) {
        return { rows: [customer] };
      }

      if (sql.includes("INSERT INTO notification_attempt")) {
        return { rows: [{ attempt_id: 1 }] };
      }

      if (sql.includes("INSERT INTO notification")) {
        return { rows: [{ notification_id: 1, status: "PENDING" }] };
      }

      if (sql.includes("UPDATE notification")) {
        return { rows: [{ notification_id: 1, status: params[1] }] };
      }

      return { rows: [{ notification_id: 1 }] };
    }
  };
  const repository = createNotificationRepository(pool);

  assert.deepEqual(await repository.findCustomerById(10), customer);
  assert.equal((await repository.createNotification({
    customerId: 10,
    paymentId: 77,
    channel: "SMS",
    eventType: "PAYMENT_COMPLETED",
    message: "Done",
    createdAt: new Date()
  })).notification_id, 1);
  assert.equal((await repository.createAttempt({
    notificationId: 1,
    attemptNumber: 1,
    result: "SUCCESS",
    errorMessage: null,
    attemptedAt: new Date()
  })).attempt_id, 1);
  assert.equal((await repository.updateStatus(1, "SENT")).status, "SENT");
  assert.equal((await repository.findById(1)).notification_id, 1);
  await repository.listAttempts(1);

  assert.equal(queries.length, 6);
  assert.match(queries[1].sql, /INSERT INTO notification\b/);
  assert.deepEqual(queries[1].params.slice(0, 5), [10, 77, "SMS", "PAYMENT_COMPLETED", "Done"]);
  assert.match(queries[2].sql, /INSERT INTO notification_attempt/);
  assert.match(queries[3].sql, /UPDATE notification/);
});
