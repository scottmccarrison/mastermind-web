// seed.test.js - Seed PRNG / parsing tests (node --test).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mulberry32,
  codeForSeed,
  dailySeed,
  todayUTC,
  parseSeed,
} from './seed.js';

test('codeForSeed(20616) is deterministic across calls', () => {
  const a = codeForSeed(20616);
  const b = codeForSeed(20616);
  assert.equal(a.length, 4);
  assert.deepEqual(a, b);
  for (const c of a) {
    assert.ok(Number.isInteger(c) && c >= 0 && c <= 5);
  }
});

test('codeForSeed differs for different seeds', () => {
  // Not strictly required, but guards against a constant generator.
  const a = codeForSeed(1);
  const b = codeForSeed(2);
  // Extremely unlikely to collide; if they do the PRNG is broken.
  assert.notDeepEqual(a, b);
});

test('mulberry32 returns values in [0, 1)', () => {
  const rand = mulberry32(42);
  for (let i = 0; i < 100; i++) {
    const v = rand();
    assert.ok(v >= 0 && v < 1);
  }
});

test("dailySeed('2026-06-12') === 20616", () => {
  assert.equal(dailySeed('2026-06-12'), 20616);
});

test('parseSeed accepts #N and bare digits', () => {
  assert.equal(parseSeed('#12'), 12);
  assert.equal(parseSeed('12'), 12);
  assert.equal(parseSeed(' 20616 '), 20616);
});

test('parseSeed rejects invalid input', () => {
  assert.equal(parseSeed('x'), null);
  assert.equal(parseSeed('-1'), null);
  assert.equal(parseSeed(''), null);
  assert.equal(parseSeed('0x10'), null);
  assert.equal(parseSeed('99999999999'), null); // > 0xFFFFFFFF
});

test('todayUTC returns YYYY-MM-DD', () => {
  assert.match(todayUTC(), /^\d{4}-\d{2}-\d{2}$/);
});
