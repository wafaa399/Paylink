const { randomUUID } = require("node:crypto");
const { isValidEventType } = require("./event.types");

function normalizeDate(value, label) {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error(`Event ${label} must be a valid date`);
  }

  return date.toISOString();
}

function createEventEnvelope({ id, type, data, occurredAt }, clock = () => new Date()) {
  if (!isValidEventType(type)) {
    throw new Error(`Invalid event type: ${type}`);
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Event data must be an object");
  }

  return {
    id: id || randomUUID(),
    type,
    occurredAt: occurredAt === undefined ? clock().toISOString() : normalizeDate(occurredAt, "occurredAt"),
    data
  };
}

function validateEventEnvelope(envelope) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new Error("Event envelope must be an object");
  }

  if (typeof envelope.id !== "string" || !envelope.id.trim()) {
    throw new Error("Event id is required");
  }

  if (!isValidEventType(envelope.type)) {
    throw new Error(`Invalid event type: ${envelope.type}`);
  }

  if (!envelope.data || typeof envelope.data !== "object" || Array.isArray(envelope.data)) {
    throw new Error("Event data must be an object");
  }

  return {
    id: envelope.id,
    type: envelope.type,
    occurredAt: envelope.occurredAt === undefined
      ? undefined
      : normalizeDate(envelope.occurredAt, "occurredAt"),
    data: envelope.data
  };
}

module.exports = {
  createEventEnvelope,
  validateEventEnvelope
};
