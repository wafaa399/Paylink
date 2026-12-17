function createAccountsController(accountsService) {
  function statusFor(error) {
    if (error.message === "Customer not found") {
      return 404;
    }

    if (
      error.message === "Customer is already verified" ||
      error.message === "Customer is already blocked" ||
      error.message === "Customer is not blocked"
    ) {
      return 409;
    }

    return 400;
  }

  async function upgradeVerification(req, res) {
    try {
      const result = await accountsService.upgradeVerification({
        customerId: req.params.customerId,
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: (req.body || {}).reason,
      });

      res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function block(req, res) {
    try {
      const result = await accountsService.blockCustomer({
        customerId: req.params.customerId,
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: (req.body || {}).reason,
      });

      res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function unblock(req, res) {
    try {
      const result = await accountsService.unblockCustomer({
        customerId: req.params.customerId,
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: (req.body || {}).reason,
      });

      res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { upgradeVerification, block, unblock };
}

module.exports = createAccountsController;
