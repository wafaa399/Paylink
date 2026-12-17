const createBillerAdminRepository = require("./billerAdmin.repository");
const createAdminRepository = require("../admin/admin.repository");

const CATEGORIES = ["ELECTRICITY", "WATER", "MOBILE", "INTERNET"];
const STATUSES = ["ACTIVE", "INACTIVE"];
const DATA_TYPES = ["TEXT", "NUMBER", "EMAIL", "PHONE"];

function createBillerAdminService(pool) {
  const billerAdminRepository = createBillerAdminRepository(pool);
  const adminRepository = createAdminRepository(pool);

  function withTransaction(work) {
    return (async () => {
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
    })();
  }

  function requireText(value, label) {
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new Error(`${label} is required`);
    }

    return value.trim();
  }

  function normalizeCategory(category) {
    if (!CATEGORIES.includes(category)) {
      throw new Error("Invalid biller category");
    }

    return category;
  }

  function normalizeStatus(status, allowed, label) {
    if (!allowed.includes(status)) {
      throw new Error(`Invalid ${label} status`);
    }

    return status;
  }

  function normalizeAmount(value, label) {
    if (value === undefined || value === null || value === "") {
      return null;
    }

    const raw = String(value);

    if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
      throw new Error(`Invalid ${label}`);
    }

    return raw;
  }

  function normalizeService(service, partial = false) {
    const result = {};

    if (!partial || service.serviceName !== undefined) {
      result.serviceName = requireText(service.serviceName, "Service name");
    }

    if (!partial || service.serviceCode !== undefined) {
      result.serviceCode = requireText(service.serviceCode, "Service code");
    }

    result.description =
      service.description === undefined || service.description === null
        ? null
        : String(service.description);
    result.status =
      service.status === undefined
        ? "ACTIVE"
        : normalizeStatus(service.status, STATUSES, "service");
    result.minAmount = normalizeAmount(service.minAmount, "minimum amount");
    result.maxAmount = normalizeAmount(service.maxAmount, "maximum amount");

    if (
      result.minAmount !== null &&
      result.maxAmount !== null &&
      Number(result.maxAmount) < Number(result.minAmount)
    ) {
      throw new Error("Maximum amount must be greater than minimum amount");
    }

    return result;
  }

  function normalizeField(field) {
    const dataType = field.dataType ?? "TEXT";

    if (!DATA_TYPES.includes(dataType)) {
      throw new Error("Invalid field data type");
    }

    const displayOrder =
      field.displayOrder === undefined ? 1 : Number(field.displayOrder);

    if (!Number.isInteger(displayOrder) || displayOrder <= 0) {
      throw new Error("Invalid display order");
    }

    return {
      fieldName: requireText(field.fieldName, "Field name"),
      fieldLabel: requireText(field.fieldLabel, "Field label"),
      dataType,
      isRequired: field.isRequired === undefined ? true : Boolean(field.isRequired),
      validationRule:
        field.validationRule === undefined || field.validationRule === null
          ? null
          : String(field.validationRule),
      displayOrder,
    };
  }

  function translateDuplicate(error) {
    if (error.code !== "23505") {
      throw error;
    }

    if (error.constraint === "biller_name_key") {
      throw new Error("Biller name already exists");
    }

    if (error.constraint === "biller_service_biller_id_service_code_key") {
      throw new Error("Service code already exists for this biller");
    }

    if (error.constraint === "service_input_field_service_id_field_name_key") {
      throw new Error("Input field already exists for this service");
    }

    throw new Error("Duplicate record");
  }

  async function assertBillerExists(billerId, client) {
    const numericId = Number(billerId);

    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw new Error("Invalid biller ID");
    }

    const biller = await billerAdminRepository.findBillerById(
      numericId,
      client,
    );

    if (!biller) {
      throw new Error("Biller not found");
    }

    return biller;
  }

  async function assertServiceExists(serviceId, client) {
    const numericId = Number(serviceId);

    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw new Error("Invalid service ID");
    }

    const service = await billerAdminRepository.findServiceById(
      numericId,
      client,
    );

    if (!service) {
      throw new Error("Service not found");
    }

    return service;
  }

  async function createBiller({
    adminId,
    adminRole,
    reason,
    name,
    category,
    status = "ACTIVE",
    services = [],
  }) {
    const normalizedName = requireText(name, "Biller name");
    const normalizedCategory = normalizeCategory(category);
    const normalizedStatus = normalizeStatus(status, STATUSES, "biller");

    if (!Array.isArray(services)) {
      throw new Error("Services must be an array");
    }

    const preparedServices = services.map((service) => {
      const normalized = normalizeService(service);
      const fields = Array.isArray(service.inputFields)
        ? service.inputFields.map(normalizeField)
        : [];

      return { ...normalized, fields };
    });

    return withTransaction(async (client) => {
      let biller;

      try {
        biller = await billerAdminRepository.insertBiller(
          {
            name: normalizedName,
            category: normalizedCategory,
            status: normalizedStatus,
          },
          client,
        );
      } catch (error) {
        translateDuplicate(error);
      }

      const createdServices = [];

      for (const service of preparedServices) {
        let createdService;

        try {
          createdService = await billerAdminRepository.insertService(
            { ...service, billerId: biller.biller_id },
            client,
          );
        } catch (error) {
          translateDuplicate(error);
        }

        const createdFields = [];

        for (const field of service.fields) {
          let createdField;

          try {
            createdField = await billerAdminRepository.insertField(
              { ...field, serviceId: createdService.service_id },
              client,
            );
          } catch (error) {
            translateDuplicate(error);
          }

          createdFields.push(createdField);
        }

        createdServices.push({
          ...createdService,
          input_fields: createdFields,
        });
      }

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "BILLER_CREATED",
          reason: reason ?? null,
          entityType: "biller",
          entityId: biller.biller_id,
          newValue: JSON.stringify({
            name: biller.name,
            category: biller.category,
            status: biller.status,
            services: createdServices.map((service) => ({
              service_code: service.service_code,
              service_name: service.service_name,
            })),
          }),
        },
        client,
      );

      return {
        ...biller,
        services: createdServices,
      };
    });
  }

  async function updateBiller({
    billerId,
    adminId,
    adminRole,
    reason,
    name,
    category,
    status,
  }) {
    return withTransaction(async (client) => {
      const existing = await assertBillerExists(billerId, client);
      const next = {
        name:
          name === undefined
            ? existing.name
            : requireText(name, "Biller name"),
        category:
          category === undefined
            ? existing.category
            : normalizeCategory(category),
        status:
          status === undefined
            ? existing.status
            : normalizeStatus(status, STATUSES, "biller"),
      };
      let updated;

      try {
        updated = await billerAdminRepository.updateBiller(
          existing.biller_id,
          next,
          client,
        );
      } catch (error) {
        translateDuplicate(error);
      }

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "BILLER_UPDATED",
          reason: reason ?? null,
          entityType: "biller",
          entityId: existing.biller_id,
          oldValue: JSON.stringify({
            name: existing.name,
            category: existing.category,
            status: existing.status,
          }),
          newValue: JSON.stringify({
            name: updated.name,
            category: updated.category,
            status: updated.status,
          }),
        },
        client,
      );

      return updated;
    });
  }

  async function createService({
    billerId,
    adminId,
    adminRole,
    reason,
    service,
  }) {
    const normalized = normalizeService(service || {});
    const fields = Array.isArray(service?.inputFields)
      ? service.inputFields.map(normalizeField)
      : [];

    return withTransaction(async (client) => {
      const biller = await assertBillerExists(billerId, client);
      let created;

      try {
        created = await billerAdminRepository.insertService(
          { ...normalized, billerId: biller.biller_id },
          client,
        );
      } catch (error) {
        translateDuplicate(error);
      }

      const createdFields = [];

      for (const field of fields) {
        let createdField;

        try {
          createdField = await billerAdminRepository.insertField(
            { ...field, serviceId: created.service_id },
            client,
          );
        } catch (error) {
          translateDuplicate(error);
        }

        createdFields.push(createdField);
      }

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "SERVICE_CREATED",
          reason: reason ?? null,
          entityType: "biller_service",
          entityId: created.service_id,
          newValue: JSON.stringify({
            biller_id: biller.biller_id,
            service_code: created.service_code,
            service_name: created.service_name,
            status: created.status,
          }),
        },
        client,
      );

      return { ...created, input_fields: createdFields };
    });
  }

  async function updateService({
    serviceId,
    adminId,
    adminRole,
    reason,
    service,
  }) {
    return withTransaction(async (client) => {
      const existing = await assertServiceExists(serviceId, client);
      const partial = normalizeService(service || {}, true);
      const next = {
        serviceName:
          service?.serviceName === undefined
            ? existing.service_name
            : partial.serviceName,
        description:
          service?.description === undefined
            ? existing.description
            : partial.description,
        status:
          service?.status === undefined ? existing.status : partial.status,
        minAmount:
          service?.minAmount === undefined
            ? existing.min_amount
            : partial.minAmount,
        maxAmount:
          service?.maxAmount === undefined
            ? existing.max_amount
            : partial.maxAmount,
      };

      if (
        next.minAmount !== null &&
        next.maxAmount !== null &&
        Number(next.maxAmount) < Number(next.minAmount)
      ) {
        throw new Error("Maximum amount must be greater than minimum amount");
      }

      const updated = await billerAdminRepository.updateService(
        existing.service_id,
        next,
        client,
      );

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "SERVICE_UPDATED",
          reason: reason ?? null,
          entityType: "biller_service",
          entityId: existing.service_id,
          oldValue: JSON.stringify({
            service_name: existing.service_name,
            description: existing.description,
            status: existing.status,
            min_amount: existing.min_amount,
            max_amount: existing.max_amount,
          }),
          newValue: JSON.stringify({
            service_name: updated.service_name,
            description: updated.description,
            status: updated.status,
            min_amount: updated.min_amount,
            max_amount: updated.max_amount,
          }),
        },
        client,
      );

      return updated;
    });
  }

  async function addField({
    serviceId,
    adminId,
    adminRole,
    reason,
    field,
  }) {
    const normalized = normalizeField(field || {});

    return withTransaction(async (client) => {
      const service = await assertServiceExists(serviceId, client);
      let created;

      try {
        created = await billerAdminRepository.insertField(
          { ...normalized, serviceId: service.service_id },
          client,
        );
      } catch (error) {
        translateDuplicate(error);
      }

      await adminRepository.insertAuditLog(
        {
          actorType: adminRole,
          adminId,
          action: "SERVICE_FIELD_CREATED",
          reason: reason ?? null,
          entityType: "service_input_field",
          entityId: created.field_id,
          newValue: JSON.stringify({
            service_id: service.service_id,
            field_name: created.field_name,
            field_label: created.field_label,
            data_type: created.data_type,
          }),
        },
        client,
      );

      return created;
    });
  }

  return { createBiller, updateBiller, createService, updateService, addField };
}

module.exports = createBillerAdminService;
