const { test } = require("node:test");
const assert = require("node:assert/strict");

const { getCairoDayBounds } = require("../src/modules/fraud/time");
const BlockedAccountHandler = require("../src/modules/fraud/handlers/blockedAccount.handler");
const DailyLimitHandler = require("../src/modules/fraud/handlers/dailyLimit.handler");
const VelocityHandler = require("../src/modules/fraud/handlers/velocity.handler");

test("Cairo day bounds follow Africa/Cairo midnight in winter", () => {
  const beforeMidnight = getCairoDayBounds(new Date("2026-01-15T21:30:00Z"));
  assert.equal(beforeMidnight.dayStart.toISOString(), "2026-01-14T22:00:00.000Z");
  assert.equal(beforeMidnight.dayEnd.toISOString(), "2026-01-15T22:00:00.000Z");

  const afterMidnight = getCairoDayBounds(new Date("2026-01-15T22:30:00Z"));
  assert.equal(afterMidnight.dayStart.toISOString(), "2026-01-15T22:00:00.000Z");
  assert.equal(afterMidnight.dayEnd.toISOString(), "2026-01-16T22:00:00.000Z");
});

test("Cairo day bounds follow DST in summer", () => {
  const bounds = getCairoDayBounds(new Date("2026-07-15T21:30:00Z"));
  assert.equal(bounds.dayStart.toISOString(), "2026-07-15T21:00:00.000Z");
  assert.equal(bounds.dayEnd.toISOString(), "2026-07-16T21:00:00.000Z");
});

test("Cairo starts the 23-hour spring day when the clock skips midnight", () => {
  const start = new Date("2026-04-23T22:00:00Z");
  const previous = getCairoDayBounds(new Date(start.getTime() - 1));
  const current = getCairoDayBounds(start);

  assert.deepEqual(previous.dayEnd, start);
  assert.deepEqual(current.dayStart, start);
  assert.deepEqual(current.dayEnd, new Date("2026-04-24T21:00:00Z"));
});

test("Cairo keeps both occurrences of the last hour in the 25-hour autumn day", () => {
  const first = getCairoDayBounds(new Date("2026-10-29T20:30:00Z"));
  const repeated = getCairoDayBounds(new Date("2026-10-29T21:30:00Z"));

  assert.deepEqual(first, repeated);
  assert.deepEqual(first.dayStart, new Date("2026-10-28T21:00:00Z"));
  assert.deepEqual(first.dayEnd, new Date("2026-10-29T22:00:00Z"));
  assert.deepEqual(getCairoDayBounds(first.dayEnd).dayStart, first.dayEnd);
});

test("blocked account handler rejects blocked status and active temporary blocks", async () => {
  const cleared = [];
  const repository = {
    clearExpiredBlock: async (customerId, at) => cleared.push({ customerId, at }),
  };
  const handler = new BlockedAccountHandler(repository);
  let nextCalled = 0;
  handler.setNext({
    handle: async () => {
      nextCalled += 1;
      return { allowed: true };
    },
  });
  const at = new Date("2026-01-15T12:00:00Z");

  const blocked = await handler.handle({
    customerId: 1,
    customer: { account_status: "BLOCKED" },
    at,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "Account is blocked");

  const temporary = await handler.handle({
    customerId: 1,
    customer: {
      account_status: "ACTIVE",
      blocked_until: new Date("2026-01-15T12:05:00Z"),
    },
    at,
  });
  assert.equal(temporary.allowed, false);
  assert.equal(temporary.reason, "Account is temporarily blocked");

  const expired = await handler.handle({
    customerId: 1,
    customer: {
      account_status: "ACTIVE",
      blocked_until: new Date("2026-01-15T11:55:00Z"),
    },
    at,
  });
  assert.equal(expired.allowed, true);
  assert.equal(nextCalled, 1);
  assert.equal(cleared.length, 1);
});

test("daily limit handler enforces minimum, maximum and daily limits", async () => {
  const repository = {
    findLimitConfig: async () => ({
      min_transaction_amount: "5.00",
      max_transaction_amount: "10000.00",
      daily_amount_limit: "5000.00",
    }),
    sumDailyPayments: async () => "4900.00",
  };
  const handler = new DailyLimitHandler(repository);
  const at = new Date("2026-01-15T12:00:00Z");
  const customer = {
    customer_type: "CUSTOMER",
    verification_level: "BASIC",
  };

  const tooSmall = await handler.handle({
    customerId: 1,
    customer,
    amountCents: 499n,
    at,
  });
  assert.equal(tooSmall.allowed, false);
  assert.equal(tooSmall.code, "MINIMUM_AMOUNT");

  const tooLarge = await handler.handle({
    customerId: 1,
    customer,
    amountCents: 1000001n,
    at,
  });
  assert.equal(tooLarge.allowed, false);
  assert.equal(tooLarge.code, "SINGLE_PAYMENT_LIMIT");

  const dailyExceeded = await handler.handle({
    customerId: 1,
    customer,
    amountCents: 10001n,
    at,
  });
  assert.equal(dailyExceeded.allowed, false);
  assert.equal(dailyExceeded.code, "DAILY_LIMIT");
  assert.equal(dailyExceeded.reason, "Daily limit of 5000.00 EGP exceeded");

  const withinDaily = await handler.handle({
    customerId: 1,
    customer,
    amountCents: 10000n,
    at,
  });
  assert.equal(withinDaily.allowed, true);
});

test("velocity handler allows the fifth payment and blocks the sixth for 10 minutes", async () => {
  let recent = 4;
  let blockedUntil = null;
  const repository = {
    countPaymentsSince: async () => recent,
    setBlockedUntil: async (_customerId, until) => {
      blockedUntil = until;
    },
  };
  const handler = new VelocityHandler(repository);
  const at = new Date("2026-01-15T12:00:00Z");

  const fifth = await handler.handle({ customerId: 1, at });
  assert.equal(fifth.allowed, true);
  assert.equal(blockedUntil, null);

  recent = 5;
  const sixth = await handler.handle({ customerId: 1, at });
  assert.equal(sixth.allowed, false);
  assert.equal(sixth.code, "VELOCITY_BLOCKED");
  assert.equal(
    blockedUntil.toISOString(),
    new Date(at.getTime() + 10 * 60 * 1000).toISOString(),
  );
});
