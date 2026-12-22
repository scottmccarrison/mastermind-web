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
 * @param {AbortSignal} [signal] optional abort (e.g. run abandoned mid-submit)
 * @returns {Promise<{ok: true, status: number, data: object}
 *          | {ok: false, status: number, error: string}>}
 *   On HTTP failure, `status` is the response code and `error` is the server
 *   message when present. On network failure, `status` is 0 and `error` is
 *   'network'. Callers map these to UI copy; do not treat all failures as offline.
 */
export async function submitScore(entry, signal) {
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
      signal,
    });
    if (!r.ok) {
      let error = `http ${r.status}`;
      try {
        const errBody = await r.json();
        if (errBody && typeof errBody.error === 'string') error = errBody.error;
      } catch {
        /* keep generic message when body is not JSON */
      }
      return { ok: false, status: r.status, error };
    }
    const data = await r.json();
    return { ok: true, status: r.status, data: normalizeBoard(data, entry.seed) };
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
}

/**
 * Format milliseconds as m:ss.d (leaderboard rows).
 * @param {number} ms
 * @returns {string}
 */
export function formatTimeMs(ms) {
  const total = Math.max(0, Math.round(ms / 100) / 10); // tenths
  let m = Math.floor(total / 60);
  const s = total - m * 60;
  let sec = Math.floor(s);
  let tenth = Math.round((s - sec) * 10);
  // Float rounding can yield tenth === 10; carry into seconds (and minutes).
  if (tenth === 10) {
    tenth = 0;
    sec += 1;
    if (sec === 60) {
      sec = 0;
      m += 1;
    }
  }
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

/**
 * Format a non-negative duration as H:MM:SS for the daily reset countdown.
 * @param {number} ms remaining milliseconds
 * @returns {string} e.g. "13:42:07"
 */
export function formatCountdownMs(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Remaining milliseconds until the daily board resets, skew-corrected.
 *
 * `clockOffsetMs` is `serverNow - Date.now()` captured when the board was
 * received, so local clock skew does not affect the countdown. Do not use
 * the player's local timezone; `resetsAt` is the server's next UTC midnight.
 *
 * @param {number|null} resetsAtMs absolute epoch ms of the next reset
 * @param {number} clockOffsetMs server-ahead offset in ms
 * @param {number} localNowMs current local `Date.now()`
 * @returns {number} ms remaining; negative when the reset has passed
 */
export function remainingUntilReset(resetsAtMs, clockOffsetMs, localNowMs) {
  if (resetsAtMs == null || !Number.isFinite(resetsAtMs)) return NaN;
  return resetsAtMs - (localNowMs + clockOffsetMs);
}
