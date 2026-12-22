// main.js - Boot, routing, and game session wiring.

import { codeForSeed, dailySeed, todayUTC, randomSeed, parseSeed } from './seed.js';
import { createGame, submitGuess, sealGame, finalElapsedMs } from './game.js';
import {
  fetchPuzzle,
  fetchLeaderboard,
  submitScore,
  formatTimeMs,
} from './leaderboard.js';
import {
  renderBoard,
  renderInput,
  renderPalette,
  renderScoreList,
  renderReveal,
  setModal,
  fillWinModal,
  buildShareText,
  setFeaturedSeed,
  showView,
} from './ui.js';

/** @type {object|null} */
let game = null;
/** @type {(number|null)[]} */
let inputSlots = [null, null, null, null];
/** Currently selected palette index for keyboard/next-slot fill. */
let activeSlot = 0;
/** Seed shown on the Seed leaderboard tab. */
let selectedSeed = null;
/** Board cache for tabs. */
let boards = { daily: [], seed: [], alltime: [] };
let timerHandle = null;

function $(id) {
  return document.getElementById(id);
}

// ---------------------------------------------------------------------------
// Routing / seeds
// ---------------------------------------------------------------------------

function updateHash(seed) {
  const next = `#${seed}`;
  if (location.hash !== next) {
    history.replaceState(null, '', next);
  }
}

function seedFromHash() {
  return parseSeed(location.hash);
}

/**
 * Load a puzzle for a seed and show the game view.
 * Uses codeForSeed so hash / #N click / Enter Seed all agree.
 * @param {number} seed
 */
function loadSeed(seed) {
  const code = codeForSeed(seed);
  game = createGame(code, seed);
  inputSlots = [null, null, null, null];
  activeSlot = 0;
  selectedSeed = seed;
  updateHash(seed);
  showView('game');
  $('game-seed-label').textContent = `#${seed}`;
  $('game-status').textContent = '';
  $('reveal').innerHTML = '';
  $('win-modal-actions').hidden = true;
  renderBoard($('board'), []);
  renderInput($('input-slots'), inputSlots, onSlotClick);
  stopTimer();
  $('timer').textContent = '0:00.0';
}

function onSlotClick(index) {
  activeSlot = index;
  // Clearing a filled slot is a single tap when it already has a color.
  if (inputSlots[index] != null) {
    // second interaction model: click filled slot cycles? keep simple: select only
    activeSlot = index;
  }
  renderInput($('input-slots'), inputSlots, onSlotClick);
}

function pickColor(color) {
  if (game && game.status !== 'playing') return;
  // Fill the active empty slot, or the first empty slot, else overwrite active.
  let idx = inputSlots.findIndex((c) => c == null);
  if (idx < 0) idx = activeSlot;
  inputSlots[idx] = color;
  activeSlot = (idx + 1) % 4;
  renderInput($('input-slots'), inputSlots, onSlotClick);
}

function clearInput() {
  inputSlots = [null, null, null, null];
  activeSlot = 0;
  renderInput($('input-slots'), inputSlots, onSlotClick);
}

// ---------------------------------------------------------------------------
// Timer (starts at first guess, stops on win/loss)
// ---------------------------------------------------------------------------

function startTimer() {
  stopTimer();
  timerHandle = window.setInterval(tickTimer, 100);
  tickTimer();
}

function stopTimer() {
  if (timerHandle != null) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

function tickTimer() {
  if (!game) return;
  const ms = finalElapsedMs(game);
  $('timer').textContent = formatTimeMs(ms);
}

function sealedTimeMs() {
  return game ? finalElapsedMs(game) : 0;
}

// ---------------------------------------------------------------------------
// Guessing
// ---------------------------------------------------------------------------

function canGuess() {
  return (
    game &&
    game.status === 'playing' &&
    inputSlots.every((c) => c != null)
  );
}

function doGuess() {
  if (!game || game.status !== 'playing') return;
  if (!inputSlots.every((c) => c != null)) {
    $('game-status').textContent = 'Fill all 4 pegs first.';
    return;
  }
  const guess = inputSlots.map((c) => /** @type {number} */ (c));
  game = submitGuess(game, guess);
  if (game.status !== 'playing') {
    game = sealGame(game);
    stopTimer();
    tickTimer();
  } else if (game.guesses.length === 1) {
    startTimer();
    tickTimer();
  } else {
    tickTimer();
  }

  renderBoard($('board'), game.guesses);
  clearInput();
  $('game-status').textContent = '';

  if (game.status === 'won') {
    onWin();
  } else if (game.status === 'lost') {
    onLose();
  }
}

function onWin() {
  const timeMs = sealedTimeMs();
  const shareText = buildShareText({
    seed: game.seed,
    timeMs,
    guesses: game.guesses.length,
  });
  fillWinModal({
    seed: game.seed,
    timeMs,
    guesses: game.guesses.length,
    shareText,
  });
  $('win-modal-actions').hidden = false;
  setModal('win-modal', true);
  loadBoards();
}

function onLose() {
  $('game-status').textContent = 'Out of guesses. The code was:';
  renderReveal($('reveal'), game.code);
}

// ---------------------------------------------------------------------------
// Leaderboards
// ---------------------------------------------------------------------------

function tabLabelRows(kind) {
  return boards[kind] || [];
}

function refreshLeaderboardUI() {
  const active = document.body.dataset.lbTab || 'daily';
  const list = $('lb-list');
  if (!list) return;
  renderScoreList(list, tabLabelRows(active));
}

async function loadBoards() {
  const dailyDate = todayUTC();
  const daily = dailySeed(dailyDate);
  const seedN = selectedSeed ?? seedFromHash() ?? daily;

  const [puzzle, dailyBoard, seedBoard, alltimeBoard] = await Promise.all([
    fetchPuzzle(),
    fetchLeaderboard(daily),
    fetchLeaderboard(seedN),
    fetchLeaderboard(null),
  ]);

  const featured = puzzle?.seed ?? daily;
  setFeaturedSeed($('featured-seed'), featured);

  boards = {
    daily: dailyBoard.scores || [],
    seed: seedBoard.scores || [],
    alltime: (alltimeBoard.alltime || alltimeBoard.scores || []).slice(),
  };
  // Prefer dedicated alltime list if present on any response.
  if (Array.isArray(alltimeBoard.alltime) && alltimeBoard.alltime.length) {
    boards.alltime = alltimeBoard.alltime;
  } else if (Array.isArray(dailyBoard.alltime) && dailyBoard.alltime.length) {
    boards.alltime = dailyBoard.alltime;
  }

  refreshLeaderboardUI();
}

function setLbTab(tab) {
  document.body.dataset.lbTab = tab;
  document.querySelectorAll('.lb-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === tab);
  });
  refreshLeaderboardUI();
}

// ---------------------------------------------------------------------------
// Menu actions
// ---------------------------------------------------------------------------

async function playDaily() {
  const fromApi = await fetchPuzzle();
  const seed = fromApi?.seed ?? dailySeed(todayUTC());
  loadSeed(seed);
}

function playRandom() {
  loadSeed(randomSeed());
}

function playEntered() {
  const raw = $('seed-input').value;
  const seed = parseSeed(raw);
  if (seed == null) {
    $('seed-input-error').textContent = 'Enter a seed like 20616 or #20616';
    return;
  }
  $('seed-input-error').textContent = '';
  loadSeed(seed);
}

function backToMenu() {
  stopTimer();
  showView('menu');
  loadBoards();
}

// ---------------------------------------------------------------------------
// Win modal actions
// ---------------------------------------------------------------------------

async function submitTime() {
  if (!game || game.status !== 'won') return;
  const name = ($('name-input').value || 'Anonymous').slice(0, 16);
  try {
    localStorage.setItem('mastermind-name', name);
  } catch {
    /* ignore */
  }
  const timeMs = sealedTimeMs();
  $('submit-status').textContent = 'Submitting…';
  const board = await submitScore({
    name,
    timeMs,
    guesses: game.guesses.length,
    seed: game.seed,
  });
  if (board) {
    $('submit-status').textContent = 'Saved.';
    boards.seed = board.scores || boards.seed;
    if (Array.isArray(board.alltime) && board.alltime.length) {
      boards.alltime = board.alltime;
    }
    refreshLeaderboardUI();
  } else {
    $('submit-status').textContent = 'Could not reach the leaderboard (offline?).';
  }
}

async function copyShare() {
  const text = $('win-share-text').textContent || '';
  try {
    await navigator.clipboard.writeText(text);
    $('submit-status').textContent = 'Copied to clipboard.';
  } catch {
    // Fallback: select text for manual copy
    const ta = $('win-share-text');
    if (ta && ta.select) ta.select();
    $('submit-status').textContent = 'Copy the share text manually.';
  }
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

function onKeyDown(e) {
  if (document.body.dataset.view !== 'game') return;
  if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (game && game.status !== 'playing') return;

  if (e.key >= '1' && e.key <= '6') {
    pickColor(Number(e.key) - 1);
    e.preventDefault();
  } else if (e.key === 'Backspace') {
    // clear last filled
    for (let i = inputSlots.length - 1; i >= 0; i--) {
      if (inputSlots[i] != null) {
        inputSlots[i] = null;
        activeSlot = i;
        break;
      }
    }
    renderInput($('input-slots'), inputSlots, onSlotClick);
    e.preventDefault();
  } else if (e.key === 'Enter') {
    if (canGuess()) doGuess();
    e.preventDefault();
  } else if (e.key === 'Escape') {
    if (!$('help-modal').hidden) {
      setModal('help-modal', false);
      e.preventDefault();
    }
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function wire() {
  $('btn-daily').addEventListener('click', () => playDaily());
  $('btn-random').addEventListener('click', () => playRandom());
  $('btn-enter-seed').addEventListener('click', () => playEntered());
  $('seed-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') playEntered();
  });

  $('btn-guess').addEventListener('click', () => doGuess());
  $('btn-clear').addEventListener('click', () => clearInput());
  $('btn-menu').addEventListener('click', () => backToMenu());
  $('btn-help').addEventListener('click', () => setModal('help-modal', true));
  $('btn-help-close').addEventListener('click', () => setModal('help-modal', false));

  $('btn-win-close').addEventListener('click', () => setModal('win-modal', false));
  $('btn-submit-time').addEventListener('click', () => submitTime());
  $('btn-share').addEventListener('click', () => copyShare());

  document.querySelectorAll('.lb-tab').forEach((btn) => {
    btn.addEventListener('click', () => setLbTab(btn.dataset.tab));
  });

  // Clickable #seed on any leaderboard row
  $('lb-list').addEventListener('click', (e) => {
    const t = e.target;
    if (t instanceof HTMLElement && t.classList.contains('lb-seed')) {
      const s = parseSeed(t.dataset.seed || t.textContent);
      if (s != null) loadSeed(s);
    }
  });

  renderPalette($('palette'), pickColor);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('hashchange', () => {
    const s = seedFromHash();
    if (s != null && (game == null || game.seed !== s)) loadSeed(s);
  });
}

function boot() {
  wire();
  try {
    const saved = localStorage.getItem('mastermind-name');
    if (saved) $('name-input').value = saved;
  } catch {
    /* ignore */
  }

  const hashSeed = seedFromHash();
  if (hashSeed != null) {
    loadSeed(hashSeed);
    // still refresh boards in background
    loadBoards();
    return;
  }

  showView('menu');
  setFeaturedSeed($('featured-seed'), null);
  loadBoards();
}

if (typeof document !== 'undefined' && document.readyState !== 'loading') {
  boot();
} else if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', boot);
}
