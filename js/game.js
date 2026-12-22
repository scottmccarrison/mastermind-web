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
 * The run clock starts here (puzzle load / game creation), not on first guess,
 * so solve time includes thinking time before the first peg drop.
 * @param {number[]} code
 * @param {number} seed
 * @returns {object} game state
 */
export function createGame(code, seed) {
  return {
    code: code.slice(),
    seed,
    guesses: [],
    startedAt: Date.now(),
    startPerf: performance.now(),
    status: 'playing', // 'playing' | 'won' | 'lost'
    submitted: false,
    /** Set when the player ends the run via menu/title; blocks score submit. */
    abandoned: false,
  };
}

/**
 * Mark a run as abandoned (menu / title-button ends the run).
 * Also sets `submitted` so any submit path is blocked even if it only
 * checks that flag. Pure: returns a new game object.
 * @param {object|null} game
 * @returns {object|null}
 */
export function abandonGame(game) {
  if (!game || game.abandoned) return game;
  return { ...game, abandoned: true, submitted: true };
}

/**
 * Whether a finished run may be posted to the leaderboard.
 * Only real, non-abandoned, not-yet-submitted wins are eligible.
 * @param {object|null} game
 * @returns {boolean}
 */
export function canSubmitScore(game) {
  return Boolean(
    game &&
      game.status === 'won' &&
      !game.abandoned &&
      !game.submitted
  );
}

/**
 * Belt-and-braces win check: the sealed game's last guess must score 4 black
 * against the secret code (independent of the status flag).
 * @param {object|null} game
 * @returns {boolean}
 */
export function isSealedWin(game) {
  if (!game || game.guesses.length === 0) return false;
  const last = game.guesses[game.guesses.length - 1];
  return scoreGuess(last.guess, game.code).black === 4;
}

/**
 * Submit a guess. Pure: returns a new game object.
 * - Does not touch the clock (startedAt / startPerf are set at createGame).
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
  const guesses = game.guesses.concat({ guess: g, ...result });

  let status = 'playing';
  if (result.black === 4) status = 'won';
  else if (guesses.length >= 10) status = 'lost';

  return {
    ...game,
    guesses,
    status,
  };
}

/**
 * Elapsed milliseconds since the game was created (0 if clock not started).
 * Uses performance.now() deltas stored on the game at creation time.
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
