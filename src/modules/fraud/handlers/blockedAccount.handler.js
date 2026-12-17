class BlockedAccountHandler {
  constructor(repository) {
    this.repository = repository;
    this.next = null;
  }

  setNext(handler) {
    this.next = handler;
    return handler;
  }

  async handle(context) {
    const { customer, at } = context;

    if (customer.account_status !== "ACTIVE") {
      return {
        allowed: false,
        reason: "Account is blocked",
        code: "ACCOUNT_BLOCKED",
      };
    }

    if (customer.blocked_until) {
      const blockedUntil = new Date(customer.blocked_until);

      if (blockedUntil.getTime() > at.getTime()) {
        return {
          allowed: false,
          reason: "Account is temporarily blocked",
          code: "ACCOUNT_TEMPORARILY_BLOCKED",
          blocked_until: blockedUntil.toISOString(),
        };
      }

      await this.repository.clearExpiredBlock(
        context.customerId,
        at,
        context.client,
      );
    }

    return this.next ? this.next.handle(context) : { allowed: true };
  }
}

module.exports = BlockedAccountHandler;
