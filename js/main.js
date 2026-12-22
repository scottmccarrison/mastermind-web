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
import {
  shouldLockSeed,
  isDailyLocked,
  formatRetryLabel,
  readDailyLock,
  writeDailyLock,
  clearDailyLock,
  safeLocalStorage,
  shouldRefuseSeedLoad,
  cooldownRemainingMs,
  formatCooldownLabel,
  readSeedCooldowns,
  writeSeedCooldowns,
  recordSeedCompletion,
} from './dailyLock.js';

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

// One-shot daily lock (PLAY DAILY retry countdown).
/** Interval handle for the lock retry countdown, or null when not ticking. */
let dailyLockTickHandle = null;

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
 * When the seed is today's daily, arms the one-shot lock (any entry path).
 * Non-daily seeds inside their 15-minute post-completion cooldown are refused.
 * @param {number} seed
 * @returns {boolean} true when a run started; false when refused
 */
function loadSeed(seed) {
  const daily = dailySeed(todayUTC());
  const storage = safeLocalStorage();
  const now = Date.now();
  // Daily one-shot applies to every entry path for today's seed (PLAY DAILY,
  // ENTER SEED, hash deep-link, #seed click, linked play). Once locked, refuse.
  if (shouldLockSeed(seed, daily)) {
    const lock = readDailyLock(storage);
    if (isDailyLocked(lock, daily, now)) {
      showSeedCooldownMessage(formatRetryLabel(remainingForRetry()));
      return false;
    }
    // First entry today: arm the one-shot lock (per seed, not per path).
    writeDailyLock(storage, { seed, startedAt: now });
  }
  const cooldownMap = readSeedCooldowns(storage);
  // Practice cooldown (15 min). Daily never uses this path (rule 1 only).
  if (shouldRefuseSeedLoad(seed, daily, cooldownMap, now)) {
    const remaining = cooldownRemainingMs(cooldownMap, seed, now);
    showSeedCooldownMessage(formatCooldownLabel(seed, remaining));
    return false;
  }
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
  // M1: clear leftover win-modal state (including the revealed code).
  closeWinModal();
  $('submit-status').textContent = '';
  const submitBtn = $('btn-submit-time');
  if (submitBtn) submitBtn.disabled = false;
  renderBoard($('board'), []);
  renderInput($('input-slots'), inputSlots, onSlotClick);
  startTimer();
  syncResetCountdown();
  syncDailyLockUI();
  return true;
}

/**
 * Surface a cooldown / one-shot message (menu error + in-game status).
 * @param {string} text
 */
function showSeedCooldownMessage(text) {
  const err = $('seed-input-error');
  if (err) err.textContent = text;
  const status = $('game-status');
  if (status) status.textContent = text;
}

/**
 * Close the win modal and clear the revealed code so it cannot leak into the
 * next run. Used by every close path (button, Escape, loadSeed, abandon).
 */
function closeWinModal() {
  setModal('win-modal', false);
  const winCode = $('win-code');
  if (winCode) winCode.innerHTML = '';
}

/**
 * After a won/lost practice run, start the 15-minute cooldown for that seed.
 * Daily is excluded (one-shot lock covers it). Abandoned runs never call this.
 * @param {number} seed
 */
function recordPracticeCooldown(seed) {
  const daily = dailySeed(todayUTC());
  if (seed === daily) return;
  const storage = safeLocalStorage();
  const map = readSeedCooldowns(storage);
  writeSeedCooldowns(storage, recordSeedCompletion(map, seed, Date.now()), Date.now());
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
  // Win confirms the code (they earned it).
  const winCode = $('win-code');
  if (winCode) renderReveal(winCode, game.code);
  $('win-modal-actions').hidden = false;
  setModal('win-modal', true);
  recordPracticeCooldown(game.seed);
  loadBoards();
}

function onLose() {
  // Never reveal the secret on a loss — that would let a retry cheat.
  // The daily one-shot lock and practice cooldowns cover the rest.
  $('game-status').textContent = 'Out of guesses. Better luck next time.';
  $('reveal').innerHTML = '';
  const winCode = $('win-code');
  if (winCode) winCode.innerHTML = '';
  recordPracticeCooldown(game.seed);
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
  // Keep PLAY DAILY lock label aligned with the same reset clock.
  syncDailyLockUI();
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
// One-shot daily lock (PLAY DAILY retry countdown)
// ---------------------------------------------------------------------------

/**
 * Remaining ms until the daily reset, using the same server-offset path as
 * `#daily-reset`. Falls back to local next UTC midnight when the board has
 * not supplied `resetsAt` yet (offline / first paint).
 * @returns {number}
 */
function remainingForRetry() {
  if (resetAtMs != null) {
    return remainingUntilReset(resetAtMs, resetClockOffsetMs, Date.now());
  }
  const now = Date.now();
  return Math.ceil(now / 86_400_000) * 86_400_000 - now;
}

function startDailyLockTick() {
  if (dailyLockTickHandle != null) return;
  dailyLockTickHandle = window.setInterval(syncDailyLockUI, 1000);
}

function stopDailyLockTick() {
  if (dailyLockTickHandle != null) {
    clearInterval(dailyLockTickHandle);
    dailyLockTickHandle = null;
  }
}

/**
 * Reflect the one-shot daily lock on PLAY DAILY. Clears an expired lock when
 * the countdown hits zero (or today's seed changed). Ticks live only while
 * the menu is visible. Fails open when localStorage is unavailable.
 */
function syncDailyLockUI() {
  const storage = safeLocalStorage();
  const lock = readDailyLock(storage);
  const daily = dailySeed(todayUTC());
  let locked = isDailyLocked(lock, daily, Date.now());
  let remaining = locked ? remainingForRetry() : 0;

  if (locked && Number.isFinite(remaining) && remaining <= 0) {
    clearDailyLock(storage);
    locked = false;
    remaining = 0;
  }

  const btn = $('btn-daily');
  if (btn) {
    btn.disabled = locked;
    btn.classList.toggle('is-locked', locked);
    btn.textContent = locked ? formatRetryLabel(remaining) : 'PLAY DAILY';
    btn.setAttribute('aria-disabled', locked ? 'true' : 'false');
  }
  const note = $('daily-lock-note');
  if (note) {
    note.hidden = !locked;
    if (locked) note.textContent = 'One attempt per day';
  }

  if (locked && isMenuOpen()) startDailyLockTick();
  else stopDailyLockTick();
}

// ---------------------------------------------------------------------------
// Menu actions
// ---------------------------------------------------------------------------

async function playDaily() {
  // Ignore clicks while the one-shot lock is armed (button is also disabled).
  const lock = readDailyLock(safeLocalStorage());
  const daily = dailySeed(todayUTC());
  if (isDailyLocked(lock, daily, Date.now())) {
    syncDailyLockUI();
    showSeedCooldownMessage(formatRetryLabel(remainingForRetry()));
    return;
  }
  const fromApi = await fetchPuzzle();
  const seed = fromApi?.seed ?? daily;
  // Stay on menu when refused (locked / cooldown); loadSeed surfaces the status.
  if (!loadSeed(seed)) {
    syncDailyLockUI();
  }
}

function playRandom() {
  // Stay on menu when refused; never leave a half-started run.
  if (!loadSeed(randomSeed()) && !isMenuOpen()) {
    setMenuOverlay(true);
  }
}

function playEntered() {
  const raw = $('seed-input').value;
  const seed = parseSeed(raw);
  if (seed == null) {
    $('seed-input-error').textContent = 'Enter a seed like 20616 or #20616';
    return;
  }
  $('seed-input-error').textContent = '';
  // Stay on menu when refused (locked daily / practice cooldown).
  if (!loadSeed(seed) && !isMenuOpen()) {
    setMenuOverlay(true);
  }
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
  syncDailyLockUI();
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
  closeWinModal();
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
  syncDailyLockUI();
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
      closeWinModal();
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

  $('btn-win-close').addEventListener('click', () => closeWinModal());
  $('btn-submit-time').addEventListener('click', () => submitTime());
  $('btn-share').addEventListener('click', () => copyShare());

  const playLinked = $('btn-play-linked');
  if (playLinked) {
    playLinked.addEventListener('click', () => {
      const s = parseSeed(playLinked.dataset.seed || '');
      if (s != null) {
        // Keep the hint visible when refused so the player can retry later.
        if (loadSeed(s)) hideLinkedSeedHint();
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
      // Refused seeds stay on the menu (loadSeed already set the status).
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
    if (s != null && (game == null || game.seed !== s)) {
      // Refused: stay on the menu (or the current run); never half-start.
      if (!loadSeed(s) && !game && !isMenuOpen()) setMenuOverlay(true);
    }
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
    // Fresh deep link: land in-game (not on the menu) when allowed.
    // Refused (locked daily / cooldown): fall through to the menu boot below.
    if (loadSeed(hashSeed)) {
      // still refresh boards in background
      loadBoards();
      return;
    }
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
  syncDailyLockUI();
  loadBoards();
}

if (typeof document !== 'undefined' && document.readyState !== 'loading') {
  boot();
} else if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', boot);
}
