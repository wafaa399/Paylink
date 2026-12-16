const { Pool } = require("pg");
require("dotenv").config();

if (process.env.DB_TEST_NAME !== "paylink_test") {
  throw new Error(
    "Integration tests can only run against paylink_test database",
  );
}

const testPool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_TEST_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

module.exports = testPool;