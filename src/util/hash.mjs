// Content hashes. A single file is hashed as its raw bytes. A directory is hashed as
// the list of its files, so that any added, removed, renamed or changed file changes
// the result:
//
//   sha256( for each file, sorted by relative path:  <relative path> NUL <file sha256> LF )
//
// A symbolic link contributes the text of its target instead of a file hash.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { walkFiles } from './fs.mjs';

export function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** SHA-256 of a file's bytes, read in chunks. Null if the file cannot be read. */
export function sha256File(p) {
  const h = crypto.createHash('sha256');
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    const buf = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
    }
    return h.digest('hex');
  } catch {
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

/**
 * @returns {{sha256:string, files:number, bytes:number, partial:boolean,
 *            entries:{rel:string, abs:string, size:number, sha256:string|null, link?:string}[]}|null}
 */
export function hashTree(root, opts = {}) {
  const maxBytes = opts.maxBytes ?? 256 * 1024 * 1024;
  const { files, truncated } = walkFiles(root, opts);
  if (files.length === 0 && !truncated) {
    // Either an empty directory or a missing one: let the caller tell them apart.
    return { sha256: crypto.createHash('sha256').digest('hex'), files: 0, bytes: 0, partial: false, entries: [] };
  }
  const h = crypto.createHash('sha256');
  let bytes = 0;
  let partial = truncated;
  const entries = [];
  for (const f of files) {
    let digest;
    if (f.link !== undefined) {
      digest = `link:${f.link}`;
      entries.push({ rel: f.rel, abs: f.abs, size: 0, sha256: null, link: f.link });
    } else if (bytes + f.size > maxBytes) {
      digest = 'skipped';
      partial = true;
      entries.push({ rel: f.rel, abs: f.abs, size: f.size, sha256: null });
    } else {
      const d = sha256File(f.abs);
      digest = d ?? 'unreadable';
      if (!d) partial = true;
      bytes += f.size;
      entries.push({ rel: f.rel, abs: f.abs, size: f.size, sha256: d });
    }
    h.update(`${f.rel}\0${digest}\n`, 'utf8');
  }
  return { sha256: h.digest('hex'), files: files.length, bytes, partial, entries };
}
