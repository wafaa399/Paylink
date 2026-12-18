const { verifyToken } = require("./token");

function createRequireAuth() {
  return function requireAuth(req, res, next) {
    const header = req.headers.authorization;

    if (!header || !header.startsWith("Bearer ")) {
      res.status(401).json({
        status: "error",
        message: "Authentication required",
      });
      return;
    }

    const token = header.slice("Bearer ".length).trim();

    try {
      const payload = verifyToken(token);
      const customerId = Number(payload.sub);

      if (!Number.isInteger(customerId) || customerId <= 0) {
        throw new Error("Invalid token");
      }

      req.customerId = customerId;
      next();
    } catch {
      res.status(401).json({
        status: "error",
        message: "Invalid or expired token",
      });
    }
  };
}

module.exports = createRequireAuth;
