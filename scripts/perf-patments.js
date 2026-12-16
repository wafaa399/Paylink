// Load test: 100 payments per second for 60 s, fake biller, real database.
// Run on a throwaway, migrated database: node scripts/perf-payments.js
require("dotenv").config();
const pool = require("../src/db");
const { createFixture } = require("../tests/helpers/paymentFixtures");

const RATE = Number(process.env.RATE || 100);
const SECONDS = Number(process.env.SECONDS || 60);

async function main() {
  const adapter = { pay: async () => ({ status: "SUCCESS" }) };
  const fixtures = [];
  for (let i = 0; i < 200; i += 1) {
    fixtures.push(await createFixture(pool, { adapter }));
  }

  const latencies = [];
  let failed = 0;
  const jobs = [];
  const start = performance.now();

  for (let i = 0; i < RATE * SECONDS; i += 1) {
    const wait = start + (i * 1000) / RATE - performance.now();
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    const f = fixtures[i % fixtures.length];
    const t = performance.now();
    jobs.push(f.service.pay(f.key(), { ...f.input, amount: "1.00" })
      .then(({ payment }) => {
        if (payment.status !== "COMPLETED") failed += 1;
        latencies.push(performance.now() - t);
      })
      .catch(() => { failed += 1; }));
  }
  await Promise.all(jobs);

  const elapsed = (performance.now() - start) / 1000;
  latencies.sort((a, b) => a - b);
  const pct = (p) => latencies[Math.floor(latencies.length * p)]?.toFixed(1);
  console.log({
    sent: jobs.length, failed, seconds: elapsed.toFixed(1),
    perSecond: (latencies.length / elapsed).toFixed(1), p50ms: pct(0.5), p95ms: pct(0.95),
  });
  await pool.end();
}

main();
