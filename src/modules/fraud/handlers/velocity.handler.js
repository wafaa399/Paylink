const MAX_PAYMENTS_PER_MINUTE = 5;
const WINDOW_MS = 60 * 1000;
const BLOCK_DURATION_MS = 10 * 60 * 1000;

class VelocityHandler {
  constructor(repository) {
    this.repository = repository;
    this.next = null;
  }

  setNext(handler) {
    this.next = handler;
    return handler;
  }

  async handle(context) {
    const { customerId, at } = context;
    const since = new Date(at.getTime() - WINDOW_MS);
    const recentCount = await this.repository.countPaymentsSince(
      {
        customerId,
        since,
        until: at,
        currentPaymentId: context.currentPaymentId,
      },
      context.client,
    );

    if (recentCount >= MAX_PAYMENTS_PER_MINUTE) {
      const blockedUntil = new Date(at.getTime() + BLOCK_DURATION_MS);
      await this.repository.setBlockedUntil(
        customerId,
        blockedUntil,
        context.client,
      );

      return {
        allowed: false,
        reason:
          "Too many payments in 60 seconds. Account blocked for 10 minutes",
        code: "VELOCITY_BLOCKED",
        blocked_until: blockedUntil.toISOString(),
      };
    }

    return this.next ? this.next.handle(context) : { allowed: true };
  }
}

module.exports = VelocityHandler;
