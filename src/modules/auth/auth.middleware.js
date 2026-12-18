const { normalizeId } = require("../ledger/money");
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
      req.customerId = normalizeId(payload.sub, "customer ID");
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
