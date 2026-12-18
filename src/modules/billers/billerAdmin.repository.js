function createBillerAdminRepository(pool) {
  async function findBillerById(billerId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      "SELECT * FROM biller WHERE biller_id = $1",
      [billerId],
    );

    return result.rows[0] || null;
  }

  async function insertBiller(data, client) {
    const result = await client.query(
      `INSERT INTO biller (name, category, status)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [data.name, data.category, data.status],
    );

    return result.rows[0];
  }

  async function updateBiller(billerId, data, client) {
    const result = await client.query(
      `UPDATE biller
       SET name = $2, category = $3, status = $4
       WHERE biller_id = $1
       RETURNING *`,
      [billerId, data.name, data.category, data.status],
    );

    return result.rows[0];
  }

  async function insertService(data, client) {
    const result = await client.query(
      `INSERT INTO biller_service (
         biller_id,
         service_name,
         service_code,
         description,
         status,
         min_amount,
         max_amount
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        data.billerId,
        data.serviceName,
        data.serviceCode,
        data.description ?? null,
        data.status,
        data.minAmount ?? null,
        data.maxAmount ?? null,
      ],
    );

    return result.rows[0];
  }

  async function findServiceById(serviceId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      "SELECT * FROM biller_service WHERE service_id = $1",
      [serviceId],
    );

    return result.rows[0] || null;
  }

  async function updateService(serviceId, data, client) {
    const result = await client.query(
      `UPDATE biller_service
       SET service_name = $2,
           description = $3,
           status = $4,
           min_amount = $5,
           max_amount = $6
       WHERE service_id = $1
       RETURNING *`,
      [
        serviceId,
        data.serviceName,
        data.description ?? null,
        data.status,
        data.minAmount ?? null,
        data.maxAmount ?? null,
      ],
    );

    return result.rows[0];
  }

  async function insertField(data, client) {
    const result = await client.query(
      `INSERT INTO service_input_field (
         service_id,
         field_name,
         field_label,
         data_type,
         is_required,
         validation_rule,
         display_order
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        data.serviceId,
        data.fieldName,
        data.fieldLabel,
        data.dataType,
        data.isRequired,
        data.validationRule ?? null,
        data.displayOrder,
      ],
    );

    return result.rows[0];
  }

  async function listServiceFields(serviceId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM service_input_field
       WHERE service_id = $1
       ORDER BY display_order ASC, field_id ASC`,
      [serviceId],
    );

    return result.rows;
  }

  async function listServices(billerId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM biller_service
       WHERE biller_id = $1
       ORDER BY service_id ASC`,
      [billerId],
    );

    return result.rows;
  }

  return {
    findBillerById,
    insertBiller,
    updateBiller,
    insertService,
    findServiceById,
    updateService,
    insertField,
    listServiceFields,
    listServices,
  };
}

module.exports = createBillerAdminRepository;
