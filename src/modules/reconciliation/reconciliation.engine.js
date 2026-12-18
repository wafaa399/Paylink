const { toCents, formatCents } = require("./amount");

const RECONCILIATION_RESULTS = Object.freeze({
  MATCHED: "MATCHED",
  AMOUNT_MISMATCH: "AMOUNT_MISMATCH",
  MISSING_IN_SETTLEMENT: "MISSING_IN_SETTLEMENT",
  MISSING_IN_SYSTEM: "MISSING_IN_SYSTEM",
  DUPLICATE_IN_SETTLEMENT: "DUPLICATE_IN_SETTLEMENT",
  UNMATCHED: "UNMATCHED"
});

// Report-only comparison between a biller settlement file and PayLink payments.
// System amounts use payment.bill_amount: the biller receives the bill amount
// while total_amount also includes PayLink's fee.
function reconcile({ settlementRecords = [], systemPayments = [] }) {
  const systemByReference = new Map();

  for (const payment of systemPayments) {
    const reference = String(payment.payment_reference || "").trim();

    if (reference) {
      systemByReference.set(reference, payment);
    }
  }

  const seenReferences = new Map();
  const matchedPaymentIds = new Set();
  const items = [];

  let matchedCount = 0;
  let mismatchedCount = 0;
  let missingCount = 0;
  let totalDiscrepancyCents = 0;
  let settlementTotalCents = 0;

  function pushItem(item) {
    items.push({
      paymentId: item.paymentId === undefined ? null : item.paymentId,
      billerTxnRef: item.billerTxnRef || null,
      settlementAmount: item.settlementAmountCents === null
        ? null
        : formatCents(item.settlementAmountCents),
      systemAmount: item.systemAmountCents === null
        ? null
        : formatCents(item.systemAmountCents),
      result: item.result
    });
  }

  for (const record of settlementRecords) {
    const reference = String(record.paymentReference || "").trim();
    const settlementCents = toCents(record.amount);
    const billerTxnRef = String(record.billerTxnRef || "").trim() || null;

    settlementTotalCents += settlementCents;

    if (!reference) {
      pushItem({
        settlementAmountCents: settlementCents,
        systemAmountCents: null,
        billerTxnRef,
        result: RECONCILIATION_RESULTS.UNMATCHED
      });
      mismatchedCount += 1;
      totalDiscrepancyCents += settlementCents;
      continue;
    }

    const occurrence = (seenReferences.get(reference) || 0) + 1;
    seenReferences.set(reference, occurrence);

    const systemPayment = systemByReference.get(reference) || null;
    const systemCents = systemPayment ? toCents(systemPayment.bill_amount) : null;

    if (occurrence > 1) {
      pushItem({
        paymentId: systemPayment ? systemPayment.payment_id : null,
        settlementAmountCents: settlementCents,
        systemAmountCents: systemCents,
        billerTxnRef,
        result: RECONCILIATION_RESULTS.DUPLICATE_IN_SETTLEMENT
      });
      mismatchedCount += 1;
      totalDiscrepancyCents += settlementCents;
      continue;
    }

    if (!systemPayment) {
      pushItem({
        settlementAmountCents: settlementCents,
        systemAmountCents: null,
        billerTxnRef,
        result: RECONCILIATION_RESULTS.MISSING_IN_SYSTEM
      });
      missingCount += 1;
      totalDiscrepancyCents += settlementCents;
      continue;
    }

    matchedPaymentIds.add(systemPayment.payment_id);

    if (systemCents === settlementCents) {
      pushItem({
        paymentId: systemPayment.payment_id,
        settlementAmountCents: settlementCents,
        systemAmountCents: systemCents,
        billerTxnRef,
        result: RECONCILIATION_RESULTS.MATCHED
      });
      matchedCount += 1;
    } else {
      pushItem({
        paymentId: systemPayment.payment_id,
        settlementAmountCents: settlementCents,
        systemAmountCents: systemCents,
        billerTxnRef,
        result: RECONCILIATION_RESULTS.AMOUNT_MISMATCH
      });
      mismatchedCount += 1;
      totalDiscrepancyCents += Math.abs(settlementCents - systemCents);
    }
  }

  for (const payment of systemPayments) {
    if (matchedPaymentIds.has(payment.payment_id)) {
      continue;
    }

    const systemCents = toCents(payment.bill_amount);

    pushItem({
      paymentId: payment.payment_id,
      settlementAmountCents: null,
      systemAmountCents: systemCents,
      billerTxnRef: null,
      result: RECONCILIATION_RESULTS.MISSING_IN_SETTLEMENT
    });
    missingCount += 1;
    totalDiscrepancyCents += systemCents;
  }

  return {
    summary: {
      recordCount: settlementRecords.length,
      totalAmount: formatCents(settlementTotalCents),
      matchedCount,
      mismatchedCount,
      missingCount,
      totalDiscrepancy: formatCents(totalDiscrepancyCents)
    },
    items
  };
}

module.exports = {
  reconcile,
  RECONCILIATION_RESULTS
};
