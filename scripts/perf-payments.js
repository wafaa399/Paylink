// Load test over HTTP: POST /api/payments against the running app and a mock biller.
//
// Start the stack first (docker compose up --build, or npm start plus
// node src/mock-billers/electroco.js), then run:  node scripts/perf-payments.js
//
// Settings (environment): PERF_BASE_URL, PERF_RATE (payments per second, default 100),
// PERF_SECONDS (default 60), PERF_WALLETS (default 1500), PERF_BILLER (default ElectroCo),
// PERF_ACCOUNT (default E-1001), PERF_AMOUNT (default 10.00).
//
// The velocity rule blocks an account after 5 payments in 60 seconds, so the load is
// spread over many wallets (at least RATE * 60 / 5 = 1200 for the default run).
require("dotenv").config();
const { randomUUID } = require("node:crypto");
const pool = require("../src/db");
const createWalletModule = require("../src/modules/wallet");

const BASE = process.env.PERF_BASE_URL || "http://localhost:3000";
const RATE = Number(process.env.PERF_RATE || 100);
const SECONDS = Number(process.env.PERF_SECONDS || 60);
const WALLETS = Number(process.env.PERF_WALLETS || 1500);
const BILLER = process.env.PERF_BILLER || "ElectroCo";
const ACCOUNT = process.env.PERF_ACCOUNT || "E-1001";
const AMOUNT = process.env.PERF_AMOUNT || "10.00";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

async function createWallets(money) {
  const wallets = [];
  const batch = 25;
  for (let i = 0; i < WALLETS; i += batch) {
    const jobs = [];
    for (let j = i; j < Math.min(i + batch, WALLETS); j += 1) {
      jobs.push((async () => {
        const customer = await pool.query(
          "INSERT INTO customer (full_name, customer_type) VALUES ('Perf Test', 'CUSTOMER') RETURNING customer_id");
        const customerId = customer.rows[0].customer_id;
        const wallet = await pool.query(
          "INSERT INTO wallet (customer_id) VALUES ($1) RETURNING wallet_id", [customerId]);
        const walletId = wallet.rows[0].wallet_id;
        await money.credit({ walletId, amount: "1000.00", idempotencyKey: randomUUID() });
        return { customerId, walletId };
      })());
    }
    wallets.push(...(await Promise.all(jobs)));
  }
  return wallets;
}

async function main() {
  const { rows } = await pool.query("SELECT biller_id FROM biller WHERE name = $1", [BILLER]);
  if (!rows.length) {
    throw new Error(`Biller ${BILLER} is not in the database`);
  }
  const billerId = rows[0].biller_id;

  console.log(`Preparing ${WALLETS} funded wallets...`);
  const wallets = await createWallets(createWalletModule(pool).money);

  const total = RATE * SECONDS;
  const latencies = [];
  const outcomes = {};
  const jobs = [];
  console.log(`Sending ${total} payments (${RATE}/s for ${SECONDS}s) to ${BASE}`);

  const start = performance.now();
  for (let i = 0; i < total; i += 1) {
    const due = start + (i * 1000) / RATE;
    const wait = due - performance.now();
    if (wait > 0) {
      await sleep(wait);
    }
    const wallet = wallets[i % wallets.length];
    const sentAt = performance.now();
    jobs.push(
      fetch(`${BASE}/api/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
        body: JSON.stringify({ ...wallet, billerId, accountRef: ACCOUNT, amount: AMOUNT }),
      })
        .then(async (response) => {
          const body = await response.json().catch(() => ({}));
          const key = `${response.status} ${body?.data?.status || body?.message || ""}`.trim();
          outcomes[key] = (outcomes[key] || 0) + 1;
          latencies.push(performance.now() - sentAt);
        })
        .catch((error) => {
          outcomes[`network error: ${error.code || error.message}`] =
            (outcomes[`network error: ${error.code || error.message}`] || 0) + 1;
        }),
    );
  }
  const sendSeconds = (performance.now() - start) / 1000;
  await Promise.all(jobs);
  const totalSeconds = (performance.now() - start) / 1000;

  const completed = outcomes["201 COMPLETED"] || 0;
  latencies.sort((a, b) => a - b);
  const negative = await pool.query(
    "SELECT count(*)::int AS n FROM wallet WHERE cached_available_balance < 0 OR cached_held_balance < 0");
  const created = await pool.query(
    "SELECT count(*)::int AS n FROM payment WHERE customer_id = ANY($1::bigint[])",
    [wallets.map((w) => w.customerId)]);

  console.log("\nResult");
  console.log(`  Payments sent:        ${total} in ${sendSeconds.toFixed(1)} s`);
  console.log(`  Sending rate:         ${(total / sendSeconds).toFixed(1)} per second (target ${RATE})`);
  console.log(`  Completed (201):      ${completed} (${((completed / total) * 100).toFixed(2)}%)`);
  console.log(`  Throughput:           ${(completed / totalSeconds).toFixed(1)} completed per second over ${totalSeconds.toFixed(1)} s`);
  console.log(`  Latency p50/p95/p99:  ${percentile(latencies, 0.5).toFixed(1)} / ${percentile(latencies, 0.95).toFixed(1)} / ${percentile(latencies, 0.99).toFixed(1)} ms`);
  console.log(`  Outcomes:             ${JSON.stringify(outcomes)}`);
  console.log(`  Payment rows created: ${created.rows[0].n} (should equal sent)`);
  console.log(`  Negative balances:    ${negative.rows[0].n} (should be 0)`);

  await pool.end();
  process.exitCode = completed === total && negative.rows[0].n === 0 ? 0 : 1;
}

main().catch(async (error) => {
  console.error(error);
  await pool.end().catch(() => {});
  process.exit(1);
});
