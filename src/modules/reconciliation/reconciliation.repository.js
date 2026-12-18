function createReconciliationRepository(pool) {
  async function findBillerById(billerId) {
    const result = await pool.query(
      `SELECT biller_id, name, status
         FROM biller
        WHERE biller_id = $1`,
      [billerId]
    );

    return result.rows[0] || null;
  }

  async function findCompletedPaymentsForSettlement(billerId, settlementDate) {
    const result = await pool.query(
      `SELECT payment_id, payment_reference, bill_amount, total_amount, status, created_at
         FROM payment
        WHERE biller_id = $1
          AND status = 'COMPLETED'
          AND created_at >= $2::date
          AND created_at < ($2::date + INTERVAL '1 day')
        ORDER BY payment_id`,
      [billerId, settlementDate]
    );

    return result.rows;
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
        // Preserve the original error when rollback itself fails.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function createSettlementFile(data, db = pool) {
    const result = await db.query(
      `INSERT INTO settlement_file
         (biller_id, settlement_date, file_name, record_count, total_amount, received_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        data.billerId,
        data.settlementDate,
        data.fileName,
        data.recordCount,
        data.totalAmount,
        data.receivedAt
      ]
    );

    return result.rows[0];
  }

  async function createReport(data, db = pool) {
    const result = await db.query(
      `INSERT INTO reconciliation_report
         (settlement_file_id, report_date, matched_count, mismatched_count,
          missing_count, total_discrepancy, generated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        data.settlementFileId,
        data.reportDate,
        data.matchedCount,
        data.mismatchedCount,
        data.missingCount,
        data.totalDiscrepancy,
        data.generatedAt
      ]
    );

    return result.rows[0];
  }

  async function createItem(data, db = pool) {
    const result = await db.query(
      `INSERT INTO reconciliation_item
         (report_id, payment_id, biller_txn_ref, settlement_amount, system_amount, result)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        data.reportId,
        data.paymentId,
        data.billerTxnRef,
        data.settlementAmount,
        data.systemAmount,
        data.result
      ]
    );

    return result.rows[0];
  }

  async function findReportById(reportId) {
    const reportResult = await pool.query(
      "SELECT * FROM reconciliation_report WHERE report_id = $1",
      [reportId]
    );

    if (reportResult.rows.length === 0) {
      return null;
    }

    const itemsResult = await pool.query(
      `SELECT *
         FROM reconciliation_item
        WHERE report_id = $1
        ORDER BY item_id`,
      [reportId]
    );

    return {
      report: reportResult.rows[0],
      items: itemsResult.rows
    };
  }

  return {
    findBillerById,
    findCompletedPaymentsForSettlement,
    withTransaction,
    createSettlementFile,
    createReport,
    createItem,
    findReportById
  };
}

module.exports = createReconciliationRepository;
