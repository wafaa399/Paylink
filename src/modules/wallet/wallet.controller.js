function createWalletController(walletService) {
  async function getWallet(req, res) {
    try {
      const wallet = await walletService.getWalletByCustomerId(
        req.params.customerId,
      );

      res.status(200).json({
        status: "success",
        data: wallet,
      });
    } catch (error) {
      const statusCode = error.message === "Wallet not found" ? 404 : 400;

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function createWallet(req, res) {
    try {
      const wallet = await walletService.createWallet(req.body.customerId);

      res.status(201).json({
        status: "success",
        data: wallet,
      });
    } catch (error) {
      let statusCode = 400;

      if (error.message === "Customer not found") {
        statusCode = 404;
      } else if (error.message === "Customer account is blocked") {
        statusCode = 403;
      } else if (error.message === "Customer already has a wallet") {
        statusCode = 409;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { getWallet, createWallet };
}

module.exports = createWalletController;
