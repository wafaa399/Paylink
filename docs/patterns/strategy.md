# Strategy — biller fees (FR-16)

## Problem

An electricity bill costs a flat 2.50 EGP in fees. A mobile recharge costs 1.5% with a 1 EGP minimum. Internet pricing changes at 200 EGP. A temporary promotion can override any of these fees. Both inquiry and payment need the same calculation.

The [fee service](../../src/modules/fees/fee.service.js) selects active configuration and loads tiers. The [strategies](../../src/modules/fees/strategies/fixedFee.js) calculate fees in integer cents. A promotion delegates to the selected base strategy before applying a discount. Payment callers do not need to know which algorithm ran.

## Earlier code

Commit `67b6961` already contained Strategy. The following change is inside the tiered strategy. Before `4d9ed23`, it used the first matching row.

```js
const matched = tiers.find((tier) => {
  const minCents = parseCents(tier.min_amount);
  const maxCents =
    tier.max_amount === null || tier.max_amount === undefined
      ? null
      : parseCents(tier.max_amount);

  return (
    amountCents >= minCents && (maxCents === null || amountCents <= maxCents)
  );
});
```

## AI review and critique

The original pattern refactoring exchange is unavailable. The [prompt log](../prompt-log.md) includes a later example asking how to select a strategy, handle a shared boundary and round four-place rates. Its proposed answer used a map, first-match lookup and `parseCents()` for rates.

The map isolates pricing choices. The lookup leaves a financial decision to query order. With the upper tier first, both tiers accept 200 EGP and the customer pays 4 EGP instead of 2. A separate precision problem arises because `parseCents("2.5050")` drops the half cent and returns 250 cents.

## Final code and verification

`calculateFeeCents` dispatches to a common operation.

```js
const strategy = getStrategy(config.fee_type);

if (!strategy) {
  throw new Error("Unsupported fee type");
}

return strategy.calculate(amountCents, config, baseConfig);
```

Inside the loop, a matching upper bound wins immediately (`4d9ed23`).

```js
matched = tier;
if (amountCents === maxCents) break;
```

This resolves shared endpoints. Arbitrary overlapping ranges would still need configuration validation. Commit `a98a5d3` also rounds flat values from four decimal places before applying fee limits.

```js
function roundToCents(value) {
  return roundDivide(toScaled(value, 4), 100n);
}
```

[Fee tests](../../tests/fees.test.js) check both tier orders at 199.99, 200.00 and 200.01 EGP and distinguish 2.5049 from 2.5050. Run `node --test tests/fees.test.js` from the project root.
