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

    const walletResult = await client.query(
      `SELECT *
       FROM wallet
       WHERE wallet_id = $1
       FOR UPDATE`,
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

    return entryResult.rows[0];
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
      `SELECT *
       FROM ledger_entry
       WHERE wallet_id = $1
       ORDER BY created_at DESC, ledger_entry_id DESC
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
