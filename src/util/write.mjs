// The one place this tool writes a file, and only when asked to with --report <file>.
// (tests/guarantees.test.mjs allows a write call here and nowhere else, and only the
// command line may import this module.)
//
// The report goes to the exact path given. Nothing is created besides that file: no
// folders, no temporary files. A file that is already there is replaced only if it is
// an earlier wasihit report, so a mistyped path cannot destroy someone's work.

import fs from 'node:fs';
import path from 'node:path';
import { isDir, lstat, readText } from './fs.mjs';
import { REPORT_MARK } from './format.mjs';

/**
 * @param {string} file  where to write; must end in .html or .htm, in a folder that exists
 * @param {string} html  the report, which must carry REPORT_MARK near its start
 * @returns {{ok:true, path:string, replaced:boolean} | {ok:false, problem:string}}
 */
export function writeReport(file, html) {
  const target = path.resolve(file);
  if (!/\.html?$/i.test(target)) return { ok: false, problem: 'the report file name must end in .html' };
  if (!isDir(path.dirname(target))) return { ok: false, problem: `the folder ${path.dirname(target)} does not exist` };

  const existing = lstat(target);
  if (existing) {
    if (!existing.isFile()) return { ok: false, problem: `${target} exists and is not an ordinary file` };
    const head = readText(target, null, 2048) ?? '';
    if (!head.includes(REPORT_MARK)) return { ok: false, problem: `${target} already exists and is not a wasihit report; choose another name` };
  }
  try {
    // 'wx' fails if something appeared at the path since the check above.
    fs.writeFileSync(target, html, { encoding: 'utf8', flag: existing ? 'w' : 'wx' });
  } catch (err) {
    return { ok: false, problem: `could not write ${target}: ${err && err.code ? err.code : err}` };
  }
  return { ok: true, path: target, replaced: Boolean(existing) };
}
