function createCatalogRepository(pool) {
  async function listActiveBillers(client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT biller_id, name, category, status, created_at
       FROM biller
       WHERE status = 'ACTIVE'
       ORDER BY name ASC, biller_id ASC`,
    );

    return result.rows;
  }

  async function listActiveServices(billerIds, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM biller_service
       WHERE status = 'ACTIVE'
         AND biller_id = ANY($1::BIGINT[])
       ORDER BY service_name ASC, service_id ASC`,
      [billerIds],
    );

    return result.rows;
  }

  async function listFields(serviceIds, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT *
       FROM service_input_field
       WHERE service_id = ANY($1::BIGINT[])
       ORDER BY service_id ASC, display_order ASC, field_id ASC`,
      [serviceIds],
    );

    return result.rows;
  }

  async function findActiveBillerById(billerId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT biller_id, name, category, status, created_at
       FROM biller
       WHERE biller_id = $1 AND status = 'ACTIVE'`,
      [billerId],
    );

    return result.rows[0] || null;
  }

  async function findBillerById(billerId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT biller_id, name, category, status, created_at
       FROM biller
       WHERE biller_id = $1`,
      [billerId],
    );

    return result.rows[0] || null;
  }

  async function findActiveServiceById(serviceId, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT s.*
       FROM biller_service s
       JOIN biller b ON b.biller_id = s.biller_id
       WHERE s.service_id = $1
         AND s.status = 'ACTIVE'
         AND b.status = 'ACTIVE'`,
      [serviceId],
    );

    return result.rows[0] || null;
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

  return {
    listActiveBillers,
    listActiveServices,
    listFields,
    findActiveBillerById,
    findBillerById,
    findActiveServiceById,
    listServiceFields,
  };
}

module.exports = createCatalogRepository;
