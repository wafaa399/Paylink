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
    },
  ) {
    // Lock the idempotency key to prevent concurrent duplicate requests
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [idempotencyKey],
    );

    // Check if this request was already processed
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

    // Lock wallet to prevent concurrent balance updates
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

    // Insert ledger entry
    const entryResult = await client.query(
      `INSERT INTO ledger_entry (
        wallet_id,
        idempotency_key,
        entry_type,
        available_delta,
        held_delta,
        description,
        payment_id,
        refund_request_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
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
      ],
    );

    // Update cached wallet balances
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

    // When a caller passes an open client, the caller owns the transaction
    // (ADR 0002: payment state change and money entry commit together).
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
          // Preserve the original error
        }
      } else if (savepoint) {
        try {
          // Undo only this ledger entry so the caller transaction stays usable
          await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
          // Preserve the original error
        }
      }

      throw error;
    } finally {
      if (ownsTransaction) {
        client.release();
      }
    }
  }

  return {
    createEntry,
  };
}

module.exports = createLedgerRepository;
