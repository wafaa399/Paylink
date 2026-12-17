function createAdminRepository(pool) {
  async function findAdminByEmail(email) {
    const result = await pool.query(
      "SELECT * FROM admin_user WHERE email = $1",
      [email],
    );

    return result.rows[0] || null;
  }

  async function insertAuditLog(entry, client) {
    const queryable = client || pool;
    const result = await queryable.query(
      `INSERT INTO audit_log (
         actor_type,
         customer_id,
         admin_id,
         system_process,
         action,
         reason,
         entity_type,
         entity_id,
         old_value,
         new_value
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        entry.actorType ?? null,
        entry.customerId ?? null,
        entry.adminId ?? null,
        entry.systemProcess ?? null,
        entry.action,
        entry.reason ?? null,
        entry.entityType ?? null,
        entry.entityId ?? null,
        entry.oldValue ?? null,
        entry.newValue ?? null,
      ],
    );

    return result.rows[0];
  }

  return { findAdminByEmail, insertAuditLog };
}

module.exports = createAdminRepository;
