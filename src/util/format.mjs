// Small helpers for terminal output. Status markers are plain ASCII ("[HIT]", "!!") so
// the report reads the same in every console, in CI logs and in a pasted issue.

/** Near the start of every HTML report; an existing file is replaced only if it carries this. */
export const REPORT_MARK = '<meta name="generator" content="wasihit';

export function makeStyle(enabled) {
  const wrap = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return {
    enabled,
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
