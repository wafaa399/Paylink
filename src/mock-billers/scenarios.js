// Deterministic scenarios selected by a prefix on the biller account reference.
// Example: "TIMEOUT-E-1001" -> timeout scenario for account "E-1001".
const SCENARIO_PREFIXES = [
  ["CALLBACKFAIL-", "CALLBACK_FAILED"],
  ["CBFAIL-", "CALLBACK_FAILED"],
  ["CALLBACK-", "CALLBACK"],
  ["PENDING-", "PENDING"],
  ["TIMEOUT-", "TIMEOUT"],
  ["NORESP-", "NORESP"],
  ["NOTFOUND-", "NOTFOUND"],
  ["FAIL-", "FAIL"],
  ["SUCCESS-", "SUCCESS"]
];

function parseScenario(reference) {
  const value = String(reference || "");
  const upper = value.toUpperCase();

  for (const [prefix, scenario] of SCENARIO_PREFIXES) {
    if (upper.startsWith(prefix)) {
      return {
        scenario,
        accountReference: value.slice(prefix.length)
      };
    }
  }

  return {
    scenario: "SUCCESS",
    accountReference: value
  };
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

module.exports = {
  parseScenario,
  sleep
};
