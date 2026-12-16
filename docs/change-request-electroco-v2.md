# Change request: ElectroCo API v2

**Status: draft.** The brief names the changes (field names, piasters, signed requests) but not the
exact fields or signing method. The names used here are assumptions.

## Changed files
| File | Change |
|---|---|
| `src/modules/billers/adapters/electroco-v2.adapter.js` | New: v2 fields, piasters, HMAC-SHA256 signature |
| `src/modules/billers/adapters/electroco.adapter.js` | Body building and amount parsing moved into overridable methods |
| `src/modules/billers/biller.factory.js` | Chooses v1 or v2 from `ELECTROCO_API_VERSION` |
| `.env.example`, `docker-compose.yml` | Version and secret settings |
| `tests/billers.test.js` | v2 test |

## Unchanged
Payment Processing, Wallet, the database schema and the API.

To show this in Git, commit v2 separately and paste the output of `git show --stat <commit>` here.
