import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailySeedFromDate, isValidSeed, validateScoreBody } from './validate.js';

test('isValidSeed accepts unsigned 32-bit safe integers', () => {
  assert.equal(isValidSeed(0), true);
  assert.equal(isValidSeed(20616), true);
  assert.equal(isValidSeed(0xffffffff), true);
});

test('isValidSeed rejects out-of-range and non-integers', () => {
  assert.equal(isValidSeed(-1), false);
  assert.equal(isValidSeed(0x100000000), false);
  assert.equal(isValidSeed(1.5), false);
  assert.equal(isValidSeed(NaN), false);
  assert.equal(isValidSeed(Infinity), false);
  assert.equal(isValidSeed('20616'), false);
  assert.equal(isValidSeed(null), false);
  assert.equal(isValidSeed(undefined), false);
});

test('validateScoreBody accepts a valid body and defaults empty name to anon', () => {
  const ok = validateScoreBody({
    name: 'SRM',
    timeMs: 42300,
    guesses: 6,
    seed: 20616,
  });
  assert.deepEqual(ok, {
    ok: true,
    value: { name: 'SRM', timeMs: 42300, guesses: 6, seed: 20616 },
  });

  const anon = validateScoreBody({
    name: '   ',
    timeMs: 10000,
    guesses: 1,
    seed: 0,
  });
  assert.equal(anon.ok, true);
  assert.equal(anon.value.name, 'anon');
});

test('validateScoreBody trims and slices name to 16 chars', () => {
  const res = validateScoreBody({
    name: `  ${'x'.repeat(40)}  `,
    timeMs: 15000,
    guesses: 3,
    seed: 1,
  });
  assert.equal(res.ok, true);
  assert.equal(res.value.name, 'x'.repeat(16));
});

test('validateScoreBody rejects non-object bodies', () => {
  assert.equal(validateScoreBody(null).ok, false);
  assert.equal(validateScoreBody(undefined).ok, false);
  assert.equal(validateScoreBody('nope').ok, false);
  assert.equal(validateScoreBody([1, 2]).ok, false);
});

test('validateScoreBody rejects timeMs outside 3000..600000 or non-integer', () => {
  const base = { name: 'A', timeMs: 20000, guesses: 5, seed: 20616 };
  assert.equal(validateScoreBody({ ...base, timeMs: 2999 }).ok, false);
  assert.equal(validateScoreBody({ ...base, timeMs: 600001 }).ok, false);
  assert.equal(validateScoreBody({ ...base, timeMs: 20000.5 }).ok, false);
  assert.equal(validateScoreBody({ ...base, timeMs: '20000' }).ok, false);
  assert.equal(validateScoreBody({ ...base, timeMs: null }).ok, false);
  assert.equal(validateScoreBody({ ...base }).ok, true);
  // Sub-10s legit solves (timer starts at puzzle load) must be accepted.
  assert.equal(validateScoreBody({ ...base, timeMs: 3000 }).ok, true);
  assert.equal(validateScoreBody({ ...base, timeMs: 4200 }).ok, true);
});

test('validateScoreBody rejects guesses outside 1..10 or non-integer', () => {
  const base = { name: 'A', timeMs: 20000, guesses: 5, seed: 20616 };
  assert.equal(validateScoreBody({ ...base, guesses: 0 }).ok, false);
  assert.equal(validateScoreBody({ ...base, guesses: 11 }).ok, false);
  assert.equal(validateScoreBody({ ...base, guesses: 2.5 }).ok, false);
  assert.equal(validateScoreBody({ ...base, guesses: '6' }).ok, false);
  assert.equal(validateScoreBody({ ...base, guesses: 1 }).ok, true);
  assert.equal(validateScoreBody({ ...base, guesses: 10 }).ok, true);
});

test('validateScoreBody rejects invalid seeds', () => {
  const base = { name: 'A', timeMs: 20000, guesses: 5, seed: 20616 };
  assert.equal(validateScoreBody({ ...base, seed: -1 }).ok, false);
  assert.equal(validateScoreBody({ ...base, seed: 0x100000000 }).ok, false);
  assert.equal(validateScoreBody({ ...base, seed: 1.5 }).ok, false);
  assert.equal(validateScoreBody({ ...base, seed: '20616' }).ok, false);
  assert.equal(validateScoreBody({ name: 'A', timeMs: 20000, guesses: 5 }).ok, false);
});

test('dailySeedFromDate(2026-06-12 UTC) === 20616', () => {
  assert.equal(dailySeedFromDate(new Date(Date.UTC(2026, 5, 12))), 20616);
});

test('dailySeedFromDate uses UTC calendar day, not local', () => {
  // 2026-06-12T23:30Z is still 2026-06-12 UTC even if local TZ differs.
  const lateUtc = new Date(Date.UTC(2026, 5, 12, 23, 30, 0));
  assert.equal(dailySeedFromDate(lateUtc), 20616);
  const earlyNext = new Date(Date.UTC(2026, 5, 13, 0, 0, 0));
  assert.equal(dailySeedFromDate(earlyNext), 20617);
});
