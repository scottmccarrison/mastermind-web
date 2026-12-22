// leaderboard.js - Fetch and submit per-seed timed leaderboard scores.
// On any API failure returns empty boards so offline play never crashes.

/** First path segment prefix (mirrors mini-golf). */
function urlPrefix() {
  const m = location.pathname.match(/^\/[^/]+/);
  return m ? m[0] : '';
}

const API = () => urlPrefix();

/** Empty board shape used when the network is down or the API is missing. */
function emptyBoard(seed) {
  return {
    seed: seed ?? null,
    isDaily: false,
    date: null,
    scores: [],
    alltime: [],
    topEver: null,
    resetsAt: null,
    serverNow: Date.now(),
  };
}

/**
 * Normalize leaderboard payload into a stable shape.
 * @param {object} data
 * @param {number|null} seed
 */
function normalizeBoard(data, seed) {
  const scores = Array.isArray(data?.scores) ? data.scores : [];
  const alltime = Array.isArray(data?.alltime) ? data.alltime : scores;
  return {
    seed: data?.seed ?? seed ?? null,
    isDaily: Boolean(data?.isDaily),
    date: data?.date ?? null,
    scores,
    alltime,
    topEver: data?.topEver ?? alltime[0] ?? null,
    resetsAt: data?.resetsAt ?? null,
    serverNow: data?.serverNow ?? Date.now(),
  };
}

/**
 * GET /api/puzzle -> { date, seed } for today's daily puzzle.
 * @returns {Promise<{date: string, seed: number}|null>}
 */
export async function fetchPuzzle() {
  try {
    const r = await fetch(`${API()}/api/puzzle`);
    if (!r.ok) throw new Error('http ' + r.status);
    const data = await r.json();
    if (data && typeof data.seed === 'number') {
      return { date: data.date ?? null, seed: data.seed };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * GET /api/leaderboard/v2?seed=N
 * @param {number} seed
 * @returns {Promise<object>} always a board-shaped object
 */
export async function fetchLeaderboard(seed) {
  try {
    const qs = Number.isFinite(seed) ? `?seed=${encodeURIComponent(seed)}` : '';
    const r = await fetch(`${API()}/api/leaderboard/v2${qs}`);
    if (!r.ok) throw new Error('http ' + r.status);
    const data = await r.json();
    return normalizeBoard(data, seed);
  } catch {
    return emptyBoard(seed);
  }
}

/**
 * POST /api/score
 * @param {{name: string, timeMs: number, guesses: number, seed: number}} entry
 * @returns {Promise<object|null>} updated board or null on failure
 */
export async function submitScore(entry) {
  try {
    const r = await fetch(`${API()}/api/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: String(entry.name || 'Anonymous').slice(0, 16),
        timeMs: Math.max(0, Math.round(entry.timeMs)),
        guesses: Math.max(1, Math.round(entry.guesses)),
        seed: entry.seed >>> 0,
      }),
    });
    if (!r.ok) throw new Error('http ' + r.status);
    const data = await r.json();
    return normalizeBoard(data, entry.seed);
  } catch {
    return null;
  }
}

/**
 * Format milliseconds as m:ss.d (leaderboard rows).
 * @param {number} ms
 * @returns {string}
 */
export function formatTimeMs(ms) {
  const total = Math.max(0, Math.round(ms / 100) / 10); // tenths
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  const sec = Math.floor(s);
  const tenth = Math.round((s - sec) * 10);
  return `${m}:${String(sec).padStart(2, '0')}.${tenth}`;
}

/**
 * Format milliseconds as m:ss for share text.
 * @param {number} ms
 * @returns {string}
 */
export function formatTimeShare(ms) {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
