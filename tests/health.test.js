const assert = require("node:assert/strict");
const { test, after } = require("node:test");
const request = require("supertest");
const pool = require("../src/db");
const app = require("../src/app");

after(async () => {
    await pool.end();
});

test("GET /health returns 200 when database is connected", async () => {
    const response = await request(app).get("/health");

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
        status: "OK",
        application: "PayLink",
        database: "Connected"
    });
});