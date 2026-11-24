const express = require("express");
const pool = require("./db");

const app = express();

app.use(express.json());

app.get("/health", async (_req, res) => {
    try {
        await pool.query("SELECT 1");

        res.status(200).json({
            status: "OK",
            application: "PayLink",
            database: "Connected"
        });
    } catch {
    res.status(503).json({
        status: "ERROR",
        application: "PayLink",
        database: "Disconnected"
    });
}
});

module.exports = app;