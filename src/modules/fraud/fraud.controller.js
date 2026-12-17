function createFraudController(fraudService) {
  async function check(req, res) {
    try {
      const { amount, billerId } = req.body || {};
      const result = await fraudService.checkPayment({
        customerId: req.customerId,
        amount,
        billerId,
      });

      res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      const statusCode = error.message === "Customer not found" ? 404 : 400;

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { check };
}

module.exports = createFraudController;
