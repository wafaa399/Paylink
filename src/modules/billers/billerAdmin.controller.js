function createBillerAdminController(billerAdminService) {
  function statusFor(error) {
    if (error.message === "Biller not found" || error.message === "Service not found") {
      return 404;
    }

    if (
      error.message === "Biller name already exists" ||
      error.message === "Service code already exists for this biller" ||
      error.message === "Input field already exists for this service" ||
      error.message === "Duplicate record"
    ) {
      return 409;
    }

    return 400;
  }

  async function createBiller(req, res) {
    try {
      const body = req.body || {};
      const biller = await billerAdminService.createBiller({
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: body.reason,
        name: body.name,
        category: body.category,
        status: body.status,
        services: body.services,
      });

      res.status(201).json({
        status: "success",
        data: biller,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function updateBiller(req, res) {
    try {
      const body = req.body || {};
      const biller = await billerAdminService.updateBiller({
        billerId: req.params.billerId,
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: body.reason,
        name: body.name,
        category: body.category,
        status: body.status,
      });

      res.status(200).json({
        status: "success",
        data: biller,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function createService(req, res) {
    try {
      const body = req.body || {};
      const service = await billerAdminService.createService({
        billerId: req.params.billerId,
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: body.reason,
        service: body,
      });

      res.status(201).json({
        status: "success",
        data: service,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function updateService(req, res) {
    try {
      const body = req.body || {};
      const service = await billerAdminService.updateService({
        serviceId: req.params.serviceId,
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: body.reason,
        service: body,
      });

      res.status(200).json({
        status: "success",
        data: service,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function addField(req, res) {
    try {
      const body = req.body || {};
      const field = await billerAdminService.addField({
        serviceId: req.params.serviceId,
        adminId: req.adminId,
        adminRole: req.adminRole,
        reason: body.reason,
        field: body,
      });

      res.status(201).json({
        status: "success",
        data: field,
      });
    } catch (error) {
      res.status(statusFor(error)).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { createBiller, updateBiller, createService, updateService, addField };
}

module.exports = createBillerAdminController;
