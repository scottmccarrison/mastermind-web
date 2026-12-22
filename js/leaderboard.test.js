// leaderboard.test.js - formatTimeMs / formatTimeShare / countdown (node --test).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimeMs,
  formatTimeShare,
  formatCountdownMs,
  remainingUntilReset,
} from './leaderboard.js';

test('formatTimeMs renders m:ss.d for common times', () => {
  assert.equal(formatTimeMs(0), '0:00.0');
  assert.equal(formatTimeMs(1500), '0:01.5');
  assert.equal(formatTimeMs(42300), '0:42.3');
  assert.equal(formatTimeMs(61200), '1:01.2');
});

test('formatTimeMs never renders a two-digit tenth (L1)', () => {
  // Dense sweep over the allowed submit range plus a bit more.
  for (let ms = 0; ms <= 600000; ms += 7) {
    const s = formatTimeMs(ms);
    assert.match(s, /^\d+:\d{2}\.[0-9]$/, `bad format for ${ms}ms: ${s}`);
    assert.ok(!/\.10$/.test(s), `tenth digit 10 at ${ms}ms: ${s}`);
  }
});

test('formatTimeMs carries tenth===10 into sec (and minutes)', () => {
  // Values whose unrounded second fraction rounds to 10 tenths must carry.
  // 5995ms -> 5.995s would be 0:05.10 without carry; with tenths rounding it
  // is 6.0s -> 0:06.0. Also check minute boundary: 59950ms -> 1:00.0.
  assert.equal(formatTimeMs(5995), '0:06.0');
  assert.equal(formatTimeMs(59950), '1:00.0');
  // Direct float-style totals that force tenth===10 before carry:
  // emulate via ms that yield total in (n.95, n.99...] after /1000 scale.
  // 11999ms is 11.999s -> without carry would print 0:11.10.
  const late = formatTimeMs(11999);
  assert.match(late, /^\d+:\d{2}\.[0-9]$/);
  assert.equal(late, '0:12.0');
});

test('formatTimeShare renders whole m:ss', () => {
  assert.equal(formatTimeShare(0), '0:00');
  assert.equal(formatTimeShare(1500), '0:02');
  assert.equal(formatTimeShare(42300), '0:42');
  assert.equal(formatTimeShare(61200), '1:01');
});

test('formatCountdownMs renders H:MM:SS', () => {
  assert.equal(formatCountdownMs(0), '0:00:00');
  assert.equal(formatCountdownMs(1000), '0:00:01');
  assert.equal(formatCountdownMs(61_000), '0:01:01');
  assert.equal(formatCountdownMs(3_600_000), '1:00:00');
  assert.equal(formatCountdownMs(13 * 3_600_000 + 42 * 60_000 + 7_000), '13:42:07');
  // Floor partial seconds; never negative.
  assert.equal(formatCountdownMs(999), '0:00:00');
  assert.equal(formatCountdownMs(-5), '0:00:00');
});

test('remainingUntilReset applies server clock offset (no local tz)', () => {
  // serverNow was 5000ms ahead of local Date.now() at last sync.
  const clockOffsetMs = 5000;
  const resetsAt = 1_000_000;
  // Local now 90_000 -> server time 95_000 -> 905_000 remaining.
  assert.equal(remainingUntilReset(resetsAt, clockOffsetMs, 90_000), 905_000);
  // At/after reset: remaining <= 0.
  assert.equal(remainingUntilReset(resetsAt, clockOffsetMs, resetsAt - clockOffsetMs), 0);
  assert.ok(remainingUntilReset(resetsAt, clockOffsetMs, resetsAt) < 0);
  // Missing resetsAt is NaN so callers can hide the countdown.
  assert.ok(Number.isNaN(remainingUntilReset(null, 0, 0)));
});
