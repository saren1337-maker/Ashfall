/* The pieces every panel is built from. Each one gives back HTML as text, so they fit into each other.
   Lists may hold empty entries, such as `canSell && button(...)`: those are left out.
   How a piece looks is set in index.html, under the class it uses here. */

import { clamp } from './math.js';

export const GOOD = 'var(--good)';
export const BAD = 'var(--bad)';
export const GOLD = 'var(--gold)';

const join = (parts) => [parts].flat(Infinity).filter(Boolean).join('');
const space = (top) => (top ? ` style="margin-top:${top}px"` : '');

/* ------------------------------------------------------------- text */
/** A heading above a group of rows. */
export const section = (title) => `<div class="sect">${title}</div>`;

/** A paragraph. `top` is the space above it in pixels, where the usual space does not fit. */
export const note = (text, top = 0) => `<p class="note"${space(top)}>${text}</p>`;

/** A small line under the name in a row or a box. */
export const sub = (text) => `<div class="sub">${text}</div>`;

/** Text in a color: GOOD, BAD or GOLD. */
export const tint = (text, color) => `<span style="color:${color}">${text}</span>`;

/** Grey text beside a name. `look` is 'light' or 'tiny'. */
export const faint = (text, look = '') => `<span class="faint${look ? ` ${look}` : ''}">${text}</span>`;

/** Words someone says. */
export const quote = (text) => `<div class="quote">“${text}”</div>`;

/** Short labels side by side. */
export const chips = (list) => `<div class="chips">${join(list.map((x) => x && `<span class="chip">${x}</span>`))}</div>`;

/** The text at the right end of a row. `width` lines up a column of them; `big` makes it stand out. */
export function value(text, { color = '', width = 0, big = false } = {}) {
  const style = `${color ? `color:${color};` : ''}${width ? `min-width:${width}px;` : ''}`;
  return `<span class="val${big ? ' big' : ''}"${style ? ` style="${style}"` : ''}>${text}</span>`;
}

/* ------------------------------------------------------------- things to press */
/** A button. `act` says what it does (see UI.onPanelClick); whatever else is given, such as an id, goes with it.
    `gold` marks the main choice, `wide` fills the panel, `inline` fits in a line of text, `off` cannot be pressed. */
export function button(label, act, { gold = false, wide = false, inline = false, off = false, ...data } = {}) {
  const look = `btn${gold ? ' gold' : ''}${wide ? ' wide' : ''}${inline ? ' inline' : ''}`;
  const sent = Object.entries(data).map(([k, v]) => ` data-${k}="${v}"`).join('');
  return `<button class="${look}" data-act="${act}"${sent}${off ? ' disabled' : ''}>${label}</button>`;
}

/** Buttons side by side. They go on to a new line when there is no room. */
export function buttons(list, top = 0) {
  const all = join(list);
  return all && `<div class="btns"${space(top)}>${all}</div>`;
}

/* ------------------------------------------------------------- rows and boxes */
/** A bar. `pct` runs from 0 to 100; without a color it is gold. */
export function progressBar(pct, color = '') {
  return `<div class="prog"><i style="width:${clamp(pct, 0, 100)}%${color ? `;background:${color}` : ''}"></i></div>`;
}

/** A name. A row and a box start with one; this is for one more further down. */
export const name = (text) => `<div class="nm">${text}</div>`;

/** One line of a list: a picture, a name with `body` under it (sub, progressBar), and `side` at the right end
    (value, button, or a list of them). */
export function row(title, body = '', side = '', glyph = '') {
  const right = Array.isArray(side) ? join(side) && `<div class="side">${join(side)}</div>` : side || '';
  return `<div class="row"><div class="left">${glyph ? `<span class="glyph">${glyph}</span>` : ''}`
    + `<div class="fill">${name(title)}${join(body)}</div></div>${right}</div>`;
}

/** A framed box for the one thing that matters now. */
export const box = (label, title, body = '') =>
  `<div class="goalbox"><div class="gl">${label}</div>${name(title)}${join(body)}</div>`;

/** Something written down: news, a clue, a secret. */
export const entry = (text, head = '', why = '') => `<div class="chron">${head && `<div class="chead">${head}</div>`}`
  + `<div class="ctext">${text}</div>${why ? `<div class="cwhy">${why}</div>` : ''}</div>`;
