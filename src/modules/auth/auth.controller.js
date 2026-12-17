function createAuthController(authService) {
  async function register(req, res) {
    try {
      const { fullName, email, phone, password } = req.body || {};
      const result = await authService.register({
        fullName,
        email,
        phone,
        password,
      });

      res.status(201).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      const statusCode =
        error.message === "Email or phone already in use" ? 409 : 400;

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  async function login(req, res) {
    try {
      const { phone, password } = req.body || {};
      const result = await authService.login({ phone, password });

      res.status(200).json({
        status: "success",
        data: result,
      });
    } catch (error) {
      let statusCode = 400;

      if (error.message === "Invalid phone or password") {
        statusCode = 401;
      } else if (error.message === "Customer account is blocked") {
        statusCode = 403;
      }

      res.status(statusCode).json({
        status: "error",
        message: error.message,
      });
    }
  }

  return { register, login };
}

module.exports = createAuthController;
