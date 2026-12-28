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

test('text for the terminal: what cannot be seen becomes a mark, and only the tool makes colours', async () => {
  const { jsonText, makeStyle, oneLine, printable, printablePage } = await import('../src/util/format.mjs');
  const ESC = String.fromCharCode(27);
  assert.equal(oneLine('plain text, with ñ and 名前'), 'plain text, with ñ and 名前');
  assert.equal(oneLine(`a${ESC}[2Jb`), 'a\uFFFD[2Jb');
  assert.equal(oneLine('a\r\nb\tc\n\nd'), 'a b c d');
  assert.equal(oneLine('a\u202Eb\u200Bc\u2028d\u0007\u0008e\u009bf'), 'a\uFFFDb\uFFFDc\uFFFDd\uFFFDe\uFFFDf');
  assert.equal(oneLine(42), '42');
  assert.equal(printable(`one\ntwo\r\nthree\tfour\rfive${ESC}`), 'one\ntwo\nthree four\uFFFDfive\uFFFD');
  assert.equal(printablePage(`<p>\n\ta${ESC}b\u202E</p>`), '<p>\n\ta\uFFFDb\uFFFD</p>');

  // JSON: escaped, never lost.
  const value = { name: `a${ESC}b\u009bc\u202Ed\u2028e\u{E0001}f\u007f`, n: 1 };
  const text = jsonText(value);
  // eslint-disable-next-line no-control-regex
  assert.equal(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e\u2028]|\u{E0001}/u.test(text), false);
  assert.deepEqual(JSON.parse(text), value);
  assert.equal(jsonText({ a: 'plain ñ 名前' }), JSON.stringify({ a: 'plain ñ 名前' }, null, 2));

  // Without colours nothing is added, and what cannot be seen is still taken out.
  const off = makeStyle(false);
  assert.equal(off.red('x'), 'x');
  assert.equal(off.finish(`a${ESC}[31mb`), 'a\uFFFD[31mb');
  // With colours, the tool's own come out as escape codes and a name's attempt does not.
  const on = makeStyle(true);
  const built = `${on.red('HIT')} ${on.bold(`name${ESC}[8m`)} \uE000:31\uE001 \uE000${'0'.repeat(16)}:8\uE001`;
  assert.equal(built.includes(ESC + '[31m'), false, 'no escape code exists before finish()');
  assert.equal(on.finish(built), `${ESC}[31mHIT${ESC}[0m ${ESC}[1mname\uFFFD[8m${ESC}[0m :31 ${'0'.repeat(16)}:8`);
  // Each run has its own key, so markers copied from one run mean nothing in the next.
  assert.equal(makeStyle(true).finish(on.red('x')).includes(ESC), false);
});
