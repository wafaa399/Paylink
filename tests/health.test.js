const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");
const createApp = require("../src/app");

test("GET /health returns 200 when database is connected", async () => {
    const mockPool = {
        query: async () => ({ rows: [{ "?column?": 1 }] })
    };

    const app = createApp(mockPool);
    const response = await request(app).get("/health");

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
        status: "OK",
        application: "PayLink",
        database: "Connected"
    });
});

test("GET /health returns 503 when database is disconnected", async () => {
    const mockPool = {
        query: async () => {
            throw new Error("Database connection failed");
        }
    };

    const app = createApp(mockPool);
    const response = await request(app).get("/health");

    assert.equal(response.status, 503);
    assert.deepEqual(response.body, {
        status: "ERROR",
        application: "PayLink",
        database: "Disconnected"
    });
});