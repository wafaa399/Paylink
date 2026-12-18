const { normalizeId } = require("../ledger/money");
function createWalletController(walletService) {
  function requireOwnCustomerId(req, res, value = req.params.customerId) {
    let requestedId;
    try {
      requestedId = normalizeId(value, "customer ID");
    } catch {
      res.status(400).json({
        status: "error",
        message: "Invalid customer ID",
      });
      return null;
    }

    if (requestedId !== req.customerId) {
      res.status(403).json({
        status: "error",
        message: "Access denied",
      });
      return null;
    }

    return requestedId;
  }

  async function getWallet(req, res) {
    if (requireOwnCustomerId(req, res) === null) {
      return;
    }

    try {
      const wallet = await walletService.getWalletSummary(
        req.params.customerId,
      );

      res.status(200).json({
        status: "success",
        data: wallet,
      });
    } catch (error) {
      let statusCode = 500;

      if (error.message === "Wallet not found") {
        statusCode = 404;
      } else if (error.message === "Invalid customer ID") {
        statusCode = 400;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function getTransactions(req, res) {
    if (requireOwnCustomerId(req, res) === null) {
      return;
    }

    try {
      const transactions = await walletService.getTransactionHistory(
        req.params.customerId,
        {
          limit: req.query.limit,
          offset: req.query.offset,
        },
      );

      res.status(200).json({
        status: "success",
        data: transactions,
      });
    } catch (error) {
      let statusCode = 400;

      if (error.message === "Wallet not found") {
        statusCode = 404;
      } else if (error.message === "Ledger service is not configured") {
        statusCode = 500;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function createWallet(req, res) {
    const customerId = requireOwnCustomerId(req, res, req.body?.customerId ?? null);
    if (customerId === null) {
      return;
    }

    try {
      const wallet = await walletService.createWallet(customerId);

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

  return { getWallet, getTransactions, createWallet };
}

module.exports = createWalletController;
