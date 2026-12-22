// ui.js - DOM rendering for menu, board, input, leaderboards, and modals.

import { formatTimeMs, formatTimeShare } from './leaderboard.js';

export const COLORS = [
  '#e74c3c', // 0 red
  '#3498db', // 1 blue
  '#2ecc71', // 2 green
  '#f1c40f', // 3 yellow
  '#e67e22', // 4 orange
  '#9b59b6', // 5 purple
];

const COLOR_NAMES = ['red', 'blue', 'green', 'yellow', 'orange', 'purple'];

/**
 * Build a peg element for a color (0..5) or empty.
 * @param {number|null} color
 * @returns {HTMLElement}
 */
export function pegEl(color) {
  const d = document.createElement('div');
  d.className = 'peg' + (color == null ? ' peg-empty' : '');
  if (color != null) {
    d.style.background = COLORS[color];
    d.dataset.color = String(color);
    d.title = COLOR_NAMES[color];
  }
  return d;
}

/**
 * Build a feedback dot cluster (black / white pegs).
 * @param {{black: number, white: number}|null} fb
 * @returns {HTMLElement}
 */
export function feedbackEl(fb) {
  const wrap = document.createElement('div');
  wrap.className = 'feedback';
  if (!fb) return wrap;
  for (let i = 0; i < fb.black; i++) {
    const d = document.createElement('span');
    d.className = 'dot dot-black';
    wrap.appendChild(d);
  }
  for (let i = 0; i < fb.white; i++) {
    const d = document.createElement('span');
    d.className = 'dot dot-white';
    wrap.appendChild(d);
  }
  return wrap;
}

/**
 * Render the guess board (newest at the bottom).
 * @param {HTMLElement} container
 * @param {object[]} guesses
 */
export function renderBoard(container, guesses) {
  container.innerHTML = '';
  const rows = 10;
  for (let i = 0; i < rows; i++) {
    const row = document.createElement('div');
    row.className = 'guess-row' + (i < guesses.length ? ' filled' : '');
    const label = document.createElement('span');
    label.className = 'row-label';
    label.textContent = String(i + 1);
    row.appendChild(label);
    const pegs = document.createElement('div');
    pegs.className = 'row-pegs';
    const entry = guesses[i];
    for (let p = 0; p < 4; p++) {
      pegs.appendChild(pegEl(entry ? entry.guess[p] : null));
    }
    row.appendChild(pegs);
    const fb = document.createElement('div');
    fb.className = 'row-fb';
    if (entry) fb.appendChild(feedbackEl({ black: entry.black, white: entry.white }));
    row.appendChild(fb);
    container.appendChild(row);
  }
}

/**
 * Render the current input slots.
 * @param {HTMLElement} container
 * @param {(number|null)[]} slots
 * @param {(index: number) => void} onSlotClick
 */
export function renderInput(container, slots, onSlotClick) {
  container.innerHTML = '';
  slots.forEach((color, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'input-slot' + (color == null ? ' peg-empty' : '');
    btn.setAttribute('aria-label', `Peg ${idx + 1}${color == null ? ' empty' : ' ' + COLOR_NAMES[color]}`);
    if (color != null) btn.style.background = COLORS[color];
    btn.addEventListener('click', () => onSlotClick(idx));
    container.appendChild(btn);
  });
}

/**
 * Palette buttons for choosing a color.
 * @param {HTMLElement} container
 * @param {(color: number) => void} onPick
 */
export function renderPalette(container, onPick) {
  container.innerHTML = '';
  COLORS.forEach((hex, color) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-btn';
    btn.style.background = hex;
    btn.title = COLOR_NAMES[color];
    btn.setAttribute('aria-label', COLOR_NAMES[color]);
    btn.addEventListener('click', () => onPick(color));
    container.appendChild(btn);
  });
}

/**
 * Format a leaderboard row.
 * @param {object} row
 * @returns {HTMLElement}
 */
function rowEl(row) {
  const tr = document.createElement('div');
  tr.className = 'lb-row';

  const name = document.createElement('span');
  name.className = 'lb-name';
  name.textContent = row.name || 'Anonymous';

  const time = document.createElement('span');
  time.className = 'lb-time';
  time.textContent = formatTimeMs(row.timeMs ?? row.time ?? 0);

  const guesses = document.createElement('span');
  guesses.className = 'lb-guesses';
  const n = row.guesses ?? row.tries ?? '?';
  guesses.textContent = `${n}g`;

  const seed = document.createElement('button');
  seed.type = 'button';
  seed.className = 'lb-seed';
  seed.textContent = `#${row.seed}`;
  seed.dataset.seed = String(row.seed);

  tr.append(name, time, guesses, seed);
  return tr;
}

/**
 * Render a list of score rows into a container.
 * @param {HTMLElement} container
 * @param {object[]} rows
 */
export function renderScoreList(container, rows) {
  container.innerHTML = '';
  if (!rows || rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'lb-empty';
    empty.textContent = 'No scores yet';
    container.appendChild(empty);
    return;
  }
  rows.slice(0, 20).forEach((r) => container.appendChild(rowEl(r)));
}

/**
 * Show or hide the ski-style menu overlay on top of the playfield.
 * The game surface stays mounted underneath; this only toggles the overlay.
 * @param {boolean} open
 */
export function setMenuOverlay(open) {
  const el = document.getElementById('menu-overlay');
  if (el) {
    el.hidden = !open;
    el.classList.toggle('is-open', open);
  }
  document.body.dataset.menu = open ? 'open' : 'closed';
}

/** True when the menu overlay is covering the playfield. */
export function isMenuOpen() {
  return document.body.dataset.menu === 'open';
}

/**
 * Show or hide a modal dialog.
 * @param {string} id
 * @param {boolean} open
 */
export function setModal(id, open) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = !open;
  el.classList.toggle('is-open', open);
}

/**
 * Populate the win modal.
 * @param {{seed: number, timeMs: number, guesses: number, shareText: string}} info
 */
export function fillWinModal(info) {
  const seedEl = document.getElementById('win-seed');
  const timeEl = document.getElementById('win-time');
  const guessEl = document.getElementById('win-guesses');
  const shareEl = document.getElementById('win-share-text');
  if (seedEl) seedEl.textContent = `#${info.seed}`;
  if (timeEl) timeEl.textContent = formatTimeShare(info.timeMs);
  if (guessEl) guessEl.textContent = `${info.guesses} guess${info.guesses === 1 ? '' : 'es'}`;
  if (shareEl) shareEl.textContent = info.shareText;
}

/**
 * Build share text for a win.
 * @param {{seed: number, timeMs: number, guesses: number}} info
 * @returns {string}
 */
export function buildShareText(info) {
  return [
    `Mastermind #${info.seed}`,
    `Solved in ${formatTimeShare(info.timeMs)} (${info.guesses} guess${info.guesses === 1 ? '' : 'es'})`,
    `mccarrison.me/mastermind#${info.seed}`,
  ].join('\n');
}

/**
 * Reveal the secret code as a row of pegs (win modal only — never on loss).
 * @param {HTMLElement} container
 * @param {number[]} code
 */
export function renderReveal(container, code) {
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'reveal-pegs';
  code.forEach((c) => wrap.appendChild(pegEl(c)));
  container.appendChild(wrap);
}

/**
 * Update the featured daily seed line on the menu.
 * @param {HTMLElement} el
 * @param {number|null} seed
 */
export function setFeaturedSeed(el, seed) {
  if (!el) return;
  el.textContent = seed == null ? 'Daily puzzle loading…' : `Today's daily seed: #${seed}`;
}
