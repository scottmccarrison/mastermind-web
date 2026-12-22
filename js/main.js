// main.js - Boot, routing, and game session wiring.

import { codeForSeed, dailySeed, todayUTC, randomSeed, parseSeed } from './seed.js';
import {
  createGame,
  submitGuess,
  sealGame,
  finalElapsedMs,
  abandonGame,
  canSubmitScore,
  isSealedWin,
} from './game.js';
import {
  fetchPuzzle,
  fetchLeaderboard,
  submitScore,
  formatTimeMs,
  formatCountdownMs,
  remainingUntilReset,
} from './leaderboard.js';
import {
  renderBoard,
  renderInput,
  renderPalette,
  renderScoreList,
  renderReveal,
  setModal,
  setMenuOverlay,
  isMenuOpen,
  fillWinModal,
  buildShareText,
  setFeaturedSeed,
} from './ui.js';

/** @type {object|null} */
let game = null;
/** @type {(number|null)[]} */
let inputSlots = [null, null, null, null];
/** Currently selected palette index for keyboard/next-slot fill. */
let activeSlot = 0;
/** Seed of the loaded puzzle (hash / #N click / Enter Seed). */
let selectedSeed = null;
/** Board cache for tabs (Daily + All-time only). */
let boards = { daily: [], alltime: [] };
let timerHandle = null;
/** Game currently being score-submitted, or null (H2 double-submit guard). */
let submitInFlight = null;
/** Abort controller for an in-flight score POST; aborted when a run is abandoned. */
let submitAbort = null;

// Daily reset countdown (server-sourced; independent of local timezone).
/** Interval handle for the Daily-tab countdown, or null when not ticking. */
let resetTickHandle = null;
/** `serverNow - Date.now()` at last board fetch (server-ahead positive). */
let resetClockOffsetMs = 0;
/** Absolute epoch ms of the next daily reset, or null when unknown. */
let resetAtMs = null;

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
 * Load a puzzle for a seed and drop the menu overlay onto the live playfield.
 * Uses codeForSeed so hash / #N click / Enter Seed all agree.
 * @param {number} seed
 */
function loadSeed(seed) {
  const code = codeForSeed(seed);
  // createGame stamps startedAt/startPerf so the clock covers pre-guess thinking.
  game = createGame(code, seed);
  // Drop any in-flight submit UI lock; the response must not touch the new game.
  submitInFlight = null;
  inputSlots = [null, null, null, null];
  activeSlot = 0;
  selectedSeed = seed;
  updateHash(seed);
  setMenuOverlay(false);
  $('game-seed-label').textContent = `#${seed}`;
  $('game-status').textContent = '';
  $('reveal').innerHTML = '';
  $('win-modal-actions').hidden = true;
  // M1: clear leftover win-modal state from a previous run.
  setModal('win-modal', false);
  $('submit-status').textContent = '';
  const submitBtn = $('btn-submit-time');
  if (submitBtn) submitBtn.disabled = false;
  renderBoard($('board'), []);
  renderInput($('input-slots'), inputSlots, onSlotClick);
  startTimer();
  syncResetCountdown();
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
  if (game && (game.status !== 'playing' || game.abandoned)) return;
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
// Timer (starts when the puzzle is loaded, stops on win/loss)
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
    !game.abandoned &&
    inputSlots.every((c) => c != null)
  );
}

function doGuess() {
  if (!game || game.status !== 'playing' || game.abandoned) return;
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

  const [puzzle, dailyBoard, alltimeBoard] = await Promise.all([
    fetchPuzzle(),
    fetchLeaderboard(daily),
    fetchLeaderboard(null),
  ]);

  const featured = puzzle?.seed ?? daily;
  setFeaturedSeed($('featured-seed'), featured);

  // Capture server clock for the Daily reset countdown (skew-safe).
  if (dailyBoard && dailyBoard.resetsAt != null) {
    resetAtMs = dailyBoard.resetsAt;
    resetClockOffsetMs = (dailyBoard.serverNow ?? Date.now()) - Date.now();
  }

  boards = {
    daily: dailyBoard.scores || [],
    alltime: (alltimeBoard.alltime || alltimeBoard.scores || []).slice(),
  };
  // Prefer dedicated alltime list if present on any response.
  if (Array.isArray(alltimeBoard.alltime) && alltimeBoard.alltime.length) {
    boards.alltime = alltimeBoard.alltime;
  } else if (Array.isArray(dailyBoard.alltime) && dailyBoard.alltime.length) {
    boards.alltime = dailyBoard.alltime;
  }

  refreshLeaderboardUI();
  syncResetCountdown();
}

function setLbTab(tab) {
  // Only Daily and All-time remain; map anything else to Daily.
  const next = tab === 'alltime' ? 'alltime' : 'daily';
  document.body.dataset.lbTab = next;
  document.querySelectorAll('.lb-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === next);
  });
  refreshLeaderboardUI();
  syncResetCountdown();
}

// ---------------------------------------------------------------------------
// Daily reset countdown (shown on the Daily tab)
// ---------------------------------------------------------------------------

/**
 * Start or stop the countdown so it only ticks while the Daily tab is
 * visible under the open menu. On zero it reloads boards and restarts.
 */
function syncResetCountdown() {
  const active = document.body.dataset.lbTab || 'daily';
  const show = isMenuOpen() && active === 'daily' && resetAtMs != null;
  const el = $('daily-reset');
  if (el) {
    el.hidden = !show;
    if (show) tickResetCountdown();
  }
  if (show) startResetCountdown();
  else stopResetCountdown();
}

function startResetCountdown() {
  if (resetTickHandle != null) return;
  resetTickHandle = window.setInterval(tickResetCountdown, 1000);
  tickResetCountdown();
}

function stopResetCountdown() {
  if (resetTickHandle != null) {
    clearInterval(resetTickHandle);
    resetTickHandle = null;
  }
}

function tickResetCountdown() {
  const el = $('daily-reset');
  if (!el || resetAtMs == null) return;
  const remaining = remainingUntilReset(resetAtMs, resetClockOffsetMs, Date.now());
  if (!Number.isFinite(remaining) || remaining <= 0) {
    el.textContent = 'Daily resets in 0:00:00';
    // Hit zero: refresh boards (new resetsAt) and restart the countdown.
    stopResetCountdown();
    loadBoards().then(() => syncResetCountdown());
    return;
  }
  el.textContent = `Daily resets in ${formatCountdownMs(remaining)}`;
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

/**
 * Open the menu overlay. Ends the current run (ski title-button pattern).
 * Abandoned runs must never post a score: flag the game, stop the clock,
 * and tear down any win-modal submit UI.
 */
function openMenu() {
  abandonCurrentRun();
  setMenuOverlay(true);
  loadBoards();
  syncResetCountdown();
}

/**
 * Mark the active run abandoned and clear win-submit UI so no score can land.
 * No-op when there is no game or it was already abandoned.
 */
function abandonCurrentRun() {
  if (game && !game.abandoned) {
    game = abandonGame(game);
  }
  stopTimer();
  setModal('win-modal', false);
  const actions = $('win-modal-actions');
  if (actions) actions.hidden = true;
  const status = $('submit-status');
  if (status) status.textContent = '';
  const submitBtn = $('btn-submit-time');
  if (submitBtn) submitBtn.disabled = true;
  // Drop any in-flight submit; abort the POST so an abandoned run never lands.
  if (submitAbort) {
    try {
      submitAbort.abort();
    } catch {
      /* ignore */
    }
    submitAbort = null;
  }
  submitInFlight = null;
}

/**
 * Close the menu overlay and return to the playfield.
 * If a run was abandoned under the overlay, the board stays as-is until
 * the next loadSeed.
 */
function closeMenu() {
  setMenuOverlay(false);
  syncResetCountdown();
}

/**
 * Title chrome: toggle the menu overlay. Opening ends the run.
 */
function toggleMenu() {
  if (isMenuOpen()) {
    closeMenu();
  } else {
    openMenu();
  }
}

// ---------------------------------------------------------------------------
// Win modal actions
// ---------------------------------------------------------------------------

async function submitTime() {
  // Refuse unless this is a real, non-abandoned win that has not been posted.
  if (!canSubmitScore(game)) return;
  // H2: one submit per finished game; ignore clicks while in flight.
  if (submitInFlight) return;
  // Pin the finished run so a mid-flight loadSeed cannot be marked submitted.
  const finished = game;
  const submitBtn = $('btn-submit-time');
  submitInFlight = finished;
  if (submitBtn) submitBtn.disabled = true;

  const name = ($('name-input').value || 'Anonymous').slice(0, 16);
  try {
    localStorage.setItem('mastermind-name', name);
  } catch {
    /* ignore */
  }
  const timeMs = finalElapsedMs(finished);
  $('submit-status').textContent = 'Submitting…';

  // Last-moment re-check: abandon via menu/title must never POST.
  if (!canSubmitScore(finished) || !isSealedWin(finished)) {
    submitInFlight = null;
    if (submitBtn) submitBtn.disabled = true;
    $('submit-status').textContent = '';
    return;
  }

  submitAbort = new AbortController();
  const result = await submitScore(
    {
      name,
      timeMs,
      guesses: finished.guesses.length,
      seed: finished.seed,
    },
    submitAbort.signal
  );

  // Superseded by a new game or abandoned mid-flight: leave the new UI alone.
  if (submitInFlight !== finished || finished.abandoned) {
    submitInFlight = null;
    submitAbort = null;
    return;
  }

  submitInFlight = null;
  submitAbort = null;

  if (result.ok) {
    finished.submitted = true;
    // Keep the button disabled after a successful submit.
    $('submit-status').textContent = 'Saved.';
    const board = result.data;
    // Refresh Daily when the posted run was today's daily; always take alltime.
    if (board.isDaily) {
      boards.daily = board.scores || boards.daily;
    }
    if (Array.isArray(board.alltime) && board.alltime.length) {
      boards.alltime = board.alltime;
    }
    refreshLeaderboardUI();
    return;
  }

  // Failure: re-enable so the player can retry (unless abandoned meanwhile).
  if (submitBtn) submitBtn.disabled = Boolean(finished.abandoned);
  if (result.status === 400) {
    $('submit-status').textContent = result.error || 'Invalid score.';
  } else if (result.status === 429) {
    $('submit-status').textContent = 'Too many submissions, slow down';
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
  // Menu overlay owns input; ignore game keys while it covers the playfield.
  if (isMenuOpen()) return;
  if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (!game || game.status !== 'playing' || game.abandoned) return;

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
    } else if (!$('win-modal').hidden) {
      setModal('win-modal', false);
      e.preventDefault();
    }
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

/**
 * Navigation type for boot routing: 'navigate' | 'reload' | 'back_forward'.
 * Uses the Navigation Timing Level 2 entry when available, with the legacy
 * performance.navigation fallback.
 * @returns {string}
 */
function navigationType() {
  const entry =
    typeof performance.getEntriesByType === 'function'
      ? performance.getEntriesByType('navigation')[0]
      : null;
  if (entry && entry.type) return entry.type;
  const legacy = /** @type {{type?: number}|undefined} */ (
    /** @type {unknown} */ (performance.navigation)
  );
  if (legacy && typeof legacy.type === 'number') {
    if (legacy.type === 1) return 'reload';
    if (legacy.type === 2) return 'back_forward';
  }
  return 'navigate';
}

/**
 * Show a menu hint to play a deep-linked puzzle after reload/back_forward.
 * @param {number} seed
 */
function showLinkedSeedHint(seed) {
  const btn = $('btn-play-linked');
  if (!btn) return;
  btn.hidden = false;
  btn.textContent = `Linked puzzle #${seed} — Play it`;
  btn.dataset.seed = String(seed);
}

function hideLinkedSeedHint() {
  const btn = $('btn-play-linked');
  if (btn) {
    btn.hidden = true;
    delete btn.dataset.seed;
  }
}

function wire() {
  $('btn-daily').addEventListener('click', () => playDaily());
  $('btn-random').addEventListener('click', () => playRandom());
  $('btn-enter-seed').addEventListener('click', () => playEntered());
  $('seed-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') playEntered();
  });

  $('btn-guess').addEventListener('click', () => doGuess());
  $('btn-clear').addEventListener('click', () => clearInput());
  $('title-button').addEventListener('click', () => toggleMenu());
  $('help-btn').addEventListener('click', () => setModal('help-modal', true));
  $('btn-help-close').addEventListener('click', () => setModal('help-modal', false));

  $('btn-win-close').addEventListener('click', () => setModal('win-modal', false));
  $('btn-submit-time').addEventListener('click', () => submitTime());
  $('btn-share').addEventListener('click', () => copyShare());

  const playLinked = $('btn-play-linked');
  if (playLinked) {
    playLinked.addEventListener('click', () => {
      const s = parseSeed(playLinked.dataset.seed || '');
      if (s != null) {
        hideLinkedSeedHint();
        loadSeed(s);
      }
    });
  }

  document.querySelectorAll('.lb-tab').forEach((btn) => {
    btn.addEventListener('click', () => setLbTab(btn.dataset.tab));
  });

  // Clickable #seed on any leaderboard row (closes menu via loadSeed).
  $('lb-list').addEventListener('click', (e) => {
    const t = e.target;
    if (t instanceof HTMLElement && t.classList.contains('lb-seed')) {
      const s = parseSeed(t.dataset.seed || t.textContent);
      if (s != null) loadSeed(s);
    }
  });

  renderPalette($('palette'), pickColor);
  // Initial board/input so the playfield is real even under the boot menu.
  renderBoard($('board'), []);
  renderInput($('input-slots'), inputSlots, onSlotClick);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('hashchange', () => {
    const s = seedFromHash();
    if (s != null && (game == null || game.seed !== s)) loadSeed(s);
  });
}

/**
 * Collapse How-to-play to the summary line on short viewports so the menu
 * card never needs card-level scrolling to reach PLAY DAILY.
 */
function syncHowToPlayCollapse() {
  const el = $('how-to-play');
  if (!el) return;
  const short = window.matchMedia('(max-height: 720px)').matches;
  el.open = !short;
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
  const navType = navigationType();
  // Refresh / history restore must land on the menu, never a live puzzle.
  const softReturn = navType === 'reload' || navType === 'back_forward';

  if (hashSeed != null && !softReturn) {
    // Fresh deep link: land in-game (not on the menu).
    loadSeed(hashSeed);
    // still refresh boards in background
    loadBoards();
    return;
  }

  // Boot: menu overlay over the live playfield; fetch featured seed + boards.
  // On reload/back_forward with #seed, remember it and offer an explicit
  // Play it control — do not auto-start the run.
  if (hashSeed != null) {
    selectedSeed = hashSeed;
    showLinkedSeedHint(hashSeed);
  } else {
    hideLinkedSeedHint();
  }
  setMenuOverlay(true);
  setFeaturedSeed($('featured-seed'), null);
  syncHowToPlayCollapse();
  window.addEventListener('resize', syncHowToPlayCollapse);
  loadBoards();
}

if (typeof document !== 'undefined' && document.readyState !== 'loading') {
  boot();
} else if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', boot);
}
