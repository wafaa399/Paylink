const { reconcile } = require("./reconciliation.engine");
const {
  parseSettlementFile,
  detectFormat,
  SettlementParseError
} = require("./settlement.parser");

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function createReconciliationService({ repository, clock = () => new Date() }) {
  if (!repository) {
    throw new Error("Reconciliation repository is required");
  }

  async function reconcileSettlementFile({
    billerId,
    fileName,
    settlementDate,
    content,
    format
  }) {
    const numericBillerId = Number(billerId);

    if (!Number.isInteger(numericBillerId) || numericBillerId <= 0) {
      throw new Error("Invalid biller ID");
    }

    if (typeof fileName !== "string" || !fileName.trim()) {
      throw new Error("Settlement file name is required");
    }

    if (!isValidDate(settlementDate)) {
      throw new Error("Invalid settlement date");
    }

    const resolvedFormat = detectFormat(fileName, format);

    if (!["csv", "json"].includes(resolvedFormat)) {
      throw new SettlementParseError("Unsupported settlement file format");
    }

    const records = parseSettlementFile(content, resolvedFormat);
    const biller = await repository.findBillerById(numericBillerId);

    if (!biller) {
      throw new Error("Biller not found");
    }

    const systemPayments = await repository.findCompletedPaymentsForSettlement(
      numericBillerId,
      settlementDate
    );
    const { summary, items } = reconcile({
      settlementRecords: records,
      systemPayments
    });

    return repository.withTransaction(async (client) => {
      const settlementFile = await repository.createSettlementFile({
        billerId: numericBillerId,
        settlementDate,
        fileName: fileName.trim(),
        recordCount: summary.recordCount,
        totalAmount: summary.totalAmount,
        receivedAt: clock()
      }, client);

      const report = await repository.createReport({
        settlementFileId: settlementFile.settlement_file_id,
        reportDate: settlementDate,
        matchedCount: summary.matchedCount,
        mismatchedCount: summary.mismatchedCount,
        missingCount: summary.missingCount,
        totalDiscrepancy: summary.totalDiscrepancy,
        generatedAt: clock()
      }, client);

      const createdItems = [];

      for (const item of items) {
        createdItems.push(await repository.createItem({
          reportId: report.report_id,
          paymentId: item.paymentId,
          billerTxnRef: item.billerTxnRef,
          settlementAmount: item.settlementAmount,
          systemAmount: item.systemAmount,
          result: item.result
        }, client));
      }

      return {
        settlementFile,
        report,
        items: createdItems
      };
    });
  }

  async function getReport(reportId) {
    const numericReportId = Number(reportId);

    if (!Number.isInteger(numericReportId) || numericReportId <= 0) {
      throw new Error("Invalid report ID");
    }

    const result = await repository.findReportById(numericReportId);

    if (!result) {
      throw new Error("Reconciliation report not found");
    }

    return result;
  }

  return {
    reconcileSettlementFile,
    getReport
  };
}

module.exports = createReconciliationService;
