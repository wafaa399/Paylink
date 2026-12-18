// Exact money handling for reconciliation: amounts are compared in cents.
function toCents(value) {
  let raw = value;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      throw new Error(`Invalid amount: ${value}`);
    }

    raw = String(raw);
  }

  if (typeof raw !== "string") {
    throw new Error(`Invalid amount: ${value}`);
  }

  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(raw.trim());

  if (!match) {
    throw new Error(`Invalid amount: ${value}`);
  }

  return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
}

function formatCents(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new Error(`Invalid cents amount: ${cents}`);
  }

  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, "0");

  return `${whole}.${fraction}`;
}

module.exports = {
  toCents,
  formatCents
};
