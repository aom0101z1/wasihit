// Read-only file access. Every function here reads; none writes, deletes or renames.
// (tests/guarantees.test.mjs fails if a write call ever appears in src/ or bin/, other than
// the single one in write.mjs that saves a report the user asked for.)
// Errors are never thrown at callers: a missing file is normal, and anything else is
// recorded in `issues` so the report can say what could not be examined.

import fs from 'node:fs';
import path from 'node:path';

export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** @typedef {{path: string, problem: string}[]} Issues */

const MISSING = new Set(['ENOENT', 'ENOTDIR']);

function note(issues, p, err) {
  if (!issues || !err || MISSING.has(err.code)) return;
  issues.push({ path: p, problem: err.code ? String(err.code) : String(err.message || err) });
}

export function lstat(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

export function stat(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

export function isFile(p) {
  const s = stat(p);
  return Boolean(s && s.isFile());
}

export function isDir(p) {
  const s = stat(p);
  return Boolean(s && s.isDirectory());
}

/** Resolve symlinks; null if the path does not exist. */
export function realpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

export function readlink(p) {
  try {
    return fs.readlinkSync(p);
  } catch {
    return null;
  }
}

/** Raw bytes, or null. */
export function readBytes(p, issues) {
  try {
    return fs.readFileSync(p);
  } catch (err) {
    note(issues, p, err);
    return null;
  }
}

/**
 * Text of a file, or null. Files larger than maxBytes are cut at maxBytes: the tool is
 * looking for configuration and indicators, not reading media.
 */
export function readText(p, issues, maxBytes = MAX_TEXT_BYTES) {
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    let got = 0;
    while (got < len) {
      const n = fs.readSync(fd, buf, got, len - got, got);
      if (n <= 0) break;
      got += n;
    }
    let text = buf.toString('utf8', 0, got);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  } catch (err) {
    note(issues, p, err);
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* nothing to do */
      }
    }
  }
}

/** Directory entries sorted by name, or [] when the directory is missing or unreadable. */
export function listDir(p, issues) {
  try {
    const entries = fs.readdirSync(p, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return entries;
  } catch (err) {
    note(issues, p, err);
    return [];
  }
}

/**
 * Every file under `root`, depth-first, sorted by relative path (plain code-unit order,
 * so the result is the same on every machine and locale).
 *
 * Symbolic links inside the tree are reported, not followed: following them could walk
 * out of the tree or loop. `root` itself may be a link and is resolved first.
 *
 * @returns {{files: {abs:string, rel:string, size:number, link?:string}[], truncated:boolean}}
 */
export function walkFiles(root, opts = {}) {
  const maxDepth = opts.maxDepth ?? 12;
  const maxFiles = opts.maxFiles ?? 5000;
  const skipDirs = opts.skipDirs ?? null;
  const issues = opts.issues ?? null;
  const files = [];
  let truncated = false;

  const start = realpath(root);
  if (!start) return { files, truncated };

  const visit = (dir, relDir, depth) => {
    if (truncated) return;
    for (const e of listDir(dir, issues)) {
      if (files.length >= maxFiles) {
        truncated = true;
        return;
      }
      const abs = path.join(dir, e.name);
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isSymbolicLink()) {
        files.push({ abs, rel, size: 0, link: readlink(abs) ?? '' });
      } else if (e.isDirectory()) {
        if (skipDirs && skipDirs.has(e.name)) continue;
        if (depth + 1 > maxDepth) {
          truncated = true;
          continue;
        }
        visit(abs, rel, depth + 1);
      } else if (e.isFile()) {
        const s = lstat(abs);
        files.push({ abs, rel, size: s ? s.size : 0 });
      }
    }
  };
  visit(start, '', 0);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files, truncated };
}

