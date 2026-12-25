// What git knows about a file, learned by reading git's own files.
//
// This module never runs the `git` program. Running git inside a folder you do not
// trust can execute code chosen by that folder's config, and a security tool should
// not do that. Reading `.git/index` and the ignore files is enough to answer the two
// questions the checks need: "is this file committed?" and "is it ignored, and by what?".
//
// Limits, stated in the report where they matter: only the current index is read (a
// file deleted from the working tree may still be in history), split and sparse indexes
// are handled conservatively, and ignore matching covers the common pattern syntax.

import path from 'node:path';
import { lstat, readBytes, readText, isFile } from './fs.mjs';

const repoCache = new Map();

/**
 * The repository that contains `dir`, or null.
 * @returns {{root:string, gitDir:string, commonDir:string}|null}
 */
export function findRepo(dir) {
  const start = path.resolve(dir);
  if (repoCache.has(start)) return repoCache.get(start);
  let cur = start;
  let found = null;
  for (;;) {
    const dotgit = path.join(cur, '.git');
    const st = lstat(dotgit);
    if (st && st.isDirectory()) {
      found = { root: cur, gitDir: dotgit, commonDir: dotgit };
      break;
    }
    if (st && st.isFile()) {
      // A worktree or submodule: `.git` is a file that points at the real directory.
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readText(dotgit, null, 4096) ?? '');
      if (m) {
        const gitDir = path.resolve(cur, m[1]);
        const common = readText(path.join(gitDir, 'commondir'), null, 4096);
        found = { root: cur, gitDir, commonDir: common ? path.resolve(gitDir, common.trim()) : gitDir };
        break;
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  repoCache.set(start, found);
  return found;
}

/** Minimal reader for git config files: { 'section.sub.key': [values] }, keys lower-cased. */
export function parseGitConfig(text) {
  const out = {};
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line[0] === '#' || line[0] === ';') continue;
    const sec = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]$/.exec(line);
    if (sec) {
      section = sec[1].toLowerCase() + (sec[2] !== undefined ? `.${sec[2]}` : '');
      continue;
    }
    const kv = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=\s*(.*))?$/.exec(line);
    if (!kv) continue;
    let value = (kv[2] ?? 'true').replace(/\s+[#;].*$/, '').trim();
    if (value.length >= 2 && value[0] === '"' && value.at(-1) === '"') value = value.slice(1, -1);
    const key = `${section}.${kv[1].toLowerCase()}`;
    (out[key] ??= []).push(value);
  }
  return out;
}

const configCache = new Map();
function repoConfig(repo) {
  if (!configCache.has(repo.commonDir)) {
    configCache.set(repo.commonDir, parseGitConfig(readText(path.join(repo.commonDir, 'config'), null, 1 << 20) ?? ''));
  }
  return configCache.get(repo.commonDir);
}

/** Remote names and URLs, with any credentials in the URL removed. */
export function remotes(repo) {
  const cfg = repoConfig(repo);
  const out = [];
  for (const [key, values] of Object.entries(cfg)) {
    const m = /^remote\.(.+)\.url$/.exec(key);
    if (!m) continue;
    for (const v of values) out.push({ name: m[1], url: v.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1') });
  }
  return out;
}

const indexCache = new Map();

/**
 * Paths recorded in the repository's index (the files git tracks).
 * @returns {{paths:Set<string>, lower:Set<string>, dirs:string[], partial:boolean}|null}
 *          null when there is no readable index (for example a repository with no commits staged).
 */
export function readIndex(repo) {
  const file = path.join(repo.gitDir, 'index');
  if (indexCache.has(file)) return indexCache.get(file);
  const result = parseIndex(readBytes(file, null), repoConfig(repo)['extensions.objectformat']?.[0] === 'sha256' ? 32 : 20);
  indexCache.set(file, result);
  return result;
}

/** Parse the bytes of a git index file (versions 2, 3 and 4). Exported for tests. */
export function parseIndex(buf, hashLen = 20) {
  if (!buf || buf.length < 12 || buf.toString('latin1', 0, 4) !== 'DIRC') return null;
  const version = buf.readUInt32BE(4);
  const count = buf.readUInt32BE(8);
  if (version < 2 || version > 4) return null;
  const paths = new Set();
  const lower = new Set();
  const dirs = [];
  let partial = false;
  let off = 12;
  let prev = Buffer.alloc(0);
  const fixed = 40 + hashLen + 2; // stat fields, object id, flags
  for (let i = 0; i < count; i++) {
    if (off + fixed > buf.length) {
      partial = true;
      break;
    }
    const mode = buf.readUInt32BE(off + 24);
    const flags = buf.readUInt16BE(off + 40 + hashLen);
    let p = off + fixed;
    if (version >= 3 && flags & 0x4000) p += 2; // extended flags
    let nameBuf;
    if (version === 4) {
      // Path is stored as "drop N bytes from the previous path, then append this".
      let byte = buf[p++];
      let strip = byte & 0x7f;
      while (byte & 0x80) {
        byte = buf[p++];
        strip = ((strip + 1) << 7) | (byte & 0x7f);
      }
      const end = buf.indexOf(0, p);
      if (end === -1 || strip > prev.length) {
        partial = true;
        break;
      }
      nameBuf = Buffer.concat([prev.subarray(0, prev.length - strip), buf.subarray(p, end)]);
      off = end + 1;
    } else {
      const end = buf.indexOf(0, p);
      if (end === -1) {
        partial = true;
        break;
      }
      nameBuf = buf.subarray(p, end);
      off += (end - off + 8) & ~7; // entries are padded with 1–8 NULs to a multiple of 8
    }
    prev = nameBuf;
    const name = nameBuf.toString('utf8');
    if ((mode & 0o170000) === 0o040000) {
      dirs.push(name.endsWith('/') ? name : `${name}/`); // sparse index: a whole directory
    } else {
      paths.add(name);
      lower.add(name.toLowerCase());
    }
  }
  // Extensions follow the entries: a 4-byte name, a 4-byte length, then the data. A "link"
  // extension means a split index, which keeps most entries in a second file that this
  // reader does not follow, so the list above may be incomplete.
  if (!partial) {
    const end = buf.length - hashLen; // the file ends with a checksum
    while (off + 8 <= end) {
      const name = buf.toString('latin1', off, off + 4);
      const size = buf.readUInt32BE(off + 4);
      if (name === 'link') partial = true;
      off += 8 + size;
    }
  }
  return { paths, lower, dirs, partial };
}

/** Is `relPath` (POSIX separators, relative to the repository root) tracked? */
export function isTracked(index, relPath, caseInsensitive) {
  if (!index) return false;
  if (index.paths.has(relPath)) return true;
  if (caseInsensitive && index.lower.has(relPath.toLowerCase())) return true;
  return index.dirs.some((d) => relPath.startsWith(d));
}

// ---------------------------------------------------------------------------------
// Ignore rules (.gitignore syntax; also used for .dockerignore, which is close enough
// for the one question asked of it).

/**
 * Compile the text of an ignore file.
 * @param {string} text
 * @param {string} base  Directory the patterns are relative to, as a POSIX path relative to
 *                       the repository root ('' for the root).
 */
export function compileIgnore(text, base = '') {
  const rules = [];
  for (let line of text.split(/\r?\n/)) {
    if (line === '' || line[0] === '#') continue;
    line = line.replace(/(?<!\\)\s+$/, ''); // trailing spaces count only when escaped
    if (line === '') continue;
    let negate = false;
    if (line[0] === '!') {
      negate = true;
      line = line.slice(1);
    }
    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    if (line === '') continue;
    const anchored = line.includes('/');
    if (line[0] === '/') line = line.slice(1);
    const re = globToRegExp(line);
    if (!re) continue;
    rules.push({ negate, dirOnly, anchored, re, base });
  }
  return rules;
}

/** Translate one gitignore pattern (already stripped of `!`, leading and trailing `/`). */
function globToRegExp(glob) {
  let re = '';
  let i = 0;
  const n = glob.length;
  while (i < n) {
    const c = glob[i];
    if (c === '\\') {
      // A backslash makes the next character literal. (It is not a path separator.)
      if (i + 1 < n) re += escapeRe(glob[i + 1]);
      i += 2;
    } else if (c === '*') {
      if (glob[i + 1] === '*') {
        const before = i === 0 || glob[i - 1] === '/';
        const afterSlash = glob[i + 2] === '/';
        const atEnd = i + 2 === n;
        if (before && afterSlash) {
          re += '(?:.*/)?'; // "**/" — zero or more directories
          i += 3;
        } else if (before && atEnd) {
          re += '.*'; // "/**" — everything inside
          i += 2;
        } else {
          re += '[^/]*'; // "**" elsewhere behaves like "*"
          i += 2;
        }
      } else {
        re += '[^/]*';
        i += 1;
      }
    } else if (c === '?') {
      re += '[^/]';
      i += 1;
    } else if (c === '[') {
      const close = glob.indexOf(']', i + 2);
      if (close === -1) {
        re += '\\[';
        i += 1;
      } else {
        let cls = glob.slice(i + 1, close);
        if (cls[0] === '!') cls = `^${cls.slice(1)}`;
        re += `[${cls.replace(/\\/g, '\\\\')}]`;
        i = close + 1;
      }
    } else {
      re += escapeRe(c);
      i += 1;
    }
  }
  try {
    return new RegExp(`^${re}$`);
  } catch {
    return null;
  }
}

function escapeRe(c) {
  return /[.*+?^${}()|[\]\\/]/.test(c) ? `\\${c}` : c;
}

/** Decision of one ignore file for one path: true (ignored), false (re-included), or null (no rule matched). */
function decide(rules, relPath, isDirectory) {
  let verdict = null;
  for (const r of rules) {
    if (r.dirOnly && !isDirectory) continue;
    let subject = relPath;
    if (r.base) {
      if (!relPath.startsWith(`${r.base}/`)) continue;
      subject = relPath.slice(r.base.length + 1);
    }
    const hit = r.anchored ? r.re.test(subject) : r.re.test(subject.slice(subject.lastIndexOf('/') + 1));
    if (hit) verdict = !r.negate;
  }
  return verdict;
}

/**
 * Would a list of ignore sources, given highest-priority first, ignore `relPath`?
 * A path is ignored if it or any directory above it is ignored.
 * @param {{label:string, file:string, rules:object[]}[]} sources
 * @returns {{ignored:boolean, by:string|null, file:string|null}}
 */
export function ignoredBy(sources, relPath) {
  const parts = relPath.split('/');
  for (let depth = 1; depth <= parts.length; depth++) {
    const sub = parts.slice(0, depth).join('/');
    const isDirectory = depth < parts.length;
    for (const src of sources) {
      const v = decide(src.rules, sub, isDirectory);
      if (v === true) return { ignored: true, by: src.label, file: src.file };
      if (v === false) break; // re-included at this level; look at the next level down
    }
  }
  return { ignored: false, by: null, file: null };
}

/**
 * The ignore sources that apply to a file in a repository, highest priority first:
 * .gitignore files from the file's directory up to the repository root, then
 * .git/info/exclude, then the user's global excludes file.
 */
export function ignoreSourcesFor(repo, relPath, env) {
  const sources = [];
  const dirParts = relPath.split('/').slice(0, -1);
  for (let depth = dirParts.length; depth >= 0; depth--) {
    const base = dirParts.slice(0, depth).join('/');
    const file = path.join(repo.root, ...dirParts.slice(0, depth), '.gitignore');
    const text = readText(file, null, 1 << 20);
    if (text !== null) sources.push({ label: 'project', file, rules: compileIgnore(text, base) });
  }
  const exclude = path.join(repo.commonDir, 'info', 'exclude');
  const excludeText = readText(exclude, null, 1 << 20);
  if (excludeText !== null) sources.push({ label: 'clone', file: exclude, rules: compileIgnore(excludeText, '') });
  const global = globalExcludesFile(env);
  if (global) {
    const text = readText(global, null, 1 << 20);
    if (text !== null) sources.push({ label: 'machine', file: global, rules: compileIgnore(text, '') });
  }
  return sources;
}

/** The user's global excludes file: core.excludesFile, or git's default location. */
export function globalExcludesFile(env) {
  for (const cfgPath of [path.join(env.home, '.gitconfig'), path.join(env.xdgConfig, 'git', 'config')]) {
    const text = readText(cfgPath, null, 1 << 20);
    if (text === null) continue;
    const v = parseGitConfig(text)['core.excludesfile']?.at(-1);
    if (v) return v.startsWith('~/') || v.startsWith('~\\') ? path.join(env.home, v.slice(2)) : path.resolve(env.home, v);
  }
  const def = path.join(env.xdgConfig, 'git', 'ignore');
  return isFile(def) ? def : null;
}

/**
 * Everything the checks need to know about one file's relationship with git.
 * @returns {{inRepo:false} | {inRepo:true, repoRoot:string, relPath:string, tracked:boolean,
 *            indexPartial:boolean, ignored:boolean, ignoredBy:string|null, ignoreFile:string|null,
 *            remotes:{name:string,url:string}[]}}
 */
export function gitStatusOf(filePath, env) {
  const repo = findRepo(path.dirname(filePath));
  if (!repo) return { inRepo: false };
  const rel = path.relative(repo.root, filePath).split(path.sep).join('/');
  if (rel.startsWith('..')) return { inRepo: false };
  const index = readIndex(repo);
  const tracked = isTracked(index, rel, env.caseInsensitiveFs);
  const ig = ignoredBy(ignoreSourcesFor(repo, rel, env), rel);
  return {
    inRepo: true,
    repoRoot: repo.root,
    relPath: rel,
    tracked,
    indexPartial: Boolean(index && index.partial),
    ignored: ig.ignored,
    ignoredBy: ig.by,
    ignoreFile: ig.file,
    remotes: remotes(repo),
  };
}

/** For tests: forget cached repositories, configs and indexes. */
export function clearGitCaches() {
  repoCache.clear();
  configCache.clear();
  indexCache.clear();
}
