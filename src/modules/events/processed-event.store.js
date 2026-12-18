// In-memory idempotency store for consumed event ids.
// It is intentionally bounded so an always-on consumer cannot grow without limit.
function createProcessedEventStore({ maxEntries = 10000 } = {}) {
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("maxEntries must be a positive integer");
  }

  const processed = new Map();

  function has(eventId) {
    return processed.has(String(eventId));
  }

  function markProcessed(eventId) {
    const key = String(eventId);

    if (processed.has(key)) {
      return;
    }

    processed.set(key, true);

    while (processed.size > maxEntries) {
      const oldestKey = processed.keys().next().value;
      processed.delete(oldestKey);
    }
  }

  function size() {
    return processed.size;
  }

  return {
    has,
    markProcessed,
    size
  };
}

module.exports = createProcessedEventStore;
