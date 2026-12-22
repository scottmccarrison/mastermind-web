// game.test.js - Scoring and game-state tests (node --test).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreGuess, createGame, submitGuess, elapsedMs } from './game.js';

test('scoreGuess: all wrong colors', () => {
  assert.deepEqual(scoreGuess([1, 2, 3, 4], [0, 0, 0, 0]), { black: 0, white: 0 });
});

test('scoreGuess: perfect match', () => {
  assert.deepEqual(scoreGuess([0, 1, 2, 3], [0, 1, 2, 3]), { black: 4, white: 0 });
});

test('scoreGuess: all colors right, all positions wrong', () => {
  assert.deepEqual(scoreGuess([1, 0, 3, 2], [0, 1, 2, 3]), { black: 0, white: 4 });
});

test('scoreGuess: two black two white with repeats', () => {
  assert.deepEqual(scoreGuess([0, 1, 0, 1], [0, 0, 1, 1]), { black: 2, white: 2 });
});

// Standard Mastermind on this pair is black=2 (positions 0 and 2), white=2.
// The brief listed black=1, white=3; that does not match the stated rule
// "white = multiset intersection minus black" (total matches 4, blacks 2).
test('scoreGuess: mixed with repeated colors', () => {
  assert.deepEqual(scoreGuess([1, 2, 2, 1], [1, 1, 2, 2]), { black: 2, white: 2 });
});

test('scoreGuess: white never double-counts a code peg', () => {
  // code has a single 3; guess has two 3s in wrong spots -> only one white
  assert.deepEqual(scoreGuess([3, 3, 0, 0], [0, 3, 1, 1]), { black: 1, white: 1 });
});

test('createGame initial state and clock starts at creation', () => {
  const g = createGame([0, 1, 2, 3], 20616);
  assert.equal(g.status, 'playing');
  assert.equal(g.seed, 20616);
  assert.deepEqual(g.guesses, []);
  // H1: timer starts at puzzle load / game creation, not first guess.
  assert.ok(g.startedAt != null);
  assert.ok(g.startPerf != null);
  assert.deepEqual(g.code, [0, 1, 2, 3]);
});

test('submitGuess does not restart the clock', () => {
  let g = createGame([0, 1, 2, 3], 1);
  const started = g.startedAt;
  const perf = g.startPerf;
  assert.ok(started != null);
  assert.ok(perf != null);
  g = submitGuess(g, [5, 5, 5, 5]);
  assert.equal(g.startedAt, started);
  assert.equal(g.startPerf, perf);
  g = submitGuess(g, [5, 5, 5, 4]);
  assert.equal(g.startedAt, started);
  assert.equal(g.startPerf, perf);
  assert.equal(g.guesses.length, 2);
});

test('submitGuess wins on black===4', () => {
  let g = createGame([1, 2, 3, 4], 2);
  g = submitGuess(g, [1, 2, 3, 4]);
  assert.equal(g.status, 'won');
  assert.equal(g.guesses.length, 1);
  assert.equal(g.guesses[0].black, 4);
});

test('submitGuess loses on 10th non-winning guess', () => {
  let g = createGame([0, 0, 0, 0], 3);
  for (let i = 0; i < 9; i++) {
    g = submitGuess(g, [5, 5, 5, 5]);
    assert.equal(g.status, 'playing');
  }
  g = submitGuess(g, [5, 5, 5, 5]);
  assert.equal(g.status, 'lost');
  assert.equal(g.guesses.length, 10);
});

test('submitGuess ignores further guesses after finish', () => {
  let g = createGame([1, 1, 1, 1], 4);
  g = submitGuess(g, [1, 1, 1, 1]);
  const after = submitGuess(g, [0, 0, 0, 0]);
  assert.equal(after, g);
});

test('elapsedMs measures from game creation, not first guess', () => {
  let g = createGame([0, 1, 2, 3], 5);
  // Injectable clock at creation instant -> 0.
  assert.equal(elapsedMs(g, g.startPerf), 0);
  // Time passes before any guess (thinking time counts).
  assert.equal(elapsedMs(g, g.startPerf + 1500), 1500);
  g = submitGuess(g, [0, 0, 0, 0]);
  assert.equal(elapsedMs(g, g.startPerf + 1500), 1500);
});
