function createFeesController(feeService) {
  async function quote(req, res) {
    try {
      const result = await feeService.quote({
        billerId: req.query.billerId,
        amount: req.query.amount,
      });

      res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      let statusCode = 400;

      if (error.message === "Biller not found") {
        statusCode = 404;
      } else if (error.message === "Biller is unavailable") {
        statusCode = 409;
      } else if (error.message === "No active fee configuration found") {
        statusCode = 500;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { quote };
}

module.exports = createFeesController;
