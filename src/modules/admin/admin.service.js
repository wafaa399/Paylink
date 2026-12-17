const { verifyPassword } = require("../auth/password");
const { signToken } = require("../auth/token");

function createAdminService(adminRepository) {
  async function login({ email, password } = {}) {
    if (
      typeof email !== "string" ||
      email.trim().length === 0 ||
      typeof password !== "string" ||
      password.length === 0
    ) {
      throw new Error("Email and password are required");
    }

    const admin = await adminRepository.findAdminByEmail(email.trim());
    const passwordMatches =
      admin && (await verifyPassword(password, admin.password_hash));

    if (!admin || !passwordMatches) {
      throw new Error("Invalid email or password");
    }

    if (!["ADMIN", "SUPPORT"].includes(admin.role)) {
      throw new Error("Admin access required");
    }

    const token = signToken({
      sub: admin.admin_id,
      role: admin.role,
    });

    return {
      admin: {
        admin_id: admin.admin_id,
        full_name: admin.full_name,
        email: admin.email,
        role: admin.role,
      },
      token,
    };
  }

  return { login };
}

module.exports = createAdminService;
