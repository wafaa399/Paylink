export const up = (pgm) => {
  pgm.addColumn("customer", {
    password_hash: {
      type: "TEXT",
    },
  });
};

export const down = (pgm) => {
  pgm.dropColumn("customer", "password_hash");
};
