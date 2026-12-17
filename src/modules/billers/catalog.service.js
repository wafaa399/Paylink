function createCatalogService(catalogRepository) {
  function normalizeId(value, label) {
    const numeric = Number(value);

    if (!Number.isInteger(numeric) || numeric <= 0) {
      throw new Error(`Invalid ${label}`);
    }

    return numeric;
  }

  function formatField(field) {
    return {
      field_id: field.field_id,
      service_id: field.service_id,
      field_name: field.field_name,
      field_label: field.field_label,
      data_type: field.data_type,
      is_required: field.is_required,
      validation_rule: field.validation_rule,
      display_order: field.display_order,
    };
  }

  function formatService(service, fields) {
    return {
      service_id: service.service_id,
      biller_id: service.biller_id,
      service_name: service.service_name,
      service_code: service.service_code,
      description: service.description,
      status: service.status,
      min_amount: service.min_amount,
      max_amount: service.max_amount,
      input_fields: fields.map(formatField),
    };
  }

  async function listBillers({ client } = {}) {
    const billers = await catalogRepository.listActiveBillers(client);

    if (billers.length === 0) {
      return [];
    }

    const billerIds = billers.map((biller) => biller.biller_id);
    const services = await catalogRepository.listActiveServices(
      billerIds,
      client,
    );
    const serviceIds = services.map((service) => service.service_id);
    const fields =
      serviceIds.length > 0
        ? await catalogRepository.listFields(serviceIds, client)
        : [];
    const fieldsByService = new Map();

    for (const field of fields) {
      if (!fieldsByService.has(field.service_id)) {
        fieldsByService.set(field.service_id, []);
      }
      fieldsByService.get(field.service_id).push(field);
    }

    const servicesByBiller = new Map();

    for (const service of services) {
      if (!servicesByBiller.has(service.biller_id)) {
        servicesByBiller.set(service.biller_id, []);
      }

      servicesByBiller
        .get(service.biller_id)
        .push(
          formatService(service, fieldsByService.get(service.service_id) || []),
        );
    }

    return billers.map((biller) => ({
      biller_id: biller.biller_id,
      name: biller.name,
      category: biller.category,
      status: biller.status,
      services: servicesByBiller.get(biller.biller_id) || [],
    }));
  }

  async function getBiller(billerId, { client } = {}) {
    const numericId = normalizeId(billerId, "biller ID");
    const biller = await catalogRepository.findActiveBillerById(
      numericId,
      client,
    );

    if (!biller) {
      throw new Error("Biller not found");
    }

    const services = await catalogRepository.listActiveServices(
      [biller.biller_id],
      client,
    );
    const serviceIds = services.map((service) => service.service_id);
    const fields =
      serviceIds.length > 0
        ? await catalogRepository.listFields(serviceIds, client)
        : [];
    const fieldsByService = new Map();

    for (const field of fields) {
      if (!fieldsByService.has(field.service_id)) {
        fieldsByService.set(field.service_id, []);
      }
      fieldsByService.get(field.service_id).push(field);
    }

    return {
      biller_id: biller.biller_id,
      name: biller.name,
      category: biller.category,
      status: biller.status,
      services: services.map((service) =>
        formatService(service, fieldsByService.get(service.service_id) || []),
      ),
    };
  }

  async function getService(serviceId, { client } = {}) {
    const numericId = normalizeId(serviceId, "service ID");
    const service = await catalogRepository.findActiveServiceById(
      numericId,
      client,
    );

    if (!service) {
      throw new Error("Service not found");
    }

    const biller = await catalogRepository.findActiveBillerById(
      service.biller_id,
      client,
    );

    if (!biller) {
      throw new Error("Service not found");
    }

    const fields = await catalogRepository.listServiceFields(numericId, client);

    return {
      biller: {
        biller_id: biller.biller_id,
        name: biller.name,
        category: biller.category,
      },
      ...formatService(service, fields),
    };
  }

  async function assertBillerAvailable(billerId, { client } = {}) {
    const numericId = normalizeId(billerId, "biller ID");
    const biller = await catalogRepository.findActiveBillerById(
      numericId,
      client,
    );

    if (!biller) {
      throw new Error("biller unavailable");
    }

    return biller;
  }

  return { listBillers, getBiller, getService, assertBillerAvailable };
}

module.exports = createCatalogService;
