function createLedgerRepository(pool) {
  async function createEntry({
    walletId,
    idempotencyKey,
    entryType,
    availableDelta,
    heldDelta,
    description,
  }) {
    const client = await pool.connect();
    let transactionStarted = false;

    try {
      await client.query("BEGIN");
      transactionStarted = true;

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
        ],
      );

      if (existingResult.rows.length > 0) {
        const existingEntry = existingResult.rows[0];

        if (!existingEntry.same_request) {
          throw new Error("Idempotency key already used");
        }

        const entry = { ...existingEntry };
        delete entry.same_request;

        await client.query("COMMIT");
        transactionStarted = false;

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
          description
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *`,
        [
          walletId,
          idempotencyKey,
          entryType,
          availableDelta,
          heldDelta,
          description ?? null,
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

      await client.query("COMMIT");
      transactionStarted = false;

      return entryResult.rows[0];
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve the original error
        }
      }

      throw error;
    } finally {
      client.release();
    }
  }

  return {
    createEntry,
  };
}

module.exports = createLedgerRepository;