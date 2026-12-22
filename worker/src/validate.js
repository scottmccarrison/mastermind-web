// Shared validation for Mastermind score submissions and daily seeds.

/** Max length for a submitted display name. */
const MAX_NAME_LEN = 16;

/**
 * Inclusive bounds for solve time in milliseconds.
 * MIN is 3s (not 10s): the client starts the clock at puzzle load, so a
 * lucky first-guess win under 3s is still rare, but sub-10s legit solves
 * must be accepted.
 */
const MIN_TIME_MS = 3000;
const MAX_TIME_MS = 600000;

/** Inclusive bounds for guess count. */
const MIN_GUESSES = 1;
const MAX_GUESSES = 10;

/**
 * Seeds are unsigned 32-bit values (fits in D1 INTEGER / JS safe integer).
 * @param {unknown} seed
 * @returns {boolean}
 */
export function isValidSeed(seed) {
  return Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff;
}

/**
 * Normalize and validate a POST /api/score body.
 *
 * Name is coerced to a trimmed string sliced to 16 chars; empty becomes 'anon'.
 * timeMs / guesses / seed must already be numeric (JSON numbers) and in range.
 *
 * @param {unknown} body
 * @returns {{ ok: true, value: { name: string, timeMs: number, guesses: number, seed: number } }
 *          | { ok: false, error: string }}
 */
export function validateScoreBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'body must be a JSON object' };
  }

  const name = String(body.name ?? '').trim().slice(0, MAX_NAME_LEN) || 'anon';

  const { timeMs, guesses, seed } = body;

  if (!Number.isInteger(timeMs) || timeMs < MIN_TIME_MS || timeMs > MAX_TIME_MS) {
    return { ok: false, error: `timeMs must be an integer ${MIN_TIME_MS}..${MAX_TIME_MS}` };
  }

  if (!Number.isInteger(guesses) || guesses < MIN_GUESSES || guesses > MAX_GUESSES) {
    return { ok: false, error: `guesses must be an integer ${MIN_GUESSES}..${MAX_GUESSES}` };
  }

  if (!isValidSeed(seed)) {
    return { ok: false, error: 'seed must be a safe integer 0..4294967295' };
  }

  return { ok: true, value: { name, timeMs, guesses, seed } };
}

/**
 * Daily seed for the UTC calendar date of `date`.
 * Same formula as the game client: floor(UTC midnight ms / 86400000).
 * Example: 2026-06-12 UTC -> 20616.
 *
 * @param {Date} date
 * @returns {number}
 */
export function dailySeedFromDate(date) {
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000
  );
}
