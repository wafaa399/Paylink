const { hashPassword, verifyPassword } = require("./password");
const { signToken } = require("./token");

function sanitizeCustomer(customer) {
  const copy = { ...customer };
  delete copy.password_hash;
  return copy;
}

function createAuthService(authRepository) {
  async function register({ fullName, email, phone, password } = {}) {
    if (typeof fullName !== "string" || fullName.trim().length === 0) {
      throw new Error("Full name is required");
    }

    if (typeof email !== "string" || email.trim().length === 0) {
      throw new Error("Email is required");
    }

    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      throw new Error("Invalid email");
    }

    if (typeof phone !== "string" || phone.trim().length === 0) {
      throw new Error("Phone is required");
    }

    if (!/^\+?\d{8,15}$/.test(phone.trim())) {
      throw new Error("Invalid phone");
    }

    if (typeof password !== "string" || password.length === 0) {
      throw new Error("Password is required");
    }

    if (password.length < 8) {
      throw new Error("Password must be at least 8 characters");
    }

    const passwordHash = await hashPassword(password);
    const { customer, wallet } = await authRepository.createWithWallet({
      fullName: fullName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      passwordHash,
    });

    return {
      customer: sanitizeCustomer(customer),
      wallet,
      token: signToken({ sub: customer.customer_id }),
    };
  }

  async function login({ phone, password } = {}) {
    if (
      typeof phone !== "string" ||
      phone.trim().length === 0 ||
      typeof password !== "string" ||
      password.length === 0
    ) {
      throw new Error("Phone and password are required");
    }

    const customer = await authRepository.findByPhone(phone.trim());
    const passwordMatches =
      customer && (await verifyPassword(password, customer.password_hash));

    if (!customer || !passwordMatches) {
      throw new Error("Invalid phone or password");
    }

    if (customer.account_status !== "ACTIVE") {
      throw new Error("Customer account is blocked");
    }

    return {
      customer: sanitizeCustomer(customer),
      token: signToken({ sub: customer.customer_id }),
    };
  }

  return { register, login };
}

module.exports = createAuthService;
