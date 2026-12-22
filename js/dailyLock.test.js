// dailyLock.test.js - pure lock helpers + injectable storage (node --test).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_LOCK_KEY,
  parseLock,
  serializeLock,
  shouldLockSeed,
  isDailyLocked,
  formatRetryLabel,
  readDailyLock,
  writeDailyLock,
  clearDailyLock,
  safeLocalStorage,
  SEED_COOLDOWN_KEY,
  SEED_COOLDOWN_MS,
  SEED_COOLDOWN_TTL_MS,
  isSeedOnCooldown,
  cooldownRemainingMs,
  recordSeedCompletion,
  pruneCooldowns,
  formatCooldownLabel,
  shouldRefuseSeedLoad,
  parseCooldownMap,
  serializeCooldownMap,
  readSeedCooldowns,
  writeSeedCooldowns,
} from './dailyLock.js';

/** Minimal in-memory Storage stand-in. */
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

const DAY = 86_400_000;
// 2026-06-12 UTC day index is 20616 (same as dailySeed('2026-06-12')).
const DAILY = 20616;
// Mid-day 2026-06-12 UTC.
const NOW = Date.UTC(2026, 5, 12, 12, 0, 0);
const STARTED = Date.UTC(2026, 5, 12, 9, 0, 0);

test('parseLock accepts valid JSON and rejects garbage', () => {
  assert.deepEqual(parseLock(JSON.stringify({ seed: 20616, startedAt: 1 })), {
    seed: 20616,
    startedAt: 1,
  });
  assert.equal(parseLock(null), null);
  assert.equal(parseLock(''), null);
  assert.equal(parseLock('not json'), null);
  assert.equal(parseLock('{}'), null);
  assert.equal(parseLock(JSON.stringify({ seed: 'x', startedAt: 1 })), null);
  assert.equal(parseLock(JSON.stringify({ seed: 1, startedAt: -5 })), null);
});

test('serializeLock round-trips through parseLock', () => {
  const lock = { seed: 20616, startedAt: STARTED };
  assert.deepEqual(parseLock(serializeLock(lock)), lock);
});

test('shouldLockSeed is true only for the daily seed', () => {
  assert.equal(shouldLockSeed(20616, 20616), true);
  assert.equal(shouldLockSeed(1, 20616), false);
  assert.equal(shouldLockSeed(NaN, 20616), false);
  assert.equal(shouldLockSeed(20616, NaN), false);
});

test('isDailyLocked: lock.seed === dailySeed locks mid-day', () => {
  const lock = { seed: DAILY, startedAt: STARTED };
  assert.equal(isDailyLocked(lock, DAILY, NOW), true);
});

test('isDailyLocked: null / wrong seed / missing fields unlock', () => {
  assert.equal(isDailyLocked(null, DAILY, NOW), false);
  assert.equal(isDailyLocked(undefined, DAILY, NOW), false);
  assert.equal(isDailyLocked({ seed: 1, startedAt: STARTED }, DAILY, NOW), false);
  assert.equal(isDailyLocked({ seed: DAILY }, DAILY, NOW), false);
  assert.equal(isDailyLocked({ startedAt: STARTED }, DAILY, NOW), false);
});

test('isDailyLocked: expires when UTC midnight has passed since start', () => {
  const lock = { seed: DAILY, startedAt: STARTED };
  // Still locked just before midnight on the start day.
  const lateSameDay = Date.UTC(2026, 5, 12, 23, 59, 59);
  assert.equal(isDailyLocked(lock, DAILY, lateSameDay), true);
  // Next UTC day: even if seed somehow still matched, midnight check unlocks.
  const nextDay = Date.UTC(2026, 5, 13, 0, 0, 1);
  assert.equal(isDailyLocked(lock, DAILY, nextDay), false);
});

test('isDailyLocked: seed change after midnight unlocks (primary path)', () => {
  const lock = { seed: DAILY, startedAt: STARTED };
  const nextDaySeed = 20617;
  const nextDay = Date.UTC(2026, 5, 13, 8, 0, 0);
  assert.equal(isDailyLocked(lock, nextDaySeed, nextDay), false);
});

test('formatRetryLabel matches countdown format', () => {
  const thirteen = 13 * 3_600_000 + 42 * 60_000 + 7_000;
  assert.equal(formatRetryLabel(thirteen), 'Retry Daily in 13:42:07');
  assert.equal(formatRetryLabel(0), 'Retry Daily in 0:00:00');
  assert.equal(formatRetryLabel(-1), 'Retry Daily in 0:00:00');
  // Non-finite remaining must not print NaN.
  assert.equal(formatRetryLabel(NaN), 'Retry Daily in 0:00:00');
});

test('read/write/clearDailyLock use the injectable storage', () => {
  const store = fakeStorage();
  assert.equal(readDailyLock(store), null);
  const lock = { seed: DAILY, startedAt: STARTED };
  assert.equal(writeDailyLock(store, lock), true);
  assert.deepEqual(readDailyLock(store), lock);
  assert.ok(store.getItem(DAILY_LOCK_KEY));
  clearDailyLock(store);
  assert.equal(readDailyLock(store), null);
});

test('read/write/clear fail open when storage throws or is missing', () => {
  const throwing = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('denied');
    },
    removeItem() {
      throw new Error('denied');
    },
  };
  assert.equal(readDailyLock(throwing), null);
  assert.equal(writeDailyLock(throwing, { seed: 1, startedAt: 1 }), false);
  assert.doesNotThrow(() => clearDailyLock(throwing));
  assert.equal(readDailyLock(null), null);
  assert.equal(writeDailyLock(undefined, { seed: 1, startedAt: 1 }), false);
  assert.doesNotThrow(() => clearDailyLock(null));
});

test('safeLocalStorage returns null when localStorage is unusable', () => {
  // In node there is no window localStorage; must not throw.
  const result = safeLocalStorage();
  assert.ok(result === null || typeof result.getItem === 'function');
});

// ---------------------------------------------------------------------------
// Rule B: practice-seed cooldown + daily-vs-practice precedence
// ---------------------------------------------------------------------------

test('isSeedOnCooldown: true inside the 15-minute window, false after', () => {
  const completedAt = NOW - 60_000; // one minute ago
  const map = { '4242': { completedAt } };
  assert.equal(isSeedOnCooldown(map, 4242, NOW), true);
  assert.equal(cooldownRemainingMs(map, 4242, NOW), SEED_COOLDOWN_MS - 60_000);
  // Just after the cooldown expires.
  const later = completedAt + SEED_COOLDOWN_MS;
  assert.equal(isSeedOnCooldown(map, 4242, later), false);
  assert.equal(cooldownRemainingMs(map, 4242, later), 0);
});

test('isSeedOnCooldown: unknown seed / bad map / non-finite inputs are false', () => {
  assert.equal(isSeedOnCooldown({}, 4242, NOW), false);
  assert.equal(isSeedOnCooldown(null, 4242, NOW), false);
  assert.equal(isSeedOnCooldown(undefined, 4242, NOW), false);
  assert.equal(isSeedOnCooldown({ '4242': { completedAt: NOW } }, 9999, NOW), false);
  assert.equal(isSeedOnCooldown({ '4242': { completedAt: NOW } }, NaN, NOW), false);
  assert.equal(isSeedOnCooldown({ '4242': { completedAt: NOW } }, 4242, NaN), false);
  assert.equal(cooldownRemainingMs(null, 4242, NOW), 0);
});

test('recordSeedCompletion stamps now, is pure, and prunes stale entries', () => {
  const staleCompleted = NOW - SEED_COOLDOWN_TTL_MS - 1;
  const base = {
    '1': { completedAt: staleCompleted },
    '2': { completedAt: NOW - 1000 },
  };
  const out = recordSeedCompletion(base, 3, NOW);
  // Pure: input map unchanged.
  assert.deepEqual(base['1'], { completedAt: staleCompleted });
  assert.equal(base['3'], undefined);
  // Stale entry dropped; fresh entry kept; new seed recorded.
  assert.equal(out['1'], undefined);
  assert.deepEqual(out['2'], { completedAt: NOW - 1000 });
  assert.deepEqual(out['3'], { completedAt: NOW });
});

test('recordSeedCompletion ignores non-finite seed/now', () => {
  const out = recordSeedCompletion({}, NaN, NOW);
  assert.deepEqual(out, {});
  const out2 = recordSeedCompletion({}, 7, NaN);
  assert.deepEqual(out2, {});
});

test('pruneCooldowns drops entries older than the TTL', () => {
  const fresh = NOW - 1000;
  const old = NOW - SEED_COOLDOWN_TTL_MS;
  const map = {
    '10': { completedAt: fresh },
    '11': { completedAt: old },
    '12': { completedAt: old - 1 },
    'bad': { completedAt: NaN },
  };
  const out = pruneCooldowns(map, NOW);
  assert.deepEqual(out, { '10': { completedAt: fresh } });
  assert.deepEqual(pruneCooldowns(null, NOW), {});
  assert.deepEqual(pruneCooldowns(undefined, NOW), {});
});

test('formatCooldownLabel prints Retry #seed in m:ss', () => {
  // 15 minutes minus 1s → 14:59
  assert.equal(formatCooldownLabel(20616, SEED_COOLDOWN_MS - 1000), 'Retry #20616 in 14:59');
  assert.equal(formatCooldownLabel(20616, 0), 'Retry #20616 in 0:00');
  assert.equal(formatCooldownLabel(20616, -5), 'Retry #20616 in 0:00');
  assert.equal(formatCooldownLabel(20616, NaN), 'Retry #20616 in 0:00');
  // 65s → 1:05
  assert.equal(formatCooldownLabel(7, 65_000), 'Retry #7 in 1:05');
});

test('shouldRefuseSeedLoad: daily-vs-practice precedence', () => {
  const practice = 4242;
  const cooling = { [String(practice)]: { completedAt: NOW - 1000 } };
  // Practice seed on cooldown is refused.
  assert.equal(shouldRefuseSeedLoad(practice, DAILY, cooling, NOW), true);
  // Practice seed off cooldown is allowed.
  assert.equal(shouldRefuseSeedLoad(practice, DAILY, {}, NOW), false);
  assert.equal(shouldRefuseSeedLoad(practice, DAILY, cooling, NOW + SEED_COOLDOWN_MS), false);
  // Today's daily never uses the practice cooldown, even if present in the map.
  assert.equal(shouldRefuseSeedLoad(DAILY, DAILY, cooling, NOW), false);
  const dailyCooling = { [String(DAILY)]: { completedAt: NOW - 1000 } };
  assert.equal(shouldRefuseSeedLoad(DAILY, DAILY, dailyCooling, NOW), false);
  // shouldLockSeed arms the daily lock only for the daily seed.
  assert.equal(shouldLockSeed(DAILY, DAILY), true);
  assert.equal(shouldLockSeed(practice, DAILY), false);
  // Non-finite seed is never refused (fail open).
  assert.equal(shouldRefuseSeedLoad(NaN, DAILY, cooling, NOW), false);
});

test('parse/serialize cooldown map round-trip and reject garbage', () => {
  const map = { '20616': { completedAt: NOW }, '1': { completedAt: 1 } };
  assert.deepEqual(parseCooldownMap(serializeCooldownMap(map)), map);
  assert.deepEqual(parseCooldownMap(null), {});
  assert.deepEqual(parseCooldownMap(''), {});
  assert.deepEqual(parseCooldownMap('not json'), {});
  assert.deepEqual(parseCooldownMap('[1,2]'), {});
  assert.deepEqual(parseCooldownMap(JSON.stringify({ 'x': { completedAt: NOW } })), {});
  assert.deepEqual(parseCooldownMap(JSON.stringify({ '1': { completedAt: -1 } })), {});
});

test('read/writeSeedCooldowns use injectable storage and prune on write', () => {
  const store = fakeStorage();
  assert.deepEqual(readSeedCooldowns(store), {});
  const stale = NOW - SEED_COOLDOWN_TTL_MS - 1;
  const map = {
    '1': { completedAt: stale },
    '2': { completedAt: NOW },
  };
  assert.equal(writeSeedCooldowns(store, map, NOW), true);
  const back = readSeedCooldowns(store);
  assert.equal(back['1'], undefined);
  assert.deepEqual(back['2'], { completedAt: NOW });
  assert.ok(store.getItem(SEED_COOLDOWN_KEY));
});

test('read/writeSeedCooldowns fail open when storage throws or is missing', () => {
  const throwing = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('denied');
    },
    removeItem() {
      throw new Error('denied');
    },
  };
  assert.deepEqual(readSeedCooldowns(throwing), {});
  assert.equal(writeSeedCooldowns(throwing, {}, NOW), false);
  assert.deepEqual(readSeedCooldowns(null), {});
  assert.equal(writeSeedCooldowns(undefined, {}, NOW), false);
});
