// Small helpers for terminal output. Status markers are plain ASCII ("[HIT]", "!!") so
// the report reads the same in every console, in CI logs and in a pasted issue.
//
// Much of what this tool prints was read from files that someone else may have written:
// the name of an MCP server, of a skill, of a folder. A terminal acts on some characters
// instead of showing them (an escape sequence can move the cursor, erase a line or hide
// text), and a reader's eye is fooled by others (the ones that reverse the direction of
// text). None of them is ever written out: they become a visible mark instead.

import crypto from 'node:crypto';

/** Near the start of every HTML report; an existing file is replaced only if it carries this. */
export const REPORT_MARK = '<meta name="generator" content="wasihit';

/** Control characters, invisible formatting characters, line and paragraph separators. */
const UNSEEN = '\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}';
const UNSEEN_RUN = new RegExp(`[${UNSEEN}]+`, 'gu');
const unseenExcept = (keep) => new RegExp(`(?:(?![${keep}])[${UNSEEN}])+`, 'gu');
const UNSEEN_BUT_NEWLINE = unseenExcept('\\n');
const UNSEEN_BUT_NEWLINE_AND_TAB = unseenExcept('\\n\\t');
/** Shown in place of what cannot be seen, so that a name with something odd in it looks odd. */
const MARK = '\uFFFD';

/** Text read from a file, as one line that can be shown. */
export function oneLine(text) {
  return String(text).replace(/[\t\r\n]+/g, ' ').replace(UNSEEN_RUN, MARK);
}

/** Lines of text as they may be written to a terminal: the line breaks stay. */
export function printable(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\t/g, ' ').replace(UNSEEN_BUT_NEWLINE, MARK);
}

/** A page of HTML as it may be written to a file: line breaks and tabs stay. */
export function printablePage(html) {
  return String(html).replace(/\r\n/g, '\n').replace(UNSEEN_BUT_NEWLINE_AND_TAB, MARK);
}

/**
 * JSON that can be printed to a terminal. JSON.stringify already escapes the first
 * thirty-two control characters; this escapes the rest of what cannot be seen, in the
 * form every JSON reader turns back into the same character, so nothing is lost.
 */
export function jsonText(value) {
  return JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => {
    let out = '';
    for (let i = 0; i < c.length; i++) out += `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`;
    return out;
  });
}

/**
 * Colours for the terminal. While the text is being put together a colour is a marker
 * that only this run can make, because the key inside it is random. finish() takes out
 * everything that could act on a terminal and only then turns the markers into escape
 * codes: the colours of this program get through, and nothing read from a file can
 * colour, hide or move anything.
 */
export function makeStyle(enabled) {
  const key = enabled ? crypto.randomBytes(8).toString('hex') : '';
  const mark = (code) => `\uE000${key}:${code}\uE001`;
  const marks = enabled ? new RegExp(`\uE000${key}:([0-9;]+)\uE001`, 'g') : null;
  const wrap = (code) => (s) => (enabled ? `${mark(code)}${s}${mark('0')}` : String(s));
  return {
    enabled,
    /** The whole text, ready for the terminal. Everything this program prints for a person goes through here. */
    finish(text) {
      const safe = printable(text);
      return (marks ? safe.replace(marks, '\x1b[$1m') : safe).replace(/[\uE000\uE001]/g, '');
    },
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    cyan: wrap('36'),
    gray: wrap('90'),
    redBg: wrap('1;97;41'),
    yellowBg: wrap('1;30;43'),
    greenBg: wrap('1;30;42'),
    grayBg: wrap('1;97;100'),
  };
}

export function plural(n, one, many) {
  return `${n} ${n === 1 ? one : (many ?? `${one}s`)}`;
}

/**
 * Break text into lines no wider than `width`. The first line is prefixed with `indent`,
 * the following lines with `hang` (the same as `indent` unless given), which is how a
 * numbered step keeps its text aligned.
 */
export function wrap(text, width, indent = '', hang = indent) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    let prefix = indent;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && (prefix + line + ' ' + word).length > width) {
        out.push(prefix + line);
        prefix = hang;
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    out.push(prefix + line);
  }
  return out.join('\n');
}

export function truncate(s, max) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1))}…`;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * YYYY-MM-DD from an ISO string, a Date or a millisecond timestamp; '' when unknown.
 * A moment in time is shown as the day it was on this machine's clock, which is the day
 * its owner remembers. A value that is already a plain date is returned unchanged.
 */
export function day(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** YYYY-MM-DD HH:MM on this machine's clock. */
export function minute(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const two = (n) => String(n).padStart(2, '0');
  return `${day(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
