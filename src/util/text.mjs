// Characters that are invisible to a person reading a file but are read by a model.
// Instruction files (rules, skills, CLAUDE.md, AGENTS.md) are plain text that an agent
// follows, so invisible text in them is a way to give an agent instructions its user
// never sees.

import { redact } from './secrets.mjs';

const STRONG = [
  [0x202a, 0x202e, 'bidirectional override'],
  [0x2066, 0x2069, 'bidirectional isolate'],
  [0xe0100, 0xe01ef, 'variation selector (supplement)'],
];

// Common in ordinary text one at a time (and U+200D joins emoji), so these count only in bulk.
const WEAK = new Set([0x200b, 0x200c, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x180e, 0x3164, 0xfeff]);
const WEAK_THRESHOLD = 8;

const TAG = 'Unicode tag character';
const SELECTOR_RUN = 'run of variation selectors';
const TAG_LO = 0xe0000;
const TAG_HI = 0xe007f;
const TAG_CANCEL = 0xe007f;
const BLACK_FLAG = 0x1f3f4;
/** Selectors in a row before they count as carrying data. One or two after a character is ordinary text. */
const RUN_MIN = 4;
/** The longest piece of decoded hidden text kept: enough to judge it, too short to be a document. */
const DECODED_MAX = 240;
/** Fewer hidden letters than this is not a message. */
const MESSAGE_MIN = 8;

/** Kinds that have no ordinary use in a text file. The others also occur in honest text. */
export const DELIBERATE_KINDS = new Set([TAG, SELECTOR_RUN]);

/** The byte a variation selector stands for when selectors are used to carry data, or -1. */
function selectorByte(cp) {
  if (cp >= 0xfe00 && cp <= 0xfe0f) return cp - 0xfe00;
  if (cp >= 0xe0100 && cp <= 0xe01ef) return cp - 0xe0100 + 16;
  return -1;
}

/** Text that is safe to show: printable ASCII only, everything else as a space, runs of spaces as one. */
function printable(s) {
  return s
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * Looks for invisible characters and, where they spell something, reads it.
 *
 * Two ways of hiding readable text are decoded:
 *  - Unicode tag characters (U+E0020 to U+E007E) are an invisible copy of ASCII. A model
 *    reads them as the letters they mirror; an editor shows nothing.
 *  - A run of variation selectors can carry one byte each.
 * A subdivision flag (England, Scotland, Wales…) is a black flag followed by tag characters
 * and is ordinary text, so it is not counted.
 *
 * @returns {{count:number, kinds:string[], message?:string, messageLength?:number}|null}
 *          null when nothing suspicious was found. `message` is the start of the hidden
 *          text, when at least a few letters of it could be read.
 */
export function hiddenCharacters(text) {
  const kinds = new Map();
  const bump = (kind, n = 1) => kinds.set(kind, (kinds.get(kind) ?? 0) + n);
  let weak = 0;
  let first = true;
  let inFlag = false; // inside an emoji flag sequence
  let tagText = '';
  let lastWasTag = false;
  let run = [];
  const runs = [];
  const endRun = () => {
    if (run.length >= RUN_MIN) runs.push(run);
    run = [];
  };

  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (first) {
      first = false;
      if (cp === 0xfeff) continue; // a byte-order mark at the very start is normal
    }

    const byte = selectorByte(cp);
    if (byte !== -1) run.push(byte);
    else if (run.length) endRun();

    if (cp === BLACK_FLAG) {
      inFlag = true;
      lastWasTag = false;
      continue;
    }
    if (cp >= TAG_LO && cp <= TAG_HI) {
      if (inFlag) {
        if (cp === TAG_CANCEL) inFlag = false;
        continue;
      }
      bump(TAG);
      if (cp >= 0xe0020 && cp <= 0xe007e) {
        if (!lastWasTag && tagText && !tagText.endsWith(' ')) tagText += ' ';
        tagText += String.fromCharCode(cp - TAG_LO);
      }
      lastWasTag = true;
      continue;
    }
    inFlag = false;
    lastWasTag = false;
    if (cp < 0x180e) continue;
    if (WEAK.has(cp)) {
      weak += 1;
      continue;
    }
    for (const [lo, hi, label] of STRONG) {
      if (cp >= lo && cp <= hi) {
        bump(label);
        break;
      }
    }
  }
  endRun();

  if (weak >= WEAK_THRESHOLD) kinds.set('zero-width character', weak);
  let selectorText = '';
  if (runs.length) {
    // Selectors that are part of a run are reported as the run, not twice.
    const inRuns = runs.reduce((n, r) => n + r.length, 0);
    const supplementInRuns = runs.reduce((n, r) => n + r.filter((b) => b >= 16).length, 0);
    const single = (kinds.get('variation selector (supplement)') ?? 0) - supplementInRuns;
    if (single > 0) kinds.set('variation selector (supplement)', single);
    else kinds.delete('variation selector (supplement)');
    kinds.set(SELECTOR_RUN, inRuns);
    selectorText = runs.map((r) => Buffer.from(r).toString('latin1')).join(' ');
  }
  if (kinds.size === 0) return null;

  let count = 0;
  for (const n of kinds.values()) count += n;
  const out = { count, kinds: [...kinds.keys()] };

  // Only text with letters in it counts as a message: stray bytes do not. A credential in
  // the hidden text is hidden here, before the text goes anywhere else.
  const readable = [printable(tagText), printable(selectorText)].filter((s) => (s.match(/[A-Za-z]/g) ?? []).length >= MESSAGE_MIN);
  if (readable.length) {
    const message = redact(readable.join(' '));
    out.messageLength = message.length;
    out.message = message.length > DECODED_MAX ? `${message.slice(0, DECODED_MAX)}…` : message;
  }
  return out;
}
