// Observer Pattern Observer: adapts a notification provider to the subject.
function createChannelObserver({ channel, provider }) {
  if (!channel || typeof channel !== "string") {
    throw new Error("Observer channel is required");
  }

  if (!provider || typeof provider.send !== "function") {
    throw new Error("Notification provider must implement send()");
  }

  return {
    channel,
    provider,
    async update(notification) {
      await provider.send(notification);
    }
  };
}

module.exports = createChannelObserver;
