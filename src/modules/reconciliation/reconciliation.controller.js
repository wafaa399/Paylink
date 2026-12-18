function createReconciliationController(reconciliationService) {
  async function reconcileSettlementFile(req, res) {
    try {
      const result = await reconciliationService.reconcileSettlementFile(req.body || {});

      res.status(201).json({
        status: "success",
        data: result
      });
    } catch (error) {
      let statusCode = 400;

      if (error.message === "Biller not found") {
        statusCode = 404;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message
      });
    }
  }

  async function getReport(req, res) {
    try {
      const result = await reconciliationService.getReport(req.params.reportId);

      res.status(200).json({
        status: "success",
        data: result
      });
    } catch (error) {
      let statusCode = 400;

      if (error.message === "Reconciliation report not found") {
        statusCode = 404;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message
      });
    }
  }

  return {
    reconcileSettlementFile,
    getReport
  };
}

module.exports = createReconciliationController;
