const NotificationSubject = require("./notification.subject");
const createChannelObserver = require("./notification.observer");
const createSimulatedProvider = require("./providers/simulated.provider");
const createNotificationRepository = require("./notification.repository");
const { createNotificationService } = require("./notification.service");

function createNotificationModule({
  pool,
  subject = new NotificationSubject(),
  repository = pool ? createNotificationRepository(pool) : null,
  providers = {},
  serviceOptions = {}
} = {}) {
  const resolvedProviders = {
    SMS: providers.SMS || createSimulatedProvider({ channel: "SMS" }),
    EMAIL: providers.EMAIL || createSimulatedProvider({ channel: "EMAIL" }),
    PUSH: providers.PUSH || createSimulatedProvider({ channel: "PUSH" })
  };

  for (const [channel, provider] of Object.entries(resolvedProviders)) {
    subject.subscribe(createChannelObserver({ channel, provider }));
  }

  const service = createNotificationService({
    repository,
    subject,
    ...serviceOptions
  });

  return {
    subject,
    repository,
    providers: resolvedProviders,
    service,
    notifier: {
      notify: (event, payment) => service.notify(event, payment)
    }
  };
}

module.exports = {
  createNotificationModule,
  NotificationSubject,
  createChannelObserver,
  createSimulatedProvider,
  createNotificationRepository,
  createNotificationService
};
