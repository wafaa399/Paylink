function createTopupController(topupService) {
  function statusFor(error) {
    if (error.message === "Customer not found") {
      return 404;
    }

    if (
      error.message === "Customer account is blocked" ||
      error.message === "Agent account is not authorized"
    ) {
      return 403;
    }

    if (error.message === "Idempotency key already used") {
      return 409;
    }

    return 400;
  }

  async function topUpCard(req, res) {
    try {
      const { amount, cardNumber, simulateDecline, idempotencyKey } =
        req.body || {};
      const topUp = await topupService.topUpCard({
        customerId: req.customerId,
        amount,
        cardNumber,
        simulateDecline,
        idempotencyKey,
      });

      res.status(201).json({
        status: "success",
        data: topUp,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function topUpAgentCash(req, res) {
    try {
      const { customerId, amount, idempotencyKey } = req.body || {};
      const topUp = await topupService.topUpAgentCash({
        agentId: req.customerId,
        customerId,
        amount,
        idempotencyKey,
      });

      res.status(201).json({
        status: "success",
        data: topUp,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { topUpCard, topUpAgentCash };
}

module.exports = createTopupController;
