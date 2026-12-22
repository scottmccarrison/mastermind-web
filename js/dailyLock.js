// dailyLock.js - One-attempt-per-day lock for the daily puzzle seed.
// Pure helpers + thin localStorage adapters. Storage is injectable so tests
// can pass a fake; when storage is missing or throws, callers fail open
// (allow play) rather than break the menu.

import { formatCountdownMs } from './leaderboard.js';

/** localStorage key for the one-shot daily lock. */
export const DAILY_LOCK_KEY = 'mm-daily-lock';

/** localStorage key for per-seed practice cooldowns (non-daily). */
export const SEED_COOLDOWN_KEY = 'mm-seed-cooldowns';

/** Practice-seed cooldown after a completed (won/lost) run. */
export const SEED_COOLDOWN_MS = 15 * 60 * 1000;

/** Drop cooldown entries older than this when writing. */
export const SEED_COOLDOWN_TTL_MS = 24 * 60 * 60 * 1000;

const DAY_MS = 86_400_000;

/**
 * @typedef {{ seed: number, startedAt: number }} DailyLock
 */

/**
 * Parse stored lock JSON. Returns null for missing or malformed payloads so
 * a corrupt entry never blocks play (fail open).
 * @param {string|null|undefined} raw
 * @returns {DailyLock|null}
 */
export function parseLock(raw) {
  if (raw == null || raw === '') return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const seed = Number(data.seed);
  const startedAt = Number(data.startedAt);
  if (!Number.isFinite(seed) || !Number.isFinite(startedAt)) return null;
  if (seed < 0 || startedAt <= 0) return null;
  return { seed, startedAt };
}

/**
 * Serialize a lock for storage.
 * @param {DailyLock} lock
 * @returns {string}
 */
export function serializeLock(lock) {
  return JSON.stringify({ seed: lock.seed, startedAt: lock.startedAt });
}

/**
 * True when starting `seed` should arm the one-shot daily lock.
 * Only the day's daily seed locks PLAY DAILY; random and other seeds do not.
 * @param {number} seed
 * @param {number} dailySeed
 * @returns {boolean}
 */
export function shouldLockSeed(seed, dailySeed) {
  return Number.isFinite(seed) && Number.isFinite(dailySeed) && seed === dailySeed;
}

/**
 * UTC day index (days since epoch) for an epoch-ms timestamp.
 * @param {number} ms
 * @returns {number}
 */
function utcDayIndex(ms) {
  return Math.floor(ms / DAY_MS);
}

/**
 * Whether PLAY DAILY is locked for the given daily seed.
 *
 * Primary check is seed identity: when the UTC day rolls, `dailySeed` changes
 * and an old lock no longer matches. `nowMs` adds a belt-and-suspenders check
 * that no UTC midnight has crossed since the lock was written (rule: lock is
 * per seed and expires at UTC midnight).
 *
 * @param {DailyLock|null|undefined} lock
 * @param {number} dailySeed today's daily seed
 * @param {number} nowMs current epoch ms
 * @returns {boolean}
 */
export function isDailyLocked(lock, dailySeed, nowMs) {
  if (!lock || !Number.isFinite(lock.seed) || !Number.isFinite(lock.startedAt)) {
    return false;
  }
  if (!Number.isFinite(dailySeed) || lock.seed !== dailySeed) return false;
  if (!Number.isFinite(nowMs)) return true;
  // Same UTC calendar day as the start: no midnight has passed since.
  return utcDayIndex(nowMs) === utcDayIndex(lock.startedAt);
}

/**
 * Button label while locked, matching the existing countdown format.
 * Non-finite remaining clamps to 0 so the label never prints NaN.
 * @param {number} remainingMs milliseconds until the daily reset
 * @returns {string} e.g. "Retry Daily in 13:42:07"
 */
export function formatRetryLabel(remainingMs) {
  const ms = Number.isFinite(remainingMs) ? remainingMs : 0;
  return `Retry Daily in ${formatCountdownMs(ms)}`;
}

/**
 * Read the lock from storage. Missing storage or thrown access errors yield
 * null (unlocked / fail open).
 * @param {Storage|null|undefined} storage
 * @returns {DailyLock|null}
 */
export function readDailyLock(storage) {
  try {
    if (!storage) return null;
    return parseLock(storage.getItem(DAILY_LOCK_KEY));
  } catch {
    return null;
  }
}

/**
 * Persist a lock. Returns false when storage is unavailable or throws
 * (fail open: the run proceeds even if the lock cannot be written).
 * @param {Storage|null|undefined} storage
 * @param {DailyLock} lock
 * @returns {boolean} true when written
 */
export function writeDailyLock(storage, lock) {
  try {
    if (!storage) return false;
    storage.setItem(DAILY_LOCK_KEY, serializeLock(lock));
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove the lock. Never throws.
 * @param {Storage|null|undefined} storage
 */
export function clearDailyLock(storage) {
  try {
    if (storage) storage.removeItem(DAILY_LOCK_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * localStorage when available; null when the API is missing or access throws.
 * Used so private-mode / disabled storage fails open.
 * @returns {Storage|null}
 */
export function safeLocalStorage() {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return null;
    // Probe: Safari private mode can expose localStorage but throw on write.
    const probe = `${DAILY_LOCK_KEY}-probe`;
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Practice-seed cooldown (non-daily seeds only)
// ---------------------------------------------------------------------------

/**
 * @typedef {{ completedAt: number }} SeedCooldownEntry
 * @typedef {Record<string, SeedCooldownEntry>} SeedCooldownMap
 */

/**
 * Parse the cooldown map. Corrupt payloads become an empty map (fail open).
 * @param {string|null|undefined} raw
 * @returns {SeedCooldownMap}
 */
export function parseCooldownMap(raw) {
  if (raw == null || raw === '') return {};
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  /** @type {SeedCooldownMap} */
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    const completedAt = Number(value && value.completedAt);
    if (/^\d{1,10}$/.test(key) && Number.isFinite(completedAt) && completedAt > 0) {
      out[key] = { completedAt };
    }
  }
  return out;
}

/**
 * Serialize a cooldown map for storage.
 * @param {SeedCooldownMap} map
 * @returns {string}
 */
export function serializeCooldownMap(map) {
  return JSON.stringify(map);
}

/**
 * Drop entries older than SEED_COOLDOWN_TTL_MS (write-time prune).
 * @param {SeedCooldownMap} map
 * @param {number} nowMs
 * @returns {SeedCooldownMap} new map
 */
export function pruneCooldowns(map, nowMs) {
  /** @type {SeedCooldownMap} */
  const out = {};
  if (!map || typeof map !== 'object') return out;
  for (const [key, entry] of Object.entries(map)) {
    const completedAt = Number(entry && entry.completedAt);
    if (Number.isFinite(completedAt) && nowMs - completedAt < SEED_COOLDOWN_TTL_MS) {
      out[key] = { completedAt };
    }
  }
  return out;
}

/**
 * Whether a practice seed is inside its post-completion cooldown.
 * Does not special-case the daily seed — callers apply daily-vs-practice
 * precedence via `shouldRefuseSeedLoad`.
 * @param {SeedCooldownMap|null|undefined} map
 * @param {number} seed
 * @param {number} nowMs
 * @returns {boolean}
 */
export function isSeedOnCooldown(map, seed, nowMs) {
  return cooldownRemainingMs(map, seed, nowMs) > 0;
}

/**
 * Remaining cooldown ms for a seed (0 when not cooling down).
 * @param {SeedCooldownMap|null|undefined} map
 * @param {number} seed
 * @param {number} nowMs
 * @returns {number}
 */
export function cooldownRemainingMs(map, seed, nowMs) {
  if (!map || !Number.isFinite(seed) || !Number.isFinite(nowMs)) return 0;
  const entry = map[String(seed)];
  if (!entry || !Number.isFinite(entry.completedAt)) return 0;
  const done = entry.completedAt + SEED_COOLDOWN_MS;
  return done > nowMs ? done - nowMs : 0;
}

/**
 * Record a completed (won/lost) practice run and prune stale entries.
 * Pure: returns a new map; does not mutate the input.
 * @param {SeedCooldownMap|null|undefined} map
 * @param {number} seed
 * @param {number} nowMs
 * @returns {SeedCooldownMap}
 */
export function recordSeedCompletion(map, seed, nowMs) {
  const base = pruneCooldowns(map || {}, nowMs);
  if (!Number.isFinite(seed) || !Number.isFinite(nowMs)) return base;
  return { ...base, [String(seed)]: { completedAt: nowMs } };
}

/**
 * Daily-vs-practice precedence for starting a run:
 * - Today's daily never uses the 15-minute cooldown (rule: one-shot lock only).
 * - Any other seed inside its cooldown is refused.
 * @param {number} seed
 * @param {number} dailySeed
 * @param {SeedCooldownMap|null|undefined} cooldownMap
 * @param {number} nowMs
 * @returns {boolean} true when loadSeed must refuse
 */
export function shouldRefuseSeedLoad(seed, dailySeed, cooldownMap, nowMs) {
  if (!Number.isFinite(seed)) return false;
  if (Number.isFinite(dailySeed) && seed === dailySeed) return false;
  return isSeedOnCooldown(cooldownMap, seed, nowMs);
}

/**
 * `Retry #20616 in 14:59` (m:ss) for a blocked practice seed.
 * @param {number} seed
 * @param {number} remainingMs
 * @returns {string}
 */
export function formatCooldownLabel(seed, remainingMs) {
  const totalSec = Math.max(0, Math.ceil((Number.isFinite(remainingMs) ? remainingMs : 0) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `Retry #${seed} in ${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Read the cooldown map from storage (fail open to {}).
 * @param {Storage|null|undefined} storage
 * @returns {SeedCooldownMap}
 */
export function readSeedCooldowns(storage) {
  try {
    if (!storage) return {};
    return parseCooldownMap(storage.getItem(SEED_COOLDOWN_KEY));
  } catch {
    return {};
  }
}

/**
 * Write the cooldown map (pruned). Never throws; fail open.
 * @param {Storage|null|undefined} storage
 * @param {SeedCooldownMap} map
 * @param {number} nowMs
 * @returns {boolean} true when written
 */
export function writeSeedCooldowns(storage, map, nowMs) {
  try {
    if (!storage) return false;
    storage.setItem(SEED_COOLDOWN_KEY, serializeCooldownMap(pruneCooldowns(map, nowMs)));
    return true;
  } catch {
    return false;
  }
}
