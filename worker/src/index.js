// mastermind-api worker (also used by masterminddev-api via wrangler.dev.toml).
// Path prefix is read from env.PATH_PREFIX (defaults to "/mastermind") so the
// same code can serve mccarrison.me/mastermind (prod) and
// mccarrison.me/masterminddev (dev).
//
// The worker publishes the daily puzzle seed and stores score times.
// It does NOT generate the secret code; that is client-side from the seed.

import { dailySeedFromDate, isValidSeed, validateScoreBody } from './validate.js';

/** Max score rows returned for a single seed. */
const SCORE_LIMIT = 50;

/** Max score rows on the all-time board. */
const ALLTIME_LIMIT = 10;

/** Rate limit: max score posts per IP per window. */
const RATE_LIMIT_MAX = 6;

/** Rate limit window length in milliseconds. */
const RATE_LIMIT_WINDOW_MS = 60_000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const prefix = env.PATH_PREFIX || '/mastermind';

    if (url.pathname === prefix) {
      // Preserve query string on the bounce to /mastermind/.
      return Response.redirect(url.origin + prefix + '/' + url.search, 301);
    }

    let path = url.pathname;
    if (path.startsWith(prefix + '/')) path = path.slice(prefix.length) || '/';

    // --- Daily puzzle seed ---
    if (path === '/api/puzzle' && request.method === 'GET') {
      return getPuzzle();
    }

    // --- Leaderboard v2: per-seed + alltime + top ever ---
    if (path === '/api/leaderboard/v2' && request.method === 'GET') {
      return getLeaderboardV2(url, env);
    }

    // --- Submit score (returns leaderboard v2 for that seed) ---
    if (path === '/api/score' && request.method === 'POST') {
      return postScore(request, env);
    }

    // --- Static assets (SPA fallback via ASSETS not_found_handling) ---
    const assetUrl = new URL(request.url);
    assetUrl.pathname = path;
    return env.ASSETS.fetch(new Request(assetUrl.toString(), request));
  },
};

// ---------------------------------------------------------------------------
// Puzzle
// ---------------------------------------------------------------------------

/**
 * Today's UTC puzzle date and daily seed.
 * Seed formula matches the client: floor(UTC midnight / 86400000).
 */
function getPuzzle() {
  const now = new Date();
  return json({
    date: formatDateUtc(now),
    seed: dailySeedFromDate(now),
  });
}

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

/**
 * GET /api/leaderboard/v2?seed=N
 * seed is optional and defaults to today's daily seed.
 */
async function getLeaderboardV2(url, env) {
  const seedParam = url.searchParams.get('seed');
  let seed;
  // Empty string means "no seed" (L2): `?seed=` must not become seed 0.
  if (seedParam === null || seedParam === '') {
    seed = dailySeedFromDate(new Date());
  } else {
    seed = Number(seedParam);
    if (!isValidSeed(seed)) {
      return json({ error: 'invalid seed' }, 400);
    }
  }
  return buildLeaderboardResponse(env, seed);
}

/**
 * Build the v2 leaderboard payload for a seed.
 *
 * scores: rows for that seed, fastest first (time_ms, then guesses), limit 50
 * alltime: all rows, same order, limit 10
 * topEver: single fastest row overall
 * resetsAt: next UTC midnight iff seed is today's daily seed, else null
 */
async function buildLeaderboardResponse(env, seed) {
  const now = new Date();
  const dailySeed = dailySeedFromDate(now);
  const isDaily = seed === dailySeed;
  const utcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const resetsAt = isDaily ? utcMidnight + 24 * 60 * 60 * 1000 : null;

  const cols = 'name, time_ms AS timeMs, guesses, seed, created_at AS createdAt';

  const [scoresRes, allRes, topRes] = await Promise.all([
    env.DB.prepare(
      `SELECT ${cols} FROM scores
       WHERE seed = ?
       ORDER BY time_ms ASC, guesses ASC
       LIMIT ${SCORE_LIMIT}`
    )
      .bind(seed)
      .all(),
    env.DB.prepare(
      `SELECT ${cols} FROM scores
       ORDER BY time_ms ASC, guesses ASC
       LIMIT ${ALLTIME_LIMIT}`
    ).all(),
    env.DB.prepare(
      `SELECT ${cols} FROM scores
       ORDER BY time_ms ASC, guesses ASC
       LIMIT 1`
    ).all(),
  ]);

  return json({
    seed,
    isDaily,
    date: formatDateUtc(now),
    scores: scoresRes.results || [],
    alltime: allRes.results || [],
    topEver: (topRes.results && topRes.results[0]) || null,
    resetsAt,
    serverNow: Date.now(),
  });
}

// ---------------------------------------------------------------------------
// Score submission
// ---------------------------------------------------------------------------

/**
 * POST /api/score
 * Body: { name, timeMs, guesses, seed }
 * Rate limited: 6 posts / 60s / IP. Returns leaderboard v2 for the submitted seed.
 */
async function postScore(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }

  const validated = validateScoreBody(body);
  if (!validated.ok) {
    return json({ error: validated.error }, 400);
  }
  const { name, timeMs, guesses, seed } = validated.value;

  // Rate limit: insert first, then count (avoids check-then-insert races).
  // 7th post in the window lands here and gets 429; the score is not stored.
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  await env.DB.prepare(
    `INSERT INTO rate_limits (key, ts) VALUES (?, ?)`
  )
    .bind(ip, now)
    .run();

  const countRes = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM rate_limits WHERE key = ? AND ts >= ?`
  )
    .bind(ip, windowStart)
    .all();
  const count = countRes.results?.[0]?.n ?? 0;

  // M2: opportunistic cleanup so rate_limits cannot grow without bound.
  // Drop rows older than 24h (far beyond the 60s window).
  const DAY_MS = 24 * 60 * 60 * 1000;
  await env.DB.prepare(
    `DELETE FROM rate_limits WHERE ts < ?`
  )
    .bind(now - DAY_MS)
    .run();

  if (count > RATE_LIMIT_MAX) {
    return json({ error: 'rate limited' }, 429);
  }

  await env.DB.prepare(
    `INSERT INTO scores (name, time_ms, guesses, seed, created_at) VALUES (?, ?, ?, ?, ?)`
  )
    .bind(name, timeMs, guesses, seed, now)
    .run();

  return buildLeaderboardResponse(env, seed);
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/** YYYY-MM-DD for the UTC calendar day of `date`. */
function formatDateUtc(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** JSON response helper with no-store cache headers. */
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  });
}
