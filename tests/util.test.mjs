import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseJsonLoose, stripJsonc } from '../src/util/jsonc.mjs';
import { parseFrontmatter } from '../src/util/frontmatter.mjs';
import { hiddenCharacters } from '../src/util/text.mjs';
import { hashTree, sha256File, sha256Text } from '../src/util/hash.mjs';
import { createEnv } from '../src/env.mjs';
import { tmp, writeTree } from './helpers.mjs';

test('reads JSON with comments and trailing commas, as editors write it', () => {
  const text = `{
    // a comment
    "a": "has // inside and /* too */",
    /* block */
    "b": [1, 2, 3,],
    "url": "https://example.com/x",
  }`;
  assert.deepEqual(parseJsonLoose(text), { a: 'has // inside and /* too */', b: [1, 2, 3], url: 'https://example.com/x' });
  assert.throws(() => parseJsonLoose('{ not json'), SyntaxError);
  assert.equal(stripJsonc('"a\\"b" // c').trim(), '"a\\"b"');
});

test('reads the YAML header of a skill or command file', () => {
  const fm = parseFrontmatter(['---', 'name: my-skill', 'description: "Does a thing: carefully"', 'allowed-tools: Bash(git:*), Read', 'hooks:', '  PreToolUse:', '    - matcher: Bash', '---', '', '# Body', 'text'].join('\n'));
  assert.equal(fm.present, true);
  assert.equal(fm.data.name, 'my-skill');
  assert.equal(fm.data.description, 'Does a thing: carefully');
  assert.equal(fm.data['allowed-tools'], 'Bash(git:*), Read');
  assert.notEqual(fm.nested.hooks, undefined);
  assert.match(fm.body, /^# Body/m);

  const none = parseFrontmatter('# Just markdown\n---\nnot: frontmatter\n');
  assert.equal(none.present, false);
  assert.deepEqual(none.data, {});
});

test('finds invisible characters that can hide instructions from a reader', () => {
  const tag = String.fromCodePoint(0xe0041, 0xe0042); // Unicode tag characters
  const bidi = '\u202e';
  assert.equal(hiddenCharacters('plain text, accents: caf\u00e9, emoji: \u{1f600}'), null);
  assert.ok(hiddenCharacters(`looks normal${tag}`).count >= 2);
  assert.ok(hiddenCharacters(`reversed ${bidi}text`));
  // One zero-width joiner is ordinary (emoji sequences use them); a run of them is not.
  assert.equal(hiddenCharacters('family: \u{1f468}\u200d\u{1f469}'), null);
  assert.ok(hiddenCharacters(`x${'\u200b'.repeat(12)}y`));
});

test('a folder hash changes when any file is added, changed, renamed or removed', () => {
  const dir = tmp();
  writeTree(dir, { 'SKILL.md': 'hello', 'scripts/run.sh': 'echo hi' });
  const a = hashTree(dir);
  assert.equal(a.files, 2);
  assert.equal(a.bytes, 12);
  assert.equal(a.partial, false);
  assert.equal(hashTree(dir).sha256, a.sha256, 'same content, same hash');

  fs.writeFileSync(path.join(dir, 'scripts', 'run.sh'), 'echo hI');
  const changed = hashTree(dir).sha256;
  assert.notEqual(changed, a.sha256);

  fs.renameSync(path.join(dir, 'scripts', 'run.sh'), path.join(dir, 'scripts', 'go.sh'));
  const renamed = hashTree(dir).sha256;
  assert.notEqual(renamed, changed);

  fs.writeFileSync(path.join(dir, 'extra.txt'), '');
  assert.notEqual(hashTree(dir).sha256, renamed);

  // The same files in another place hash the same: the hash does not depend on where the folder is.
  const other = tmp();
  writeTree(other, { 'SKILL.md': 'hello', 'scripts/run.sh': 'echo hi' });
  assert.equal(hashTree(other).sha256, a.sha256);
  assert.equal(hashTree(path.join(dir, 'missing')).files, 0);
});

test('file hashes are plain SHA-256 of the bytes', () => {
  const dir = tmp();
  writeTree(dir, { 'a.txt': 'abc' });
  assert.equal(sha256File(path.join(dir, 'a.txt')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Text('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256File(path.join(dir, 'missing')), null);
});

test('with --home, nothing of the real machine is consulted', () => {
  const home = tmp();
  const env = createEnv({ home, platform: 'win32', env: { APPDATA: 'C:\\Real\\AppData', CLAUDE_CONFIG_DIR: 'C:\\Real\\.claude' } });
  assert.equal(env.sandboxed, true);
  assert.equal(env.claudeDir, path.join(home, '.claude'));
  assert.equal(env.appData, path.join(home, 'AppData', 'Roaming'));
  assert.equal(env.managedClaudeDir, null, 'machine-wide folders are examined only when a system root is given');
  const withRoot = createEnv({ home, systemRoot: path.join(home, 'sys'), platform: 'linux' });
  assert.equal(withRoot.managedClaudeDir, path.join(home, 'sys', 'etc', 'claude-code'));
});

test('paths are shown without the user name, and indicator paths are expanded', () => {
  const home = tmp();
  const env = createEnv({ home, platform: process.platform });
  assert.equal(env.display(path.join(home, '.claude', 'settings.json')), `~${path.sep}.claude${path.sep}settings.json`);
  assert.equal(env.display(home), '~');
  assert.equal(env.display(`${home}-other`), `${home}-other`, 'a folder that merely starts with the same letters is not the home folder');
  assert.equal(env.displayText(`node "${path.join(home, 'x.js')}" --flag`), `node "~${path.sep}x.js" --flag`);
  assert.equal(env.expand('~/.ssh/authorized_keys'), path.join(home, '.ssh', 'authorized_keys'));

  const win = createEnv({ home, platform: 'win32' });
  assert.equal(win.expand('%APPDATA%/Thing/x.exe'), path.normalize(path.join(home, 'AppData', 'Roaming', 'Thing', 'x.exe')));
  const linux = createEnv({ home, platform: 'linux' });
  assert.equal(linux.expand('%APPDATA%/Thing/x.exe'), null, 'a Windows-only location has no meaning elsewhere');
});

test('a moment is shown as the day on this machine\'s clock; a plain date is left alone', async () => {
  const { day, minute } = await import('../src/util/format.mjs');
  const late = new Date(2026, 11, 25, 23, 30); // 25 December, 23:30 local time, whatever the zone
  assert.equal(day(late), '2026-12-25');
  assert.equal(day(late.toISOString()), '2026-12-25');
  assert.equal(day(late.getTime()), '2026-12-25');
  assert.equal(minute(late), '2026-12-25 23:30');
  assert.equal(day('2026-12-21'), '2026-12-21');
  assert.equal(day(''), '');
  assert.equal(day('not a date'), '');
});
