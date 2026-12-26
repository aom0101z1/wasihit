// The promises in the README, enforced. If any of these fail, the tool no longer does
// what it says: it only reads, it stays on this machine, and it runs nothing. The one
// exception is spelled out below: a report file, written only when --report asks for it.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles() {
  const out = [];
  const visit = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else if (/\.(?:mjs|js|cjs)$/.test(e.name)) out.push(p);
    }
  };
  visit(path.join(ROOT, 'src'));
  visit(path.join(ROOT, 'bin'));
  return out;
}

const FILES = sourceFiles().map((file) => ({ file, rel: path.relative(ROOT, file).split(path.sep).join('/'), text: fs.readFileSync(file, 'utf8') }));

/** Source text with comments and string contents removed, so words in prose do not count. */
function codeOnly(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}

test('there is source to check', () => {
  assert.ok(FILES.length >= 15, `found only ${FILES.length} source files`);
});

test('imports only built-in modules that cannot run programs or use the network', () => {
  const allowed = new Set(['node:fs', 'node:path', 'node:os', 'node:crypto', 'node:url', 'node:util']);
  for (const { rel, text } of FILES) {
    const specs = [...text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]/gm), ...text.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    for (const spec of specs) {
      if (spec.startsWith('./') || spec.startsWith('../')) continue;
      assert.ok(allowed.has(spec), `${rel} imports "${spec}"`);
    }
  }
});

test('no way to load code or reach the network at run time', () => {
  const forbidden = [
    [/\bimport\s*\(/, 'dynamic import()'],
    [/\brequire\s*\(/, 'require()'],
    [/\bcreateRequire\b/, 'createRequire'],
    [/\beval\s*\(/, 'eval()'],
    [/\bnew\s+Function\b/, 'new Function'],
    [/\bfetch\s*\(/, 'fetch()'],
    [/\bWebSocket\b/, 'WebSocket'],
    [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
    [/\bprocess\s*\.\s*(?:binding|dlopen|kill|chdir)\b/, 'process internals'],
    [/\bchild_process\b/, 'child_process'],
    // A bare call, as it would look after importing from child_process. (`regex.exec(…)` is a method call and is fine.)
    [/(?<![.\w])(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(/, 'starting a program'],
  ];
  for (const { rel, text } of FILES) {
    const code = codeOnly(text);
    for (const [re, what] of forbidden) assert.equal(re.test(code), false, `${rel} uses ${what}`);
  }
});

test('file access is limited to two modules and to calls that only read', () => {
  const readOnly = new Set(['lstatSync', 'statSync', 'fstatSync', 'realpathSync', 'readlinkSync', 'readFileSync', 'readdirSync', 'openSync', 'readSync', 'closeSync']);
  const mayUseFs = new Set(['src/util/fs.mjs', 'src/util/hash.mjs']);
  for (const { rel, text } of FILES) {
    if (rel === WRITER) continue; // has its own test below
    const importsFs = /from\s*['"]node:fs(?:\/promises)?['"]/.test(text);
    if (!mayUseFs.has(rel)) {
      assert.equal(importsFs, false, `${rel} imports node:fs; file access belongs in src/util/fs.mjs`);
      continue;
    }
    assert.equal(/node:fs\/promises/.test(text), false, `${rel} uses fs/promises`);
    const code = codeOnly(text);
    for (const m of code.matchAll(/\bfs\s*\.\s*([A-Za-z_]+)/g)) {
      assert.ok(readOnly.has(m[1]), `${rel} calls fs.${m[1]}, which is not on the read-only list`);
    }
    assert.equal(/\bfs\s*\[/.test(code), false, `${rel} reaches into fs by computed name`);
    // Every open is for reading.
    for (const m of text.matchAll(/fs\.openSync\(([^)]*)\)/g)) {
      assert.match(m[1], /,\s*'r'\s*$/, `${rel}: fs.openSync must be called with the 'r' flag`);
    }
  }
});

const WRITER = 'src/util/write.mjs';

test('the only write is the report file, in one module that only the command line uses', () => {
  const writer = FILES.find((f) => f.rel === WRITER);
  assert.ok(writer, `${WRITER} is missing`);
  const code = codeOnly(writer.text);
  const calls = [...code.matchAll(/\bfs\s*\.\s*([A-Za-z_]+)/g)].map((m) => m[1]);
  assert.deepEqual(calls, ['writeFileSync'], `${WRITER} must make exactly one file call, a single writeFileSync`);
  assert.equal(/\bfs\s*\[/.test(code), false, `${WRITER} reaches into fs by computed name`);

  for (const { rel, text } of FILES) {
    const importsWriter = /from\s*['"][^'"]*\/write\.mjs['"]/.test(text);
    assert.equal(importsWriter, rel === 'src/cli.mjs', `${rel}: only src/cli.mjs may import the writer`);
  }
  const cli = codeOnly(FILES.find((f) => f.rel === 'src/cli.mjs').text);
  assert.equal([...cli.matchAll(/\bwriteReport\s*\(/g)].length, 1, 'the command line calls the writer in exactly one place');
  assert.match(cli, /values\.report !== undefined\) \{[^}]*writeReport\(/s, 'and only when --report was given');
});

test('the report page cannot load anything', () => {
  const html = FILES.find((f) => f.rel === 'src/report/html.mjs').text;
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
  assert.equal(/<script|<link|<img|<iframe|@import|url\(/i.test(html), false, 'the page template pulls in a script, image, frame or stylesheet');
});

test('only the command line and the environment module read environment variables', () => {
  const allowed = new Set(['src/cli.mjs', 'src/env.mjs', 'bin/wasihit.mjs']);
  for (const { rel, text } of FILES) {
    if (allowed.has(rel)) continue;
    assert.equal(/\bprocess\s*\.\s*env\b/.test(codeOnly(text)), false, `${rel} reads process.env`);
  }
});

test('the package installs nothing and runs nothing on install', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  assert.deepEqual(Object.keys(pkg.optionalDependencies ?? {}), []);
  assert.deepEqual(Object.keys(pkg.peerDependencies ?? {}), []);
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'preuninstall', 'postuninstall']) {
    assert.equal(pkg.scripts?.[hook], undefined, `package.json has a "${hook}" script`);
  }
});
