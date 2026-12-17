function createCatalogController(catalogService) {
  async function listBillers(_req, res) {
    try {
      const billers = await catalogService.listBillers();

      res.status(200).json({
        status: "success",
        data: billers,
      });
    } catch (error) {
      res.status(500).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function getBiller(req, res) {
    try {
      const biller = await catalogService.getBiller(req.params.billerId);

      res.status(200).json({
        status: "success",
        data: biller,
      });
    } catch (error) {
      res.status(error.message === "Biller not found" ? 404 : 400).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function getService(req, res) {
    try {
      const service = await catalogService.getService(req.params.serviceId);

      res.status(200).json({
        status: "success",
        data: service,
      });
    } catch (error) {
      res.status(error.message === "Service not found" ? 404 : 400).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { listBillers, getBiller, getService };
}

module.exports = createCatalogController;
