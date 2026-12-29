// The line drawings of wasihit.com. Each one is defined here once, on a 24 by 24 grid,
// with lines only, in the manner of the shield in the page header.
//
// A page never loads a picture. scripts/build-site.mjs writes one hidden <svg> into each
// page that holds a <symbol> for every drawing that page uses, and the page refers to it
// with <use href="#i-name">. A reference never leaves the page.
//
// Like the generator, this file is not part of the published package.

export const ICONS = {
  // What can attack you.
  virus: '<circle cx="12" cy="12" r="4.5"/><path d="M12 7.5V4M12 20v-3.5M7.5 12H4M20 12h-3.5M8.8 8.8L6.4 6.4M17.6 17.6l-2.4-2.4M8.8 15.2l-2.4 2.4M17.6 6.4l-2.4 2.4"/><path d="M10.5 3.5h3M10.5 20.5h3M3.5 10.5v3M20.5 10.5v3"/>',
  spy: '<path d="M3 11h18"/><path d="M6.5 11l1.6-5.2a1 1 0 0 1 1-.8h5.8a1 1 0 0 1 1 .8L17.5 11"/><circle cx="8" cy="16.5" r="2.8"/><circle cx="16" cy="16.5" r="2.8"/><path d="M10.8 16.5h2.4"/>',
  horse: '<rect x="5" y="10" width="10" height="5" rx="1"/><path d="M13 10l2.5-5.5h2.2L20 7l-1.2 1.6-2-.6L15 10"/><path d="M7 15v3.2M13 15v3.2M5 11l-1.8 2.2"/><circle cx="7" cy="20" r="1.6"/><circle cx="13" cy="20" r="1.6"/>',
  worm: '<path d="M3 13c1.4 3.6 3.6 3.6 5 0s3.6-3.6 5 0 3.6 3.6 5 0"/><circle cx="19.6" cy="11.2" r="1.6"/>',
  door: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M3 21h18M14.5 12v1"/>',
  bomb: '<circle cx="10.5" cy="14.5" r="6"/><path d="M14.7 10.3L17 8c.5-2 1.7-3 3.5-3"/><path d="M20.5 1.6v1.4M23 5h-1.2M22.6 2.9l-.9.9"/>',
  mask: '<path d="M3 8.5c2.8-1.2 6.2-1 9 .8 2.8-1.8 6.2-2 9-.8v3.2c0 3-2 5.3-4.8 5.3-1.9 0-2.9-1.2-4.2-2.6-1.3 1.4-2.3 2.6-4.2 2.6C5 17 3 14.7 3 11.7z"/><circle cx="8.2" cy="12" r="1.4"/><circle cx="15.8" cy="12" r="1.4"/>',
  skull: '<path d="M12 3a7 7 0 0 0-7 7c0 2.3 1 4.1 2.5 5.2V18a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-2.8C18 14.1 19 12.3 19 10a7 7 0 0 0-7-7z"/><circle cx="9.3" cy="10.5" r="1.4"/><circle cx="14.7" cy="10.5" r="1.4"/><path d="M10.5 19v-2M13.5 19v-2"/>',
  ghost: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2z"/><path d="M9.5 10.5v1M14.5 10.5v1"/>',
  unlocked: '<rect x="4.5" y="11" width="15" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',

  // Where it comes in.
  robot: '<rect x="5" y="8" width="14" height="11" rx="2.5"/><path d="M12 8V4.5"/><circle cx="12" cy="3.5" r="1"/><path d="M9.5 12.5v1M14.5 12.5v1M10 16h4M2.5 12.5v3M21.5 12.5v3"/>',
  laptop: '<rect x="4" y="4.5" width="16" height="11.5" rx="1.5"/><path d="M2 19.5h20"/><path d="M10.5 8l-2.3 2.3 2.3 2.2M13.5 8l2.3 2.3-2.3 2.2"/>',
  puzzle: '<path d="M5 10h3.5a2.5 2.5 0 0 1 5 0H17v3.5a2.5 2.5 0 0 1 0 5V21H5z"/>',
  plug: '<path d="M9 2.5V7M15 2.5V7"/><path d="M6 7h12v4a6 6 0 0 1-12 0z"/><path d="M12 17v4.5"/>',
  scroll: '<rect x="4" y="3" width="16" height="4" rx="2"/><rect x="4" y="17" width="16" height="4" rx="2"/><path d="M6.5 7v10M17.5 7v10M9.5 10.5h5M9.5 13.5h5"/>',
  hook: '<circle cx="14.5" cy="4" r="1.5"/><path d="M14.5 5.5V15a4.5 4.5 0 0 1-9 0v-3"/><path d="M3.5 13.8L5.5 12l2 1.8"/>',
  clipboard: '<path d="M9 4.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-13a2 2 0 0 0-2-2h-2"/><rect x="9" y="2.5" width="6" height="4" rx="1"/><path d="M8.5 11.5h7M8.5 15.5h7"/>',
  gear: '<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  box: '<path d="M12 2.5l8.5 4.5v10L12 21.5 3.5 17V7z"/><path d="M3.5 7l8.5 4.5L20.5 7M12 11.5v10"/>',
  shop: '<path d="M4 10v10h16V10"/><path d="M3 10l2-6h14l2 6z"/><path d="M10 20v-5h4v5"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20.5c.7-4 3.5-6 7.2-6s6.5 2 7.2 6"/>',

  // What is at stake.
  key: '<circle cx="7.5" cy="15.5" r="4"/><path d="M10.5 12.5L20 3M16.5 6.5L19 9M19 4l1.5 1.5"/>',
  cloud: '<path d="M6.5 19a4.5 4.5 0 0 1 0-9 6 6 0 0 1 11.3-1 5 5 0 0 1-.8 10z"/>',
  upload: '<path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><path d="M12 15.5V4M7 9l5-5 5 5"/>',
  sparkle: '<path d="M10 3l1.9 5.1L17 10l-5.1 1.9L10 17l-1.9-5.1L3 10l5.1-1.9z"/><path d="M18.5 15v5M16 17.5h5"/>',
  database: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  file: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M8.5 13h7M8.5 17h4.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="2.5"/><path d="M21 11h-4.5a2 2 0 0 0 0 4H21M17 13v.01"/>',

  // What wasihit does, and what it answers.
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12v.01"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z"/>',
  aid: '<rect x="3" y="7" width="18" height="13.5" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M12 10.5v6.5M8.75 13.75h6.5"/>',
  list: '<path d="M4.5 6.5v.01M4.5 12v.01M4.5 17.5v.01M9 6.5h11M9 12h11M9 17.5h11"/>',
  clear: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.5"/>',
  siren: '<path d="M7 17v-4.5a5 5 0 0 1 10 0V17"/><path d="M4.5 17h15v3.5h-15z"/><path d="M12 2v2.5M4.6 5.6l1.8 1.8M19.4 5.6l-1.8 1.8"/>',
  warning: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.01"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.3 1-1.3 2M12 16.9v.01"/>',
  noentry: '<circle cx="12" cy="12" r="9"/><path d="M7.5 12h9"/>',
  ask: '<path d="M4 4.5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8.5L7 20.5v-4H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z"/><path d="M10 9.2a2 2 0 1 1 3.2 1.6c-.8.6-1.2 1-1.2 1.9M12 14.8v.01"/>',
  pass: '<path d="M4 12h15M13.5 6.5L19 12l-5.5 5.5"/>',
  rotate: '<path d="M4 12a8 8 0 0 1 13.7-5.7L20 8.5"/><path d="M20 4v4.5h-4.5"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 15.5"/><path d="M4 20v-4.5h4.5"/>',
  trash: '<path d="M4 6.5h16"/><path d="M9 6.5V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 6.5l1 13a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5l1-13"/><path d="M10 11v5.5M14 11v5.5"/>',

  // How to run it.
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7 9.5l3 2.5-3 2.5M12.5 14.5H17"/>',
  enter: '<path d="M19.5 5v6.5a3 3 0 0 1-3 3H5"/><path d="M9 10.5l-4 4 4 4"/>',

  // What it promises: it reads, it has no way to connect, it has no way to start a program.
  book: '<path d="M12 6.5c-2-1.5-4.7-2-8.5-2v13c3.8 0 6.5.5 8.5 2 2-1.5 4.7-2 8.5-2v-13c-3.8 0-6.5.5-8.5 2z"/><path d="M12 6.5v13"/>',
  offline: '<path d="M2.5 9.5a14 14 0 0 1 19 0"/><path d="M5.8 13a9.2 9.2 0 0 1 12.4 0"/><path d="M9 16.4a4.5 4.5 0 0 1 6 0"/><path d="M12 19.8v.01"/><path d="M3.5 3.5l17 17"/>',
  norun: '<path d="M8 5.5v13L18.5 12z"/><path d="M3.5 3.5l17 17"/>',
  masked: '<rect x="2.5" y="7.5" width="19" height="9" rx="2.5"/><path d="M7 12v.01M12 12v.01M17 12v.01"/>',
  tested: '<path d="M9 4.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-13a2 2 0 0 0-2-2h-2"/><rect x="9" y="2.5" width="6" height="4" rx="1"/><path d="M8.6 13.6l2.3 2.3 4.5-4.8"/>',
};

const REFERENCE = /<use href="#i-([a-z0-9-]+)"/g;

/** The names of the drawings a piece of a page refers to, in alphabetical order. */
export function iconsUsed(html) {
  return [...new Set([...html.matchAll(REFERENCE)].map((m) => m[1]))].sort();
}

/**
 * The hidden block that holds one definition of every drawing a page uses, and no other.
 *
 * A drawing has no colour and no line width of its own: it takes both from the place that
 * shows it. A line grows with the drawing, so the page's style gives each size a width in
 * the units of the 24 by 24 grid that comes out as the same pen on screen.
 *
 * @param {string} html  the page, without this block
 * @returns {string} empty when the page uses no drawing
 */
export function iconSprite(html) {
  const names = iconsUsed(html);
  if (!names.length) return '';
  const unknown = names.filter((n) => !Object.hasOwn(ICONS, n));
  if (unknown.length) throw new Error(`scripts/site-icons.mjs has no drawing named: ${unknown.join(', ')}`);
  const symbol = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${ICONS[n]}</symbol>`;
  return `<svg class="defs" aria-hidden="true">\n${names.map(symbol).join('\n')}\n</svg>`;
}

/** One drawing in running text or next to a label. `size` is "", "l" or "xl". */
export const icon = (name, size = '') => `<svg class="i${size ? ` ${size}` : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
