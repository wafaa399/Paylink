/**
 * Money core: reference columns on ledger_entry (US-5) + history index.
 *
 * payment_id / refund_request_id are plain BIGINT columns on purpose:
 * a RESTRICT foreign key would block payment cleanup in Person B's tests,
 * and ON DELETE SET NULL would fire an UPDATE on ledger_entry, which the
 * immutability trigger rejects. The link is enforced by the money-core code
 * and documented in the ADR on data ownership.
 */
export const up = (pgm) => {
  pgm.addColumns("ledger_entry", {
    payment_id: {
      type: "BIGINT",
    },
    refund_request_id: {
      type: "BIGINT",
    },
  });

  pgm.createIndex(
    "ledger_entry",
    ["wallet_id", { name: "created_at", sort: "DESC" }],
    { name: "idx_ledger_entry_wallet_created" },
  );
};

export const down = (pgm) => {
  pgm.dropIndex(
    "ledger_entry",
    ["wallet_id", { name: "created_at", sort: "DESC" }],
    { name: "idx_ledger_entry_wallet_created" },
  );

  pgm.dropColumns("ledger_entry", ["payment_id", "refund_request_id"]);
};
