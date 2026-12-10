export const up = (pgm) => {
  pgm.addColumn("limit_config", {
    biller_id: {
      type: "BIGINT",
      references: "biller(biller_id)",
      onDelete: "RESTRICT",
    },
  });

  pgm.createIndex("limit_config", "biller_id");
};

export const down = (pgm) => {
  pgm.dropIndex("limit_config", "biller_id");
  pgm.dropColumn("limit_config", "biller_id");
};
