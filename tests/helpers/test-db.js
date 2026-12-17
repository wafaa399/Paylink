const { Pool } = require("pg");
require("dotenv").config();

const REQUIRED_ENV = ["DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD"];

function dbConfigured() {
  return (
    process.env.DB_TEST_NAME === "paylink_test" &&
    REQUIRED_ENV.every((key) => Boolean(process.env[key]))
  );
}

let testPool = null;

function getPool() {
  if (!dbConfigured()) {
    throw new Error(
      "Integration tests can only run against the paylink_test database. " +
        "Set DB_TEST_NAME=paylink_test plus DB_HOST, DB_PORT, DB_USER and DB_PASSWORD.",
    );
  }

  if (!testPool) {
    testPool = new Pool({
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      database: process.env.DB_TEST_NAME,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    });
  }

  return testPool;
}

module.exports = {
  dbConfigured,
  getPool,
  query: (...args) => getPool().query(...args),
  connect: (...args) => getPool().connect(...args),
  end: () => (testPool ? testPool.end() : Promise.resolve()),
};
