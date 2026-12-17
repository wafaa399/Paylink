function createLedgerRepository(pool) {
  let savepointCounter = 0;

  async function applyEntry(
    client,
    {
      walletId,
      idempotencyKey,
      entryType,
      availableDelta,
      heldDelta,
      description,
      paymentId,
      refundRequestId,
      topUpId,
    },
  ) {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [idempotencyKey],
    );

    const existingResult = await client.query(
      `SELECT *,
        (
          wallet_id = $2
          AND entry_type = $3
          AND available_delta = $4::NUMERIC
          AND held_delta = $5::NUMERIC
          AND description IS NOT DISTINCT FROM $6
          AND payment_id IS NOT DISTINCT FROM $7::BIGINT
          AND refund_request_id IS NOT DISTINCT FROM $8::BIGINT
          AND top_up_id IS NOT DISTINCT FROM $9::BIGINT
        ) AS same_request
       FROM ledger_entry
       WHERE idempotency_key = $1`,
      [
        idempotencyKey,
        walletId,
        entryType,
        availableDelta,
        heldDelta,
        description ?? null,
        paymentId ?? null,
        refundRequestId ?? null,
        topUpId ?? null,
      ],
    );

    if (existingResult.rows.length > 0) {
      const existingEntry = existingResult.rows[0];

      if (!existingEntry.same_request) {
        throw new Error("Idempotency key already used");
      }

      const entry = { ...existingEntry };
      delete entry.same_request;

      return entry;
    }

    // Concurrent payment inserts already hold foreign-key locks on this wallet.
    const lock = paymentId ? "FOR NO KEY UPDATE" : "FOR UPDATE";
    const walletResult = await client.query(
      `SELECT *
       FROM wallet
       WHERE wallet_id = $1
       ${lock}`,
      [walletId],
    );

    const wallet = walletResult.rows[0];

    if (!wallet) {
      throw new Error("Wallet not found");
    }

    if (wallet.status !== "ACTIVE") {
      throw new Error("Wallet is not active");
    }

    const entryResult = await client.query(
      `INSERT INTO ledger_entry (
        wallet_id,
        idempotency_key,
        entry_type,
        available_delta,
        held_delta,
        description,
        payment_id,
        refund_request_id,
        top_up_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *`,
      [
        walletId,
        idempotencyKey,
        entryType,
        availableDelta,
        heldDelta,
        description ?? null,
        paymentId ?? null,
        refundRequestId ?? null,
        topUpId ?? null,
      ],
    );

    const updateResult = await client.query(
      `UPDATE wallet
       SET
         cached_available_balance =
           cached_available_balance + $1,
         cached_held_balance =
           cached_held_balance + $2
       WHERE wallet_id = $3
         AND cached_available_balance + $1 >= 0
         AND cached_held_balance + $2 >= 0
       RETURNING *`,
      [availableDelta, heldDelta, walletId],
    );

    if (updateResult.rows.length === 0) {
      throw new Error("Insufficient wallet balance");
    }

    const entry = entryResult.rows[0];
    await client.query(
      `INSERT INTO audit_log (
         actor_type, customer_id, admin_id, system_process, action,
         reason, entity_type, entity_id
       )
       SELECT CASE
                WHEN r.reviewed_by IS NOT NULL THEN COALESCE(a.role, 'ADMIN')
                WHEN COALESCE(t.agent_id, p.agent_id) IS NOT NULL THEN 'AGENT'
                WHEN COALESCE(t.customer_id, p.customer_id) IS NOT NULL THEN 'CUSTOMER'
                ELSE 'SYSTEM'
              END,
              COALESCE(t.agent_id, p.agent_id, t.customer_id, p.customer_id),
              r.reviewed_by,
              CASE WHEN t.top_up_id IS NULL AND p.payment_id IS NULL
                     AND r.reviewed_by IS NULL THEN 'ledger' END,
              e.entry_type,
              COALESCE(NULLIF(TRIM(e.description), ''), r.reason,
                CASE e.entry_type
                  WHEN 'HOLD' THEN 'Reserve funds for payment'
                  WHEN 'RELEASE' THEN 'Release payment hold'
                  WHEN 'DEBIT' THEN 'Capture payment'
                  WHEN 'FEE_INCOME' THEN 'Collect payment service fee'
                  WHEN 'COMMISSION' THEN 'Credit agent commission'
                  WHEN 'REFUND' THEN 'Refund payment'
                  ELSE 'Credit wallet'
                END),
              'ledger_entry', e.ledger_entry_id
       FROM ledger_entry e
       LEFT JOIN top_up t ON e.entry_type = 'CREDIT' AND t.top_up_id = e.top_up_id
       LEFT JOIN payment p ON e.entry_type = 'HOLD' AND p.payment_id = e.payment_id
       LEFT JOIN refund_request r ON e.entry_type = 'REFUND'
         AND r.refund_request_id = e.refund_request_id
       LEFT JOIN admin_user a ON a.admin_id = r.reviewed_by
       WHERE e.ledger_entry_id = $1`,
      [entry.ledger_entry_id],
    );

    return entry;
  }

  async function createEntry(data, options = {}) {
    const callerClient = options.client;

    const client = callerClient || (await pool.connect());
    const ownsTransaction = !callerClient;

    const savepoint = ownsTransaction
      ? null
      : `ledger_entry_sp_${(savepointCounter += 1)}`;

    try {
      if (ownsTransaction) {
        await client.query("BEGIN");
      } else {
        await client.query(`SAVEPOINT ${savepoint}`);
      }

      const entry = await applyEntry(client, data);

      if (ownsTransaction) {
        await client.query("COMMIT");
      } else {
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      }

      return entry;
    } catch (error) {
      if (ownsTransaction) {
        try {
          await client.query("ROLLBACK");
        } catch {
          void 0;
        }
      } else if (savepoint) {
        try {
          await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
          void 0;
        }
      }

      throw error;
    } finally {
      if (ownsTransaction) {
        client.release();
      }
    }
  }

  async function getBalances(walletId, options = {}) {
    const queryable = options.client || pool;
    const result = await queryable.query(
      `SELECT
         COALESCE(SUM(available_delta), 0)::NUMERIC(14, 2) AS available_balance,
         COALESCE(SUM(held_delta), 0)::NUMERIC(14, 2) AS held_balance
       FROM ledger_entry
       WHERE wallet_id = $1`,
      [walletId],
    );

    return (
      result.rows[0] || {
        available_balance: "0.00",
        held_balance: "0.00",
      }
    );
  }

  async function listEntries(walletId, { limit = 50, offset = 0, client } = {}) {
    const queryable = client || pool;
    const result = await queryable.query(
      `SELECT l.*,
              CASE
                WHEN l.refund_request_id IS NOT NULL THEN r.status
                WHEN l.top_up_id IS NOT NULL THEN t.status
                WHEN l.payment_id IS NOT NULL AND l.entry_type <> 'COMMISSION' THEN p.status
                ELSE 'COMPLETED'
              END AS status
       FROM ledger_entry l
       JOIN wallet w ON w.wallet_id = l.wallet_id
       LEFT JOIN payment p ON p.payment_id = l.payment_id AND p.wallet_id = l.wallet_id
       LEFT JOIN top_up t ON t.top_up_id = l.top_up_id AND t.wallet_id = l.wallet_id
       LEFT JOIN refund_request r ON r.refund_request_id = l.refund_request_id
         AND r.customer_id = w.customer_id
       WHERE l.wallet_id = $1
       ORDER BY l.created_at DESC, l.ledger_entry_id DESC
       LIMIT $2 OFFSET $3`,
      [walletId, limit, offset],
    );

    return result.rows;
  }

  return {
    createEntry,
    getBalances,
    listEntries,
  };
}

module.exports = createLedgerRepository;
