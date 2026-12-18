// Observer Pattern Subject: business code publishes a notification,
// subscribed observers deliver it through their provider.
class NotificationSubject {
  constructor() {
    this.observers = [];
  }

  subscribe(observer) {
    if (!observer || typeof observer.update !== "function") {
      throw new Error("Notification observer must implement update()");
    }

    if (!observer.channel || typeof observer.channel !== "string") {
      throw new Error("Notification observer must declare a channel");
    }

    this.observers.push(observer);

    return () => {
      this.unsubscribe(observer);
    };
  }

  unsubscribe(observer) {
    const index = this.observers.indexOf(observer);

    if (index !== -1) {
      this.observers.splice(index, 1);
    }
  }

  observersFor(channel) {
    return this.observers.filter((observer) => observer.channel === channel);
  }

  async dispatch(notification) {
    const observers = this.observersFor(notification.channel);

    if (observers.length === 0) {
      throw new Error(`No notification provider registered for channel ${notification.channel}`);
    }

    for (const observer of observers) {
      await observer.update(notification);
    }
  }
}

module.exports = NotificationSubject;
