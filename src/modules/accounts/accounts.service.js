const createAccountsRepository = require("./accounts.repository");
const createAdminRepository = require("../admin/admin.repository");

const ADMIN_ERRORS = {
  notFound: "Customer not found",
};

function createAccountsService(pool) {
  const accountsRepository = createAccountsRepository();
  const adminRepository = createAdminRepository(pool);

  function normalizeCustomerId(customerId) {
    const numeric = Number(customerId);

    if (!Number.isInteger(numeric) || numeric <= 0) {
      throw new Error("Invalid customer ID");
    }

    return numeric;
  }

  function normalizeReason(reason) {
    if (typeof reason !== "string" || reason.trim().length === 0) {
      throw new Error("Reason is required");
    }

    return reason.trim();
  }

  function stripPassword(customer) {
    if (!customer) {
      return customer;
    }

    const copy = { ...customer };
    delete copy.password_hash;
    return copy;
  }

  async function withTransaction(work) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        void 0;
      }

      throw error;
    } finally {
      client.release();
    }
  }

  async function upgradeVerification({ customerId, adminId, adminRole, reason }) {
    const numericCustomerId = normalizeCustomerId(customerId);
    const normalizedReason = normalizeReason(reason);

    return withTransaction(async (client) => {
      const customer = await accountsRepository.findCustomerForUpdate(
        numericCustomerId,
        client,
      );

      if (!customer) {
        throw new Error(ADMIN_ERRORS.notFound);
      }

      if (customer.verification_level === "VERIFIED") {
        throw new Error("Customer is already verified");
      }

      const updated = await accountsRepository.updateVerificationLevel(
        numericCustomerId,
        "VERIFIED",
        client,
      );

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "CUSTOMER_VERIFIED",
          reason: normalizedReason,
          entityType: "customer",
          entityId: numericCustomerId,
          oldValue: JSON.stringify({
            verification_level: customer.verification_level,
          }),
          newValue: JSON.stringify({ verification_level: "VERIFIED" }),
        },
        client,
      );

      return stripPassword(updated);
    });
  }

  async function blockCustomer({ customerId, adminId, adminRole, reason }) {
    const numericCustomerId = normalizeCustomerId(customerId);
    const normalizedReason = normalizeReason(reason);

    return withTransaction(async (client) => {
      const customer = await accountsRepository.findCustomerForUpdate(
        numericCustomerId,
        client,
      );

      if (!customer) {
        throw new Error(ADMIN_ERRORS.notFound);
      }

      if (customer.account_status === "BLOCKED") {
        throw new Error("Customer is already blocked");
      }

      const updated = await accountsRepository.updateAccountStatus(
        numericCustomerId,
        "BLOCKED",
        client,
      );

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "ACCOUNT_BLOCKED",
          reason: normalizedReason,
          entityType: "customer",
          entityId: numericCustomerId,
          oldValue: JSON.stringify({
            account_status: customer.account_status,
          }),
          newValue: JSON.stringify({ account_status: "BLOCKED" }),
        },
        client,
      );

      return stripPassword(updated);
    });
  }

  async function unblockCustomer({ customerId, adminId, adminRole, reason }) {
    const numericCustomerId = normalizeCustomerId(customerId);
    const normalizedReason = normalizeReason(reason);

    return withTransaction(async (client) => {
      const customer = await accountsRepository.findCustomerForUpdate(
        numericCustomerId,
        client,
      );

      if (!customer) {
        throw new Error(ADMIN_ERRORS.notFound);
      }

      if (customer.account_status === "ACTIVE" && !customer.blocked_until) {
        throw new Error("Customer is not blocked");
      }

      const updated = await accountsRepository.updateAccountStatus(
        numericCustomerId,
        "ACTIVE",
        client,
      );

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "ACCOUNT_UNBLOCKED",
          reason: normalizedReason,
          entityType: "customer",
          entityId: numericCustomerId,
          oldValue: JSON.stringify({
            account_status: customer.account_status,
            blocked_until: customer.blocked_until,
          }),
          newValue: JSON.stringify({
            account_status: "ACTIVE",
            blocked_until: null,
          }),
        },
        client,
      );

      return stripPassword(updated);
    });
  }

  return {
    upgradeVerification,
    blockCustomer,
    unblockCustomer,
  };
}

module.exports = createAccountsService;
