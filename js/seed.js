// seed.js - Deterministic puzzle seeds (Terraria-style).
// Same seed => same secret code. Canonical PRNG is mulberry32.

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Derive the 4-peg secret code for a seed.
 * Colors are integers 0..5 (repeats allowed).
 * @param {number} seed
 * @returns {number[]} four colors in 0..5
 */
export function codeForSeed(seed) {
  const rand = mulberry32(seed >>> 0);
  return [0, 1, 2, 3].map(() => Math.floor(rand() * 6));
}

/**
 * Daily seed from an ISO date string (UTC day number).
 * @param {string} dateStr e.g. "2026-06-12"
 * @returns {number}
 */
export function dailySeed(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * Today's date as YYYY-MM-DD in UTC.
 * @returns {string}
 */
export function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Cryptographically random seed in [0, 2^32).
 * @returns {number}
 */
export function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

/**
 * Parse a user-entered seed ("12", "#12", " 20616 ").
 * Accepts 1..10 digits, optional leading #. Returns null if invalid.
 * @param {string|number} input
 * @returns {number|null}
 */
export function parseSeed(input) {
  const s = String(input).trim().replace(/^#/, '');
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 0 && n <= 0xFFFFFFFF ? n : null;
}
