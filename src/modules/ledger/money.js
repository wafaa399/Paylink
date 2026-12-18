function parseCents(value) {
  const raw = String(value ?? "0").trim();
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const cents =
    BigInt(whole || "0") * 100n + BigInt((fraction + "00").slice(0, 2));

  return negative ? -cents : cents;
}

function formatCents(cents) {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  const whole = absolute / 100n;
  const fraction = (absolute % 100n).toString().padStart(2, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function normalizeId(value, label) {
  if (Number.isSafeInteger(value) && value > 0) {
    return value;
  }

  if (typeof value === "bigint" || (typeof value === "string" && /^\d{1,19}$/.test(value))) {
    const id = BigInt(value);
    if (id > 0n && id <= 9223372036854775807n) {
      return id <= Number.MAX_SAFE_INTEGER ? Number(id) : id.toString();
    }
  }

  throw new Error(`Invalid ${label}`);
}

module.exports = { normalizeId, parseCents, formatCents };
