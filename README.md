# Mastermind web

Daily Mastermind puzzle with a per-seed solve-time leaderboard. The client
derives the secret code from a published seed; the worker only publishes that
seed and stores score times.

- Prod: https://mccarrison.me/mastermind/
- Dev: https://mccarrison.me/masterminddev/

## Seed rules

Daily seed is the UTC day number:

```js
Math.floor(Date.UTC(y, m - 1, d) / 86400000)
```

Example: 2026-06-12 UTC -> `20616`. The worker does not generate the secret
code; the client does, from the seed. Score rows are ranked per seed.

## API

Paths are relative to `PATH_PREFIX` (`/mastermind` prod, `/masterminddev` dev).

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/puzzle` | `{ "date": "YYYY-MM-DD", "seed": N }` for today UTC |
| GET | `/api/leaderboard/v2?seed=N` | Leaderboard for `seed` (optional; default = today's daily seed) |
| POST | `/api/score` | Submit `{ name, timeMs, guesses, seed }`; returns leaderboard v2 for that seed |

### GET /api/leaderboard/v2

```json
{
  "seed": 20616,
  "isDaily": true,
  "date": "2026-06-12",
  "scores": [ { "name": "SRM", "timeMs": 42300, "guesses": 6, "seed": 20616, "createdAt": 1718151234567 } ],
  "alltime": [ { "name": "JAM", "timeMs": 18000, "guesses": 4, "seed": 20001, "createdAt": 1717200000000 } ],
  "topEver": { "name": "JAM", "timeMs": 18000, "guesses": 4, "seed": 20001, "createdAt": 1717200000000 },
  "resetsAt": 1718236800000,
  "serverNow": 1718151234567
}
```

- `scores`: that seed, `ORDER BY time_ms ASC, guesses ASC`, `LIMIT 50`
- `alltime`: all rows, same order, `LIMIT 10`
- `topEver`: single fastest row (`time_ms ASC, guesses ASC`)
- `resetsAt`: next UTC midnight if `seed` is today's daily seed, else `null`
- `isDaily`: `seed` equals today's daily seed
- `date`: today's `YYYY-MM-DD` (UTC)
- `serverNow`: `Date.now()`

### POST /api/score

Body: `{ "name": "SRM", "timeMs": 42300, "guesses": 6, "seed": 20616 }`

Validation (400 on failure):

- `name`: string, trimmed, sliced to 16 chars; empty becomes `anon`
- `timeMs`: integer `10000..600000`
- `guesses`: integer `1..10`
- `seed`: safe integer `0..4294967295`

Rate limit: 6 posts / 60s / IP (`rate_limits` table). The 7th in the window
returns 429. Response is the same as GET leaderboard v2 for that seed.

No worker secrets in v1.

## Setup

### 1. Create D1 databases

```bash
cd worker
npx wrangler d1 create mastermind
npx wrangler d1 create mastermind-dev
```

Paste each returned `database_id` into `worker/wrangler.toml` and
`worker/wrangler.dev.toml` (replace `REPLACE_AFTER_CREATE`).

### 2. Apply schema

```bash
cd worker
npx wrangler d1 execute mastermind --file=worker/schema.sql --remote
npx wrangler d1 execute mastermind-dev --file=worker/schema.sql --remote
```

If you are already in `worker/`, use `--file=schema.sql`.

Schema source of truth: `worker/schema.sql` (scores + rate_limits).

### 3. Deploy

Prod (only on `main`):

```bash
./deploy.sh
# or: cd worker && npx wrangler deploy
```

Dev (never on `main`):

```bash
./deploy-dev.sh
# or: cd worker && npx wrangler deploy --config wrangler.dev.toml
```

CI: pushing to `main` with changes under `index.html`, `css/`, `js/`, or
`worker/` runs `.github/workflows/deploy.yml` (`npx wrangler@latest deploy`).
Requires repo secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

### 4. Routes

`worker/wrangler.toml` attaches:

- `mccarrison.me/mastermind`
- `mccarrison.me/mastermind/*`

`worker/wrangler.dev.toml` attaches:

- `mccarrison.me/masterminddev`
- `mccarrison.me/masterminddev/*`

Patterns use `/mastermind/*` (not `/mastermind*`) so `/masterminddev` is not
captured by the prod worker.

## Local development

```bash
npm install
npm run preview   # static client on http://127.0.0.1:8765
npm test          # node --test js/*.test.js worker/src/*.test.js
```

Worker unit tests only:

```bash
node --test worker/src/*.test.js
```

`npm test` may fail until client `js/` tests exist; worker tests must pass.

## Layout

```
worker/src/index.js      # API + static asset shell (PATH_PREFIX, SPA fallback)
worker/src/validate.js   # score body + seed helpers
worker/schema.sql        # D1 schema
worker/wrangler.toml     # prod worker
worker/wrangler.dev.toml # dev worker
deploy.sh / deploy-dev.sh
```
