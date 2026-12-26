// JSON that people edit by hand. Editors in the VS Code family accept comments and
// trailing commas in their config files, so strict JSON.parse is tried first and a
// tolerant pass second.

import { readText } from './fs.mjs';
import { parseJson5 } from './json5.mjs';

/** Remove // and /* *\/ comments and trailing commas, leaving string contents alone. */
export function stripJsonc(s) {
  let out = '';
  let i = 0;
  const n = s.length;
  const skipSpaceAndComments = (j) => {
    for (;;) {
      while (j < n && /\s/.test(s[j])) j++;
      if (s[j] === '/' && s[j + 1] === '/') {
        while (j < n && s[j] !== '\n') j++;
        continue;
      }
      if (s[j] === '/' && s[j + 1] === '*') {
        j += 2;
        while (j < n && !(s[j] === '*' && s[j + 1] === '/')) j++;
        j += 2;
        continue;
      }
      return j;
    }
  };
  while (i < n) {
    const c = s[i];
    if (c === '"') {
      // Copy the whole string literal, honouring escapes.
      let j = i + 1;
      while (j < n && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      out += s.slice(i, Math.min(j + 1, n));
      i = j + 1;
      continue;
    }
    if (c === '/' && (s[i + 1] === '/' || s[i + 1] === '*')) {
      i = skipSpaceAndComments(i);
      continue;
    }
    if (c === ',') {
      const j = skipSpaceAndComments(i + 1);
      if (s[j] === '}' || s[j] === ']') {
        i += 1; // drop the trailing comma
        continue;
      }
    }
    out += c;
    i += 1;
  }
  return out;
}

/** Parse JSON, JSONC or JSON5 text. Throws SyntaxError if none of them works. */
export function parseJsonLoose(text) {
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try {
    return JSON.parse(t);
  } catch {
    try {
      return JSON.parse(stripJsonc(t));
    } catch {
      return parseJson5(t);
    }
  }
}

/**
 * Read and parse a JSON file. Returns undefined when the file is missing; records an
 * issue (and returns undefined) when it exists but cannot be parsed.
 */
export function readJson(p, issues, maxBytes = 64 * 1024 * 1024) {
  const text = readText(p, issues, maxBytes);
  if (text === null) return undefined;
  if (text.trim() === '') return undefined;
  try {
    return parseJsonLoose(text);
  } catch {
    if (issues) issues.push({ path: p, problem: 'not valid JSON' });
    return undefined;
  }
}

/** A plain object (not an array, not null). */
export function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
