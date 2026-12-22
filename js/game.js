// game.js - Pure Mastermind rules and small immutable game-state helper.

/**
 * Score a guess against the secret code.
 * Black = correct color and position.
 * White = correct color, wrong position (multiset intersection minus black).
 * Repeats are allowed; white never double-counts a code peg.
 *
 * @param {number[]} guess four colors in 0..5
 * @param {number[]} code four colors in 0..5
 * @returns {{ black: number, white: number }}
 */
export function scoreGuess(guess, code) {
  const n = 4;
  const usedGuess = new Array(n).fill(false);
  const usedCode = new Array(n).fill(false);

  let black = 0;
  for (let i = 0; i < n; i++) {
    if (guess[i] === code[i]) {
      black++;
      usedGuess[i] = true;
      usedCode[i] = true;
    }
  }

  let white = 0;
  for (let i = 0; i < n; i++) {
    if (usedGuess[i]) continue;
    for (let j = 0; j < n; j++) {
      if (usedCode[j]) continue;
      if (guess[i] === code[j]) {
        white++;
        usedCode[j] = true;
        break;
      }
    }
  }

  return { black, white };
}

/**
 * Create a new game for a given secret code and seed.
 * @param {number[]} code
 * @param {number} seed
 * @returns {object} game state
 */
export function createGame(code, seed) {
  return {
    code: code.slice(),
    seed,
    guesses: [],
    startedAt: null,
    startPerf: null,
    status: 'playing', // 'playing' | 'won' | 'lost'
  };
}

/**
 * Submit a guess. Pure: returns a new game object.
 * - First guess locks the run and starts the timer (startedAt / startPerf).
 * - Win when black === 4 (status 'won').
 * - Loss when guesses.length reaches 10 (status 'lost').
 *
 * @param {object} game
 * @param {number[]} guess
 * @returns {object} updated game
 */
export function submitGuess(game, guess) {
  if (game.status !== 'playing') {
    return game;
  }
  const g = guess.slice();
  const result = scoreGuess(g, game.code);
  const isFirst = game.guesses.length === 0;
  const guesses = game.guesses.concat({ guess: g, ...result });

  let status = 'playing';
  if (result.black === 4) status = 'won';
  else if (guesses.length >= 10) status = 'lost';

  return {
    ...game,
    guesses,
    startedAt: isFirst && game.startedAt == null ? Date.now() : game.startedAt,
    startPerf: isFirst && game.startPerf == null ? performance.now() : game.startPerf,
    status,
  };
}

/**
 * Elapsed milliseconds since the first guess (0 if not started).
 * Uses performance.now() deltas stored on the game at submit time.
 * @param {object} game
 * @param {number} [nowPerf] injectable clock for tests
 * @returns {number}
 */
export function elapsedMs(game, nowPerf) {
  if (game.startPerf == null) return 0;
  const now = nowPerf == null ? performance.now() : nowPerf;
  return Math.max(0, now - game.startPerf);
}

/**
 * Freeze elapsed time at win/loss: if the game is finished and has no
 * recorded end timestamp, callers can snapshot via endPerf on the game.
 * @param {object} game
 * @param {number} [nowPerf]
 * @returns {number}
 */
export function finalElapsedMs(game, nowPerf) {
  if (game.endPerf != null) return Math.max(0, game.endPerf - game.startPerf);
  return elapsedMs(game, nowPerf);
}

/**
 * Stamp endPerf when the game transitions out of 'playing'.
 * Call after submitGuess when status changes.
 * @param {object} game
 * @param {number} [nowPerf]
 * @returns {object}
 */
export function sealGame(game, nowPerf) {
  if (game.status === 'playing' || game.endPerf != null) return game;
  const now = nowPerf == null ? performance.now() : nowPerf;
  return { ...game, endPerf: now };
}
