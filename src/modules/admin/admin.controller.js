function createAdminController(adminService) {
  async function login(req, res) {
    try {
      const { email, password } = req.body || {};
      const result = await adminService.login({ email, password });

      res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      let statusCode = 400;

      if (error.message === "Invalid email or password") {
        statusCode = 401;
      } else if (error.message === "Admin access required") {
        statusCode = 403;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { login };
}

module.exports = createAdminController;
