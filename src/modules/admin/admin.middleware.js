const { verifyToken } = require("../auth/token");

function createRequireAdmin(allowedRoles = ["ADMIN"]) {
  return function requireAdmin(req, res, next) {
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
      const adminId = Number(payload.sub);

      if (!Number.isInteger(adminId) || adminId <= 0) {
        throw new Error("Invalid token");
      }

      if (!allowedRoles.includes(payload.role)) {
        res.status(403).json({
          status: "error",
          message: "Admin access required",
        });
        return;
      }

      req.adminId = adminId;
      req.adminRole = payload.role;
      next();
    } catch {
      res.status(401).json({
        status: "error",
        message: "Invalid or expired token",
      });
    }
  };
}

module.exports = createRequireAdmin;
