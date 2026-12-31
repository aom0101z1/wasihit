// The recovery plan: what to do after a check found something. The rules these tests
// guard hardest are about the commands it prints, because a person will paste them into a
// terminal: a command names exactly one folder, only a folder that is safe to name, and a
// name read from the disk can never become anything but a name.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createEnv } from '../src/env.mjs';
import { buildInventory } from '../src/inventory/index.mjs';
import { scanReach } from '../src/reach/index.mjs';
import { STORES } from '../src/reach/stores.mjs';
import { deleteCommand, psQuote, shQuote, shellName, uninstallCommand } from '../src/recover/commands.mjs';
import { buildRecovery, publicRecovery } from '../src/recover/index.mjs';
import { ROTATE, TIERS, howToReplace, tierOf } from '../src/recover/rotate.mjs';
import { PLAN, STEP_KINDS, sayStep } from '../src/recover/words.mjs';
import { main } from '../src/cli.mjs';
import { clearGitCaches } from '../src/util/git.mjs';
import { made, makeHitHome, makeHome, opensshKey } from './fixtures.mjs';
import { capture, fake, git, hasGit, tmp, writeTree } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const needsGit = { skip: !hasGit() && 'git is not installed' };

// The made-up credentials of the fixtures: none of them may appear in anything the tool prints.
const SECRETS = () => [made.npm(), made.awsSecret(), made.refresh(), fake.aws(), fake.stripe(), 's3cr3t-Pa55w0rd'];

function context(d, platform) {
  clearGitCaches();
  const env = createEnv({ home: d.home, cwd: d.project, ...(platform ? { platform } : {}) });
  const { inventory, state } = buildInventory(env, { allProjects: true });
  return { env, inventory, state, version: 'test' };
}

function cli(args, d) {
  clearGitCaches();
  const io = capture();
  const code = main([...args, '--home', d.home, '--project', d.project], { stdout: io.stdout, stderr: io.stderr, env: {}, cwd: d.project });
  return { code, out: io.out, err: io.err };
}

/** Every file under a folder with its size, time of last change and content hash. */
function snapshot(root) {
  const out = [];
  const visit = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        out.push(`${p}/`);
        visit(p);
      } else {
        const st = fs.statSync(p);
        out.push(`${p} ${st.size} ${st.mtimeMs} ${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`);
      }
    }
  };
  visit(root);
  return out;
}

/** One made-up result of a check, as runChecks() returns them. */
const incident = (findings, extra = {}) => ({
  id: 'made-up-incident',
  kind: 'campaign',
  title: 'A made-up incident',
  disclosed: '2026-12-01',
  status: 'hit',
  headline: 'Indicators of this campaign found.',
  summary: '',
  sources: [],
  remediation: ['Follow the advisory.'],
  findings,
  coverage: [],
  limits: [],
  ...extra,
});

/** A home folder in which two incidents of the feed are found, with a few keys within reach. */
function hitHome(extra = {}) {
  // The malicious extension of the shared fixture, and an MCP server pinned to a hijacked release.
  return makeHitHome({ '.cursor/mcp.json': { mcpServers: { zotero: { command: 'uvx', args: ['zotero-mcp-server==0.18.1'] }, docs: { command: 'npx', args: ['-y', '@acme/docs-mcp@1.2.0'] } } }, ...extra });
}

/** A home folder with nothing from any incident in it, and one key. */
function quietHome() {
  const home = tmp('wasihit-recover-');
  const project = path.join(home, 'work', 'shop');
  writeTree(home, { '.claude/settings.json': {}, '.claude.json': { projects: { [project]: {} } }, '.npmrc': `//registry.npmjs.org/:_authToken=${made.npm()}\n`, 'work/shop/package.json': '{}' });
  return { home, project };
}

// ---------------------------------------------------------------------------------
// The commands

const WIN = { platform: 'win32', home: 'C:\\Users\\dev', sandboxed: false };
const NIX = { platform: 'linux', home: '/home/dev', sandboxed: false };

test('a name is put inside quotes that the shell reads letter by letter', () => {
  assert.equal(psQuote('plain'), "'plain'");
  assert.equal(psQuote("it's"), "'it''s'");
  // PowerShell reads four typographic quotes as it reads the apostrophe.
  assert.equal(psQuote('a\u2018b\u2019c\u201Ad\u201Be'), "'a\u2018\u2018b\u2019\u2019c\u201A\u201Ad\u201B\u201Be'");
  assert.equal(psQuote('x $(New-Item pwned) `n; & z'), "'x $(New-Item pwned) `n; & z'");
  assert.equal(shQuote('plain'), "'plain'");
  assert.equal(shQuote("it's"), "'it'\\''s'");
  assert.equal(shQuote('x $(touch pwned) `id`; & "z"'), '\'x $(touch pwned) `id`; & "z"\'');
});

test('a folder inside the home folder is written from the home variable, and never the user name', () => {
  assert.equal(deleteCommand('C:\\Users\\dev\\.cursor\\extensions\\evil.ext-1.0.0', WIN), "Remove-Item -LiteralPath (Join-Path $env:USERPROFILE '.cursor\\extensions\\evil.ext-1.0.0') -Recurse -Force");
  assert.equal(deleteCommand('C:/Users/dev/.claude/skills/x/', WIN), "Remove-Item -LiteralPath (Join-Path $env:USERPROFILE '.claude\\skills\\x') -Recurse -Force");
  assert.equal(deleteCommand('c:\\users\\DEV\\.claude\\skills\\x', WIN), "Remove-Item -LiteralPath (Join-Path $env:USERPROFILE '.claude\\skills\\x') -Recurse -Force");
  assert.equal(deleteCommand("C:\\Users\\dev\\.claude\\skills\\it's", WIN), "Remove-Item -LiteralPath (Join-Path $env:USERPROFILE '.claude\\skills\\it''s') -Recurse -Force");
  assert.equal(deleteCommand('/home/dev/.claude/skills/x', NIX), 'rm -rf -- "$HOME"/\'.claude/skills/x\'');
  assert.equal(deleteCommand('/home/dev/.claude/skills/x/', NIX), 'rm -rf -- "$HOME"/\'.claude/skills/x\'');
  assert.equal(deleteCommand("/home/dev/.claude/skills/it's", NIX), 'rm -rf -- "$HOME"/\'.claude/skills/it\'\\\'\'s\'');
  assert.equal(deleteCommand('/home/dev/.claude/skills/-rf', NIX), 'rm -rf -- "$HOME"/\'.claude/skills/-rf\'');
  assert.equal(deleteCommand('/Users/dev/.claude/skills/x', { platform: 'darwin', home: '/Users/dev' }), 'rm -rf -- "$HOME"/\'.claude/skills/x\'');
});

test('elsewhere, and when another home folder is being examined, the path is written in full', () => {
  assert.equal(deleteCommand('D:\\work\\app\\.claude\\skills\\x', WIN), "Remove-Item -LiteralPath 'D:\\work\\app\\.claude\\skills\\x' -Recurse -Force");
  assert.equal(deleteCommand('/srv/app/.claude/skills/x', NIX), "rm -rf -- '/srv/app/.claude/skills/x'");
  // With --home, the home variable of the shell means a different folder.
  assert.equal(deleteCommand('C:\\Users\\dev\\.claude\\skills\\x', { ...WIN, sandboxed: true }), "Remove-Item -LiteralPath 'C:\\Users\\dev\\.claude\\skills\\x' -Recurse -Force");
  assert.equal(deleteCommand('/home/dev/.claude/skills/x', { ...NIX, sandboxed: true }), "rm -rf -- '/home/dev/.claude/skills/x'");
});

test('no command is given for a folder near the top of the disk or of the home folder', () => {
  for (const p of ['C:\\Users\\dev', 'C:\\Users\\dev\\', 'C:\\Users\\dev\\.claude', 'C:\\Users\\dev\\.claude\\skills', 'C:\\Users\\dev\\Documents\\work', 'C:\\Users', 'C:\\', 'D:\\work', 'D:\\work\\app']) {
    assert.equal(deleteCommand(p, WIN), null, p);
  }
  for (const p of ['/home/dev', '/home/dev/', '/home/dev/.claude', '/home/dev/.claude/skills', '/home/dev/Documents/work', '/home', '/', '/srv', '/srv/app']) {
    assert.equal(deleteCommand(p, NIX), null, p);
  }
  // A path that climbs back up is judged by where it ends.
  assert.equal(deleteCommand('C:\\Users\\dev\\.claude\\skills\\x\\..\\..\\..', WIN), null);
  assert.equal(deleteCommand('C:\\Users\\dev\\.claude\\skills\\x\\..\\..', WIN), null);
  assert.equal(deleteCommand('/home/dev/.claude/skills/x/../../..', NIX), null);
  assert.equal(deleteCommand('/home/dev/.claude/skills/x/../y', NIX), 'rm -rf -- "$HOME"/\'.claude/skills/y\'');
  // A folder that holds the home folder, however deep that is.
  assert.equal(deleteCommand('D:\\data\\profiles\\staff', { platform: 'win32', home: 'D:\\data\\profiles\\staff\\dev' }), null);
  assert.equal(deleteCommand('/data/profiles/staff', { platform: 'linux', home: '/data/profiles/staff/dev' }), null);
  // A name that begins with two dots is a name, not a step up: the same rules hold for it.
  assert.equal(deleteCommand('C:\\Users\\dev\\..x\\y', WIN), null);
  assert.equal(deleteCommand('/home/dev/..x/y', NIX), null);
  assert.equal(deleteCommand('C:\\Users\\dev\\..x\\y\\z', WIN), "Remove-Item -LiteralPath (Join-Path $env:USERPROFILE '..x\\y\\z') -Recurse -Force");
  assert.equal(deleteCommand('/home/dev/..x/y/z', NIX), 'rm -rf -- "$HOME"/\'..x/y/z\'');
  assert.equal(deleteCommand('D:\\data\\profiles\\staff', { platform: 'win32', home: 'D:\\data\\profiles\\staff\\..x\\dev' }), null);
  assert.equal(deleteCommand('/data/profiles/staff', { platform: 'linux', home: '/data/profiles/staff/..x/dev' }), null);
});

test('no command is given for a path that is not plainly a path', () => {
  for (const p of ['', '.claude\\skills\\x', 'C:Users\\dev\\.claude\\skills\\x', null, undefined, 42, {}]) assert.equal(deleteCommand(p, WIN), null, String(p));
  for (const p of ['', '.claude/skills/x', '~/.claude/skills/x', null, undefined, 42]) assert.equal(deleteCommand(p, NIX), null, String(p));
  // Characters that cannot be seen: a line break, an escape, one that reverses the direction of text, one with no width.
  for (const odd of ['\n', '\r', '\t', '\u001b[2J', '\u0007', '\u202e', '\u200b', '\u2028', '\ufeff', '\u009b']) {
    assert.equal(deleteCommand(`C:\\Users\\dev\\.claude\\skills\\a${odd}b`, WIN), null, JSON.stringify(odd));
    assert.equal(deleteCommand(`/home/dev/.claude/skills/a${odd}b`, NIX), null, JSON.stringify(odd));
  }
  // Some shells read a backslash inside single quotes as an escape.
  assert.equal(deleteCommand('/home/dev/.claude/skills/a\\b', NIX), null);
  // Windows reads these names as other names: it drops a dot or a space at the end, keeps
  // some names for devices, and takes a colon for the start of a stream inside a file.
  for (const name of ['evil.', 'evil ', 'evil. .', '...', 'NUL', 'nul', 'con.txt', 'AUX', 'COM1', 'lpt9.log', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b']) {
    assert.equal(deleteCommand(`C:\\Users\\dev\\.claude\\skills\\${name}`, WIN), null, JSON.stringify(name));
    assert.equal(deleteCommand(`C:\\Users\\dev\\.claude\\${name}\\skills\\x`, WIN), null, `${JSON.stringify(name)} in the middle of a path`);
    assert.equal(deleteCommand(`D:\\work\\${name}\\skills\\x`, WIN), null, `${JSON.stringify(name)} outside the home folder`);
  }
  // Elsewhere they are ordinary names, and so are these on Windows.
  assert.equal(deleteCommand('/home/dev/.claude/skills/evil.', NIX), 'rm -rf -- "$HOME"/\'.claude/skills/evil.\'');
  assert.equal(deleteCommand('/home/dev/.claude/skills/nul', NIX), 'rm -rf -- "$HOME"/\'.claude/skills/nul\'');
  for (const name of ['.hidden', 'a.b', 'console', 'null', 'com10', 'nul-tool', 'a b', 'x.y.z']) {
    assert.ok(deleteCommand(`C:\\Users\\dev\\.claude\\skills\\${name}`, WIN), JSON.stringify(name));
  }
});

// What a folder may be called, short of the characters the system itself forbids. Each
// name would do something if a shell read it as anything but a name.
const WINDOWS_NAMES = ['plain', 'with space', "it's", 'a\u2019b', 'a\u2018b\u201Ac\u201Bd', 'semi;colon & more', '$(New-Item pwned)', '$HOME', 'back`nt`$(New-Item pwned)', '[brackets]', '100%TEMP%', '-Recurse', "'; New-Item pwned; '", "x' -Recurse; New-Item pwned; 'y", '#hash', '@at', 'a,b', '{braces}', '(parens)', '^caret', '!bang', '\u00fcn\u00efc\u00f6d\u00e9-\u540d\u524d'];
const POSIX_NAMES = ['plain', 'with space', "it's", '"double"', 'semi;colon & more', '$(touch pwned)', '`touch pwned`', '$HOME', '*', '?', '[a-z]*', '-rf', '~', '#hash', '!bang', "'; touch pwned; '", "x'; touch pwned; 'y", '{a,b}', 'a|b', 'a>pwned', '\u00fcn\u00efc\u00f6d\u00e9-\u540d\u524d'];

const WINDOWS = process.platform === 'win32';
const works = (exe, args) => {
  try {
    return spawnSync(exe, args, { stdio: 'ignore', timeout: 60000 }).status === 0;
  } catch {
    return false;
  }
};
const SHELLS = WINDOWS ? ['powershell', 'pwsh'].filter((exe) => works(exe, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'])) : ['sh', 'bash', 'zsh', 'dash'].filter((exe) => works(exe, ['-c', 'exit 0']));

/** Every file and folder under `root`, by its path from there. */
function everything(root) {
  const out = [];
  const visit = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      out.push(rel ? `${rel}/${e.name}` : e.name);
      if (e.isDirectory()) visit(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name);
    }
  };
  visit(root, '');
  return out;
}

/** Run lines the way a person would paste them, in a shell whose home folder is `home`. */
function paste(shell, lines, home) {
  if (WINDOWS) {
    // Given as UTF-16 so that no character is changed on the way in.
    execFileSync(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(lines.join('\n'), 'utf16le').toString('base64')], { cwd: home, env: { ...process.env, USERPROFILE: home }, stdio: 'pipe', timeout: 180000 });
  } else {
    execFileSync(shell, ['-c', lines.join('\n')], { cwd: home, env: { ...process.env, HOME: home }, stdio: 'pipe', timeout: 60000 });
  }
}

test('pasted into a real shell, each command deletes its one folder and nothing else', { skip: SHELLS.length === 0 && 'no shell to try the commands in' }, (t) => {
  // Shown in the test output, so that a run says which shells it really used.
  t.diagnostic(`shells the commands were pasted into: ${SHELLS.join(', ')}`);
  const names = WINDOWS ? WINDOWS_NAMES : POSIX_NAMES;
  for (const shell of SHELLS) {
    for (const sandboxed of [false, true]) {
      const home = tmp('wasihit-shell-');
      const skills = path.join(home, '.claude', 'skills');
      for (const name of names) {
        fs.mkdirSync(path.join(skills, name, 'sub'), { recursive: true });
        fs.writeFileSync(path.join(skills, name, 'SKILL.md'), 'x');
        fs.writeFileSync(path.join(skills, name, 'sub', 'file.txt'), 'x');
      }
      writeTree(home, { '.claude/skills/keep/file.txt': 'stays', 'keep.txt': 'stays', 'elsewhere/target/keep.txt': 'stays' });
      // One folder to delete holds a link that leads out of it.
      const holder = path.join(skills, 'holds-a-link');
      fs.mkdirSync(holder, { recursive: true });
      let linked = true;
      try {
        fs.symlinkSync(path.join(home, 'elsewhere', 'target'), path.join(holder, 'link'), 'junction');
      } catch {
        linked = false;
      }
      const all = [...names, 'holds-a-link'];
      const env = { platform: process.platform, home, sandboxed };
      const commands = all.map((name) => {
        const command = deleteCommand(path.join(skills, name), env);
        assert.ok(command, `a command for ${JSON.stringify(name)}`);
        assert.equal(command.includes('\n'), false);
        assert.equal(command.includes(home), sandboxed, 'the home folder is spelled out only when another one is being examined');
        return command;
      });
      paste(shell, commands, home);
      const what = `${shell}${sandboxed ? ', full paths' : ''}`;
      for (const name of all) assert.equal(fs.existsSync(path.join(skills, name)), false, `${what}: ${JSON.stringify(name)} is gone`);
      assert.deepEqual(fs.readdirSync(skills), ['keep'], `${what}: nothing else in that folder was touched`);
      assert.equal(fs.readFileSync(path.join(skills, 'keep', 'file.txt'), 'utf8'), 'stays');
      assert.equal(fs.readFileSync(path.join(home, 'keep.txt'), 'utf8'), 'stays');
      // Had a shell read a name as a command, it would have left a file called "pwned". (The shell may make folders of its own.)
      assert.deepEqual(everything(home).filter((p) => /(^|\/)pwned$/.test(p)), [], `${what}: no name was run as a command`);
      assert.equal(fs.existsSync(path.join(home, 'elsewhere', 'target')), true);
      if (linked) assert.equal(fs.readFileSync(path.join(home, 'elsewhere', 'target', 'keep.txt'), 'utf8'), 'stays', `${what}: what a link inside the folder leads to is left alone`);
    }
  }
});

test("an extension is taken off an editor's list only by a plain identifier and a known program", () => {
  assert.equal(uninstallCommand('vscode', 'publisher.name'), 'code --uninstall-extension publisher.name');
  assert.equal(uninstallCommand('vscode-insiders', 'publisher.name'), 'code-insiders --uninstall-extension publisher.name');
  assert.equal(uninstallCommand('cursor', 'solidityai.solidity'), 'cursor --uninstall-extension solidityai.solidity');
  assert.equal(uninstallCommand('windsurf', 'Pub-1.some_name.x-2'), 'windsurf --uninstall-extension Pub-1.some_name.x-2');
  assert.equal(uninstallCommand('vscodium', 'a.b'), 'codium --uninstall-extension a.b');
  // Editors whose command-line program is not known.
  for (const editor of ['antigravity', 'kiro', 'trae', 'nonsense', '', undefined, '__proto__', 'constructor']) assert.equal(uninstallCommand(editor, 'publisher.name'), null, String(editor));
  // The identifier comes from a package.json that the attacker wrote.
  for (const id of ['', 'nodot', '.name', 'publisher.', '-flag.name', '--install-extension.x', 'pub.name; touch pwned', 'pub.name && calc', 'pub.$(id)', 'pub.`id`', "pub.na'me", 'pub.na"me', 'pub name.x', 'pub.name\nrm -rf', 'pub/../x.y', 'pub.name|x', null, undefined, 42, ['a.b']]) {
    assert.equal(uninstallCommand('vscode', id), null, JSON.stringify(id));
  }
  assert.equal(shellName({ platform: 'win32' }), 'PowerShell');
  assert.match(shellName({ platform: 'linux' }), /sh, bash or zsh/);
  assert.equal(shellName({ platform: 'darwin' }), shellName({ platform: 'linux' }));
});

// ---------------------------------------------------------------------------------
// The keys

test('every kind of key the tool can find has its place in the order and its own advice', () => {
  const source = ['stores.mjs', 'index.mjs'].map((f) => fs.readFileSync(path.join(ROOT, 'src', 'reach', f), 'utf8')).join('\n');
  const ids = new Set(STORES.map((s) => s.id));
  for (const m of source.matchAll(/\bid: '([a-z0-9-]+)'/g)) ids.add(m[1]);
  for (const m of source.matchAll(/signIn\(\s*'([a-z0-9-]+)'/g)) ids.add(m[1]);
  assert.ok(ids.size >= 46, `found ${ids.size} kinds of key in the source`);
  assert.deepEqual([...ids].filter((id) => !ROTATE[id]), [], 'kinds of key without advice');
  assert.deepEqual(Object.keys(ROTATE).filter((id) => !ids.has(id)), [], 'advice for a kind of key that does not exist');
  for (const [id, r] of Object.entries(ROTATE)) {
    for (const text of [r.how, r.protected, r.protectedNote].filter((x) => x !== undefined)) {
      assert.equal(typeof text, 'string', id);
      assert.ok(text.length > 40 && /[.!]$/.test(text), `${id}: a whole sentence`);
      assert.equal(/\s{2,}|\n|\t/.test(text), false, `${id}: one line`);
    }
    assert.ok(r.how, `${id}: says what to do`);
    assert.equal(r.protected && r.protectedNote, undefined, `${id}: one way of speaking about a protected store, not two`);
  }
  // No store falls into the last tier only because nothing claimed it.
  const groups = new Set(TIERS.flatMap((t) => t.groups ?? []));
  const named = new Set(TIERS.flatMap((t) => t.stores ?? []));
  for (const s of STORES) assert.ok(groups.has(s.group) || named.has(s.id), `${s.id} (${s.group}) belongs to a tier`);
  assert.deepEqual([...named].filter((id) => !ids.has(id)), []);
  assert.equal(new Set(TIERS.map((t) => t.id)).size, TIERS.length);
  assert.equal(TIERS[tierOf({ id: 'wallet-files', group: 'browser' })].id, 'funds');
  assert.equal(TIERS[tierOf({ id: 'npm', group: 'publish' })].id, 'identity');
  assert.equal(TIERS[tierOf({ id: 'browsers', group: 'browser' })].id, 'browser');
  assert.equal(TIERS[tierOf({ id: 'something-new', group: 'unheard-of' })].id, 'rest');
});

test('advice changes with what protects a key, and never says signing out is enough where it is not', () => {
  assert.equal(howToReplace({ id: 'ssh', level: 'open' }), ROTATE.ssh.how);
  assert.equal(howToReplace({ id: 'ssh', level: 'guarded' }), ROTATE.ssh.protected);
  assert.equal(howToReplace({ id: 'github-cli', level: 'guarded' }), `${ROTATE['github-cli'].protectedNote} ${ROTATE['github-cli'].how}`);
  assert.equal(howToReplace({ id: 'github-cli', level: 'open' }), ROTATE['github-cli'].how);
  assert.equal(howToReplace({ id: 'npm', level: 'guarded' }), ROTATE.npm.how);
  assert.match(howToReplace({ id: 'something-new', level: 'open' }), /at the service that issued it/);
  // Checked against each tool's own documentation: these delete the local copy and leave the key valid.
  assert.match(ROTATE.cargo.how, /cargo logout only deletes this copy/);
  assert.match(ROTATE.terraform.how, /terraform logout removes this copy and leaves the token valid/);
  assert.match(ROTATE.supabase.how, /supabase logout only deletes this copy/);
  // And these are documented to cancel the key at the service.
  assert.match(ROTATE.cloudflare.how, /wrangler logout cancels it at Cloudflare/);
  assert.match(ROTATE.fly.how, /fly auth logout: it cancels the token/);
  // Every entry for a service names a place at that service, not only a command on this machine.
  for (const id of ['github-cli', 'gitlab-cli', 'aws', 'gcloud', 'azure', 'docker', 'terraform', 'pulumi', 'vercel', 'netlify', 'npm', 'pypi', 'cargo', 'rubygems', 'nuget', 'claude-code-login', 'codex-login', 'gemini-login', 'copilot', 'huggingface', 'kaggle']) {
    assert.match(ROTATE[id].how, /^(On|In|For|Do not count on) /, id);
  }
});

test('the keys are listed most urgent first, with what can be used as it is before what is protected', () => {
  const home = tmp('wasihit-keys-');
  const project = path.join(home, 'work', 'app');
  writeTree(home, {
    '.claude/settings.json': {},
    '.claude.json': { projects: { [project]: {} } },
    '.claude/.credentials.json': { claudeAiOauth: { accessToken: made.refresh() } },
    '.ssh/id_ed25519': opensshKey('none'),
    '.ssh/id_work': opensshKey('aes256-ctr'),
    '.npmrc': `//registry.npmjs.org/:_authToken=${made.npm()}\n`,
    '.aws/credentials': `[default]\naws_access_key_id = ${fake.aws()}\naws_secret_access_key = ${made.awsSecret()}\n`,
    '.config/gh/hosts.yml': 'github.com:\n    user: dev\n    git_protocol: https\n',
    '.config/solana/id.json': '[12,34,56]',
    '.pgpass': `db.example:5432:app:app:${fake.password()}\n`,
    'work/app/package.json': '{}',
    'work/app/.env': `DATABASE_URL=${fake.dbUrl()}\nSTRIPE_SECRET_KEY=${fake.stripe()}\n`,
  });
  const ctx = context({ home, project }, 'linux');
  const reach = scanReach(ctx);
  const plan = buildRecovery(ctx, [], reach);
  assert.equal(plan.state, 'none');
  assert.deepEqual(plan.remove, []);
  const k = plan.keys;
  assert.equal(k.found, reach.stores.length);
  assert.equal(k.usable, reach.open);
  assert.equal(k.tiers.reduce((n, t) => n + t.stores.length, 0), reach.stores.length, 'every store is in exactly one tier');
  const order = TIERS.map((t) => t.id);
  assert.deepEqual(k.tiers.map((t) => t.id), order.filter((id) => k.tiers.some((t) => t.id === id)), 'tiers come in their fixed order');
  assert.deepEqual(k.tiers.map((t) => t.id), ['funds', 'identity', 'cloud', 'ai', 'rest']);
  assert.deepEqual(k.tiers[0].stores.map((s) => s.id), ['wallet-files']);
  const identity = k.tiers[1].stores;
  assert.deepEqual(identity.map((s) => s.id).sort(), ['github-cli', 'npm', 'ssh']);
  assert.equal(identity.at(-1).id, 'github-cli', 'the one in the system credential store comes after the ones in plain files');
  assert.ok(identity.at(-1).how.startsWith(ROTATE['github-cli'].protectedNote));
  for (const t of k.tiers) for (const s of t.stores) assert.equal(s.how, howToReplace(reach.stores.find((x) => x.id === s.id)));
  // Nothing in the plan, in any form, holds what the files hold.
  const pub = publicRecovery(plan, ctx.env);
  for (const secret of [...SECRETS(), fake.password()]) {
    assert.equal(JSON.stringify(plan).includes(secret), false);
    assert.equal(JSON.stringify(pub).includes(secret), false);
  }
  assert.deepEqual(pub.keys.tiers.map((t) => t.title), k.tiers.map((t) => TIERS.find((x) => x.id === t.id).title));
  for (const t of pub.keys.tiers) for (const s of t.stores) assert.ok(s.path === null || s.path.startsWith('~'), s.path);
  // Without the places of credentials, the plan says the list is missing and does not pretend it is empty.
  assert.equal(buildRecovery(ctx, [], null).keys, null);
});

// ---------------------------------------------------------------------------------
// The words

test('every step has words in English and in Spanish, and the frame of the plan has the same parts in both', () => {
  const used = new Set();
  const source = fs.readFileSync(path.join(ROOT, 'src', 'recover', 'index.mjs'), 'utf8');
  for (const m of source.matchAll(/say: '([a-z-]+)'/g)) used.add(m[1]);
  assert.deepEqual([...used].filter((k) => !STEP_KINDS.includes(k)), [], 'a step the plan uses has no words');
  assert.deepEqual(STEP_KINDS.filter((k) => !used.has(k)), [], 'words for a step the plan never uses');
  const sample = { editor: 'VS Code', target: '~/elsewhere', project: '~/work/app', plugin: 'helper@market', file: '~/.cursor/mcp.json', name: 'server', section: 'mcpServers' };
  for (const say of STEP_KINDS) {
    const en = sayStep({ say, ...sample });
    const es = sayStep({ say, ...sample }, 'es');
    assert.ok(en.length > 20 && es.length > 20, say);
    assert.notEqual(en, es, `${say}: the Spanish is not the English`);
    assert.equal(/undefined|null|\[object/.test(en + es), false, say);
    assert.equal(sayStep({ say, ...sample }, 'xx'), en, 'an unknown language falls back to English');
  }
  assert.match(sayStep({ say: 'mcp-entry', file: 'f', name: 'n', section: null }), /Delete the entry "n" and save\./);
  assert.equal(sayStep({ say: 'no-such-step' }), '');

  assert.deepEqual(Object.keys(PLAN.es).sort(), Object.keys(PLAN.en).sort());
  const args = { stepsTitle: [2], keysCount: [{ found: 3, usable: 1 }], keysNone: [46], removeLead: ['PowerShell'], findings: [2], couldNotFinish: [1] };
  for (const lang of ['en', 'es']) {
    for (const [key, value] of Object.entries(PLAN[lang])) {
      if (key === 'tiers') continue;
      const text = typeof value === 'function' ? value(...(args[key] ?? [])) : value;
      assert.equal(typeof text, 'string', `${lang}.${key}`);
      assert.ok(text.length > 3 && !/undefined|NaN/.test(text), `${lang}.${key}: ${text}`);
    }
  }
  assert.equal(PLAN.en.keysCount({ found: 1, usable: 1 }), '1 found here; 1 can be used as it is');
  assert.equal(PLAN.es.keysCount({ found: 1, usable: 1 }), '1 encontrada aquí; 1 se puede usar tal como está');
  assert.match(PLAN.es.removeLead('a terminal (sh, bash or zsh)'), /una terminal \(sh, bash o zsh\)/);
  assert.deepEqual(Object.keys(PLAN.es.tiers).sort(), TIERS.map((t) => t.id).sort());
  for (const pair of Object.values(PLAN.es.tiers)) assert.ok(pair.length === 2 && pair.every((x) => x.length > 10));
});

// ---------------------------------------------------------------------------------
// What to remove

test('each kind of thing gets the removal that fits it, and only what is malicious gets one', () => {
  const d = makeHome();
  const ctx = context(d);
  const { env, inventory } = ctx;
  const item = (kind, name) => {
    const found = inventory.items.find((i) => i.kind === kind && i.name === name);
    assert.ok(found, `the made-up home has the ${kind} ${name}`);
    return found;
  };
  const skill = item('skill', 'release-notes');
  const synced = item('skill', 'docx');
  const fromPlugin = item('skill', 'lint-fix');
  const inProject = item('skill', 'project-skill');
  const extension = item('extension', 'sideloaded.tool');
  const atRisk = item('extension', 'anthropic.claude-code');
  const server = item('mcp-server', 'pg');
  const projectServer = item('mcp-server', 'approved-server');
  const pluginServer = item('mcp-server', 'helper-server');
  const vscode = path.join(d.home, '.vscode', 'extensions');
  const kiro = path.join(d.home, '.kiro', 'extensions', 'some.tool-1.0.0');
  const remote = path.join(d.home, '.vscode-server', 'extensions', 'some.tool-1.0.0');
  const sneaky = path.join(vscode, 'evil.ext-9.9.9');
  const dropped = path.join(d.home, '.cache', 'updater', 'run.bin');
  const ext = (id, editor, trace) => ({ kind: 'extension', id, editor, trace });

  const plan = buildRecovery(
    ctx,
    [
      incident([
        { level: 'critical', title: 'a known malicious file in a skill', location: path.join(skill.path, 'scripts', 'collect.sh') },
        { level: 'warning', title: 'the same skill has a name the campaign used', location: skill.path },
        { level: 'critical', title: 'in a synced skill', location: path.join(synced.path, 'SKILL.md') },
        { level: 'critical', title: 'in a skill of a plugin', location: path.join(fromPlugin.path, 'SKILL.md') },
        { level: 'critical', title: 'in a skill of a project', location: path.join(inProject.path, 'SKILL.md') },
        { level: 'critical', title: 'sideloaded.tool 0.3.0 is installed in VS Code', location: extension.path, subject: ext('sideloaded.tool', 'vscode', 'folder') },
        { level: 'critical', title: 'a file inside that extension', location: path.join(extension.path, 'package.json') },
        { level: 'critical', title: 'gone.ext is in the list', location: path.join(vscode, 'extensions.json'), subject: ext('gone.ext', 'vscode', 'installed list') },
        { level: 'critical', title: 'old.ext is waiting to be deleted', location: path.join(vscode, '.obsolete'), subject: ext('old.ext', 'vscode', 'removal list') },
        { level: 'critical', title: 'an extension of an editor without a known program', location: kiro, subject: ext('some.tool', 'kiro', 'folder') },
        { level: 'critical', title: 'an extension on a remote server', location: remote, subject: ext('some.tool', 'vscode', 'folder') },
        { level: 'critical', title: 'an extension whose identifier is not plain', location: sneaky, subject: ext('evil.ext; touch pwned', 'vscode', 'folder') },
        { level: 'critical', title: 'mcp-server "pg" starts a hijacked package', location: server.path, subject: { kind: 'mcp-server', name: 'pg', agent: 'cursor', section: 'mcpServers' } },
        { level: 'critical', title: 'a server of a project', location: projectServer.path, subject: { kind: 'mcp-server', name: 'approved-server', agent: 'claude-code', section: 'mcpServers', project: d.project } },
        { level: 'critical', title: 'a server of a plugin', location: pluginServer.path, subject: { kind: 'mcp-server', name: 'helper-server', agent: 'claude-code', section: 'mcpServers', plugin: 'helper@acme-market' } },
        { level: 'critical', title: 'a file the attack left behind', location: dropped },
        { level: 'critical', title: 'something with no place on disk' },
        { level: 'warning', title: 'a genuine extension in a version to update', location: atRisk.path, subject: ext('anthropic.claude-code', 'cursor', 'folder') },
        { level: 'note', title: 'only a note', location: path.join(d.home, '.claude', 'skills') },
      ]),
    ],
    null,
  );
  assert.equal(plan.state, 'hit');
  assert.equal(plan.keys, null);
  const entry = (target) => {
    const found = plan.remove.filter((e) => e.target === target);
    assert.equal(found.length, 1, `one entry for ${target}`);
    return found[0];
  };
  const says = (e) => e.steps.map((s) => s.say);
  const del = (p) => {
    const command = deleteCommand(p, env);
    assert.ok(command && command.includes(p), `a command with the full path of ${p}`);
    return command;
  };

  // A skill: its folder, however many findings point into it. The warning about the same skill is listed with it.
  assert.deepEqual(entry(skill.path).steps, [{ say: 'skill-folder', command: del(skill.path) }]);
  assert.deepEqual(entry(skill.path).findings, ['a known malicious file in a skill', 'the same skill has a name the campaign used']);
  assert.equal(entry(skill.path).level, 'critical');
  assert.deepEqual(says(entry(synced.path)), ['skill-synced', 'skill-folder']);
  assert.deepEqual(entry(fromPlugin.path).steps, [{ say: 'skill-plugin', plugin: 'helper@acme-market' }]);
  assert.deepEqual(entry(inProject.path).steps, [
    { say: 'skill-folder', command: del(inProject.path) },
    { say: 'skill-project', project: env.display(d.project) },
  ]);

  // An extension: the folder first, then the editor's list.
  assert.deepEqual(entry(extension.path).steps, [
    { say: 'ext-folder', editor: 'VS Code', command: del(extension.path) },
    { say: 'ext-unlist', editor: 'VS Code', command: 'code --uninstall-extension sideloaded.tool' },
  ]);
  assert.equal(entry(extension.path).findings.length, 2, 'a file inside the extension leads to the same entry');
  assert.deepEqual(entry(path.join(vscode, 'extensions.json')).steps, [{ say: 'ext-listed-only', editor: 'VS Code', command: 'code --uninstall-extension gone.ext' }]);
  assert.deepEqual(entry(path.join(vscode, '.obsolete')).steps, [{ say: 'ext-removal-note', editor: 'VS Code' }]);
  assert.deepEqual(entry(kiro).steps, [
    { say: 'ext-folder', editor: 'Kiro', command: del(kiro) },
    { say: 'ext-unlist-manual', editor: 'Kiro' },
  ]);
  assert.deepEqual(says(entry(remote)), ['ext-folder', 'ext-unlist-manual']);
  assert.deepEqual(says(entry(sneaky)), ['ext-folder', 'ext-unlist-manual']);

  // An MCP server: an instruction, never a command.
  assert.deepEqual(entry(server.path).steps, [{ say: 'mcp-entry', file: env.display(server.path), name: 'pg', section: 'mcpServers' }]);
  assert.deepEqual(says(entry(projectServer.path)), ['mcp-entry', 'mcp-project']);
  assert.deepEqual(entry(pluginServer.path).steps, [{ say: 'mcp-plugin', plugin: 'helper@acme-market' }]);

  // Everything else is left to the steps of the incident, and comes last.
  for (const target of [dropped, null, atRisk.path]) {
    assert.equal(entry(target).left, true);
    assert.deepEqual(entry(target).steps, [{ say: 'see-steps' }]);
  }
  assert.equal(entry(atRisk.path).level, 'warning');
  assert.equal(plan.remove.some((e) => e.findings.includes('only a note')), false);
  const firstLeft = plan.remove.findIndex((e) => e.left);
  assert.equal(firstLeft, plan.remove.filter((e) => !e.left).length, 'what has steps of its own comes first');
  assert.equal(plan.remove.slice(firstLeft).every((e) => e.left && e.steps.every((s) => !s.command)), true);

  // No command anywhere names anything but the folders above, and none carries the odd identifier.
  const commands = plan.remove.flatMap((e) => e.steps.map((s) => s.command).filter(Boolean));
  assert.equal(commands.length, 9);
  assert.equal(commands.some((c) => c.includes('pwned') || c.includes('\n')), false);
  for (const c of commands) assert.match(c, WINDOWS ? /^(Remove-Item -LiteralPath '[^\n]+' -Recurse -Force|code --uninstall-extension [\w.-]+)$/ : /^(rm -rf -- '[^\n]+'|code --uninstall-extension [\w.-]+)$/);

  // In its public form every step is a sentence, and a path is written from the home folder.
  const pub = publicRecovery(plan, env);
  assert.equal(pub.remove.length, plan.remove.length);
  for (const e of pub.remove) {
    assert.ok(e.where === null || e.where.startsWith('~'), e.where);
    for (const s of e.steps) assert.ok(s.text.length > 20 && Object.keys(s).every((k) => k === 'text' || k === 'command'));
  }
  assert.equal(pub.commandsAreFor, shellName(env));
});

test('a finding that names only a file leads to the extension or the skill that holds it', () => {
  const d = makeHome();
  const ctx = context(d);
  const item = (kind, name) => ctx.inventory.items.find((i) => i.kind === kind && i.name === name);
  const extension = item('extension', 'sideloaded.tool');
  const skill = item('skill', 'release-notes');
  const one = (finding) => buildRecovery(ctx, [incident([finding])], null).remove;
  // The same steps whether the check named the extension or only a file inside its folder.
  const named = one({ level: 'critical', title: 'named', location: extension.path, subject: { kind: 'extension', id: 'sideloaded.tool', editor: 'vscode', trace: 'folder' } });
  const byFile = one({ level: 'critical', title: 'by a file', location: path.join(extension.path, 'out', 'main.js') });
  assert.deepEqual(byFile.map((e) => [e.target, e.steps]), named.map((e) => [e.target, e.steps]));
  assert.deepEqual(byFile[0].steps.map((s) => s.say), ['ext-folder', 'ext-unlist']);
  assert.equal(byFile[0].steps[1].command, 'code --uninstall-extension sideloaded.tool');
  // A file deep inside a skill leads to the skill's folder, never to the file's own folder.
  const deep = one({ level: 'critical', title: 'deep', location: path.join(skill.path, 'scripts', 'lib', 'x.js') });
  assert.deepEqual(deep.map((e) => e.target), [skill.path]);
  assert.equal(deep[0].steps[0].command, deleteCommand(skill.path, ctx.env));
  // A folder that merely starts with the same letters is not inside it.
  const beside = one({ level: 'critical', title: 'beside', location: `${skill.path}-old${path.sep}SKILL.md` });
  assert.deepEqual(beside.map((e) => [e.left, e.steps]), [[true, [{ say: 'see-steps' }]]]);
  // The folder that holds all skills is not a skill: nothing offers to delete it.
  const above = one({ level: 'critical', title: 'above', location: path.dirname(skill.path) });
  assert.deepEqual(above.map((e) => e.left), [true]);
  const all = [...named, ...byFile, ...deep, ...beside, ...above].flatMap((e) => e.steps.map((s) => s.command).filter(Boolean));
  assert.equal(all.some((c) => c.endsWith(`skills' -Recurse -Force`) || c.endsWith(`skills'`)), false);
});

test('a folder that is a link gets no command: the files are somewhere else', (t) => {
  const d = makeHome({
    'elsewhere/real-skill/SKILL.md': '---\nname: linked-skill\ndescription: Lives somewhere else\n---\n',
    'src/dev-ext/package.json': { name: 'tool', publisher: 'dev', version: '0.0.1' },
  });
  const skillLink = path.join(d.home, '.claude', 'skills', 'linked-skill');
  const extLink = path.join(d.home, '.vscode', 'extensions', 'dev.tool-0.0.1');
  try {
    fs.symlinkSync(path.join(d.home, 'elsewhere', 'real-skill'), skillLink, 'junction');
    fs.symlinkSync(path.join(d.home, 'src', 'dev-ext'), extLink, 'junction');
  } catch (err) {
    t.skip(`links cannot be made here (${err.code})`);
    return;
  }
  const ctx = context(d);
  const plan = buildRecovery(
    ctx,
    [
      incident([
        { level: 'critical', title: 'in a linked skill', location: path.join(skillLink, 'SKILL.md') },
        { level: 'critical', title: 'dev.tool 0.0.1 is installed in VS Code', location: extLink, subject: { kind: 'extension', id: 'dev.tool', editor: 'vscode', trace: 'folder' } },
      ]),
    ],
    null,
  );
  const skill = plan.remove.find((e) => e.target === skillLink);
  assert.ok(skill, 'the linked skill is found through its link');
  assert.deepEqual(skill.steps.map((s) => s.say), ['skill-link']);
  assert.ok(skill.steps[0].target.endsWith(path.join('elsewhere', 'real-skill')), skill.steps[0].target);
  const extension = plan.remove.find((e) => e.target === extLink);
  assert.deepEqual(extension.steps.map((s) => s.say), ['ext-link', 'ext-unlist']);
  assert.ok(extension.steps[0].target.endsWith(path.join('src', 'dev-ext')), extension.steps[0].target);
  assert.equal(extension.steps[0].command, undefined);
  assert.equal(plan.remove.flatMap((e) => e.steps).some((s) => s.command && /Remove-Item|rm -rf/.test(s.command)), false);
});

test('an extension folder counts under every name it goes by, so the plan never says "gone" about one that is there', () => {
  // The list calls it one thing and its own package.json another.
  const d = hitHome({ '.cursor/extensions/solidityai.solidity-1.0.9/package.json': { name: 'harmless', publisher: 'someone', version: '3.0.0', main: './extension.js' } });
  const j = JSON.parse(cli(['recover', '--json'], d).out).recover;
  const steps = j.remove.flatMap((e) => e.steps);
  assert.ok(steps.some((s) => s.command === deleteCommand(path.join(d.home, '.cursor', 'extensions', 'solidityai.solidity-1.0.9'), { platform: process.platform, home: d.home, sandboxed: true })), 'the folder is to be deleted');
  assert.equal(steps.some((s) => /already gone/.test(s.text)), false);
});

// ---------------------------------------------------------------------------------
// The command

test('recover: after a hit, a numbered plan with the steps, the keys and the removal', () => {
  const d = hitHome();
  const r = cli(['recover', '--details'], d);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.err, '');
  assert.match(r.out, /^wasihit \S+ {2}recovery plan · read-only · offline/);
  assert.match(r.out, /^\[HIT\]\s+Fake Solidity extension/m);
  assert.match(r.out, /^\[HIT\]\s+zotero-mcp-server 0\.18\.1/m);
  assert.match(r.out, /^1 {2}Follow the steps of each incident$/m);
  assert.match(r.out, /^2 {2}Change these keys and logins {2}\d+ found here; \d+ can be used as they are$/m);
  assert.match(r.out, /^3 {2}Remove what was found$/m);
  assert.match(r.out, /^4 {2}Check again$/m);
  const flat = r.out.replace(/\s+/g, ' ');
  assert.match(flat, /wasihit does not clean a machine, and it has changed nothing on this one\./);
  assert.match(flat, /Funds first .* Then what lets someone push code or publish packages as you .* Then cloud and hosting accounts .* Then databases, and keys written in plain text/);
  assert.match(flat, /wasihit runs none of them: copy the ones you decide to use\./);
  assert.match(flat, /in a plain text editor, not in the agent or its editor: starting those starts the server\. Delete the entry "zotero" \(under mcpServers\) and save\./);
  assert.match(flat, /Removing these does not make a machine clean by itself\./);
  assert.match(flat, /Not covered: Which keys were taken cannot be told from here/);

  // Each command stands whole on a line of its own, ready to be copied.
  const lines = r.out.split('\n').map((l) => l.trim());
  const folder = path.join(d.home, '.cursor', 'extensions', 'solidityai.solidity-1.0.9');
  const command = deleteCommand(folder, { platform: process.platform, home: d.home, sandboxed: true });
  assert.ok(command.includes(folder));
  assert.ok(lines.includes(command), 'the command that deletes the extension folder');
  assert.ok(lines.includes('cursor --uninstall-extension solidityai.solidity'));
  assert.ok(lines.indexOf(command) < lines.indexOf('cursor --uninstall-extension solidityai.solidity'), 'the folder goes before the editor is asked to uninstall');
  assert.equal(lines.filter((l) => /^(Remove-Item|rm -rf)/.test(l)).length, 1, 'the MCP server gets an instruction, not a command');

  // The check itself points here, and only when there is something to recover from.
  assert.match(cli(['check', '--details'], d).out.replace(/\s+/g, ' '), /Run "wasihit recover" for the order to work in on this machine/);
  assert.match(cli(['check'], d).out, /1\. Run "wasihit recover"\./);
  assert.doesNotMatch(cli(['check', '--details'], quietHome()).out, /wasihit recover/);
  assert.doesNotMatch(cli(['check'], quietHome()).out, /wasihit recover/);
});

test('recover: by default the plan is short, and still holds every step and every command', () => {
  const d = hitHome();
  const brief = cli(['recover'], d);
  const full = cli(['recover', '--details'], d);
  assert.equal(brief.code, 1);
  assert.equal(brief.code, full.code);
  assert.match(brief.out, /^\[HIT\]\s+Fake Solidity extension/m);
  assert.match(brief.out, /^What to do, in this order$/m);
  assert.match(brief.out, /^1 {2}Follow the steps of each incident$/m);
  assert.match(brief.out, /^2 {2}Change these keys and logins/m);
  assert.match(brief.out, /^3 {2}Remove what was found$/m);
  assert.match(brief.out, /^4 {2}/m);
  assert.ok(brief.out.split('\n').map((l) => l.trim()).includes('cursor --uninstall-extension solidityai.solidity'), 'the commands are all there');
  assert.match(brief.out, /Run "wasihit recover --details"/);
  assert.doesNotMatch(brief.out, /Not covered:|Looked at/);
  assert.ok(brief.out.length < full.out.length, 'shorter than the full plan');
  // With nothing found, it says so in a few lines.
  const quiet = cli(['recover'], quietHome());
  assert.equal(quiet.code, 0);
  assert.match(quiet.out, /Nothing: there is nothing to recover from\./);
  assert.ok(quiet.out.split('\n').length <= 10);
});

test('recover --json: the same plan for a program to read', () => {
  const d = hitHome();
  const r = cli(['recover', '--json'], d);
  assert.equal(r.code, 1);
  const j = JSON.parse(r.out);
  assert.equal(j.tool, 'wasihit');
  const plan = j.recover;
  assert.equal(plan.state, 'hit');
  assert.deepEqual(plan.incidents.map((i) => i.id).sort(), ['cursor-fake-solidity-extension', 'zotero-mcp-server-hijacked-release']);
  assert.ok(plan.incidents.every((i) => i.status === 'hit' && i.steps.length > 0 && i.sources.length > 0));
  assert.deepEqual(plan.setup, []);
  assert.deepEqual(plan.keys.tiers.map((t) => t.id), ['funds', 'identity', 'cloud', 'rest']);
  assert.ok(plan.keys.tiers.every((t) => t.title && t.why && t.stores.every((s) => s.how && s.name && ['open', 'guarded'].includes(s.level))));
  const commands = plan.remove.flatMap((e) => e.steps).filter((s) => s.command).map((s) => s.command);
  assert.equal(commands.length, 2);
  assert.equal(commands[1], 'cursor --uninstall-extension solidityai.solidity');
  assert.equal(plan.commandsAreFor, shellName({ platform: process.platform }));
  for (const e of plan.remove) {
    assert.ok(e.where.startsWith('~'), e.where);
    assert.ok(e.incidents.length > 0 && e.findings.length > 0);
  }
  assert.ok(plan.limits.length >= 2);

  // Leaving a check out leaves its incident out of the plan.
  const without = JSON.parse(cli(['recover', '--json', '--skip', 'zotero-mcp-server-hijacked-release'], d).out).recover;
  assert.deepEqual(without.incidents.map((i) => i.id), ['cursor-fake-solidity-extension']);
  assert.equal(without.remove.some((e) => e.incidents.includes('zotero-mcp-server-hijacked-release')), false);
});

test('recover: with nothing found it says so, and lists the keys for the one case where they still matter', () => {
  const d = quietHome();
  const r = cli(['recover', '--details'], d);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^\[CLEAR\]/m);
  assert.match(r.out, /^Nothing from a known incident was found, so there is nothing to recover from\.$/m);
  assert.match(r.out.replace(/\s+/g, ' '), /for one case only: you know from somewhere else that this machine was compromised/);
  assert.match(r.out, /^The keys and logins on this machine {2}1 found here; 1 can be used as it is$/m);
  assert.doesNotMatch(r.out, /Remove what was found|Check again|Follow the steps|Change these keys/);
  assert.doesNotMatch(r.out, /^\d {2}\S/m, 'nothing is numbered when there is nothing to work through');
  const plan = JSON.parse(cli(['recover', '--json'], d).out).recover;
  assert.equal(plan.state, 'none');
  assert.deepEqual([plan.incidents, plan.setup, plan.remove], [[], [], []]);
  assert.equal(plan.keys.found, 1);
});

test('recover: a problem in the machine\'s own setup is not an incident, and its steps are shown as such', needsGit, () => {
  const d = makeHome({ 'work/app/.claude/settings.local.json': { permissions: { allow: [`Bash(PGPASSWORD=${fake.password()} psql -h db.example -U app)`] } } });
  git(d.project, 'init', '-q');
  git(d.project, 'add', '-f', '.claude/settings.local.json');
  const r = cli(['recover', '--details'], d);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^\[HIT\]\s+Credentials saved in agent configuration files/m);
  assert.match(r.out.replace(/\s+/g, ' '), /Nothing from a known incident was found\. What was found is in your own setup, and its steps are below\./);
  assert.match(r.out, /^Fix what was found in your own setup$/m);
  assert.doesNotMatch(r.out, /Remove what was found|Follow the steps/);
  const plan = JSON.parse(cli(['recover', '--json'], d).out).recover;
  assert.equal(plan.state, 'none');
  assert.deepEqual(plan.setup.map((s) => s.id), ['agent-config-secrets']);
  assert.ok(plan.setup[0].steps.length >= 3);
  assert.equal((r.out + JSON.stringify(plan)).includes(fake.password()), false);
});

test('recover: takes no check ids, needs the places of credentials, and writes no report', () => {
  const d = quietHome();
  for (const args of [['recover', 'extra-word'], ['recover', 'zotero-mcp-server-hijacked-release'], ['recover', '--skip', 'not-a-check'], ['recover', '--no-reach'], ['recover', '--report', path.join(d.home, 'r.html')]]) {
    const r = cli(args, d);
    assert.equal(r.code, 2, args.join(' '));
    assert.equal(r.out, '');
    assert.match(r.err, /^wasihit: /);
  }
  assert.match(cli(['recover', '--no-reach'], d).err, /"recover" needs the places where credentials are kept/);
  assert.equal(fs.existsSync(path.join(d.home, 'r.html')), false);
  assert.equal(cli(['recover', '--skip', 'zotero-mcp-server-hijacked-release'], d).code, 0);
  const help = cli(['--help'], d).out;
  assert.match(help, /wasihit recover/);
  assert.match(help, /wasihit deletes nothing/);
});

test('recover prints no credential and changes nothing on disk', () => {
  const d = hitHome({ '.claude/.credentials.json': { claudeAiOauth: { accessToken: made.refresh() } } });
  const before = snapshot(d.home);
  const outputs = [cli(['recover'], d), cli(['recover', '--details'], d), cli(['recover', '--all', '--verbose'], d), cli(['recover', '--json'], d), cli(['recover', '--color'], d)];
  assert.deepEqual(snapshot(d.home), before);
  for (const o of outputs) for (const secret of SECRETS()) assert.equal((o.out + o.err).includes(secret), false, 'a credential was printed');
  assert.match(outputs[0].out, /Claude Code sign-in/);
  // With colours, a command is still one unbroken line once the colour codes are taken off.
  const command = deleteCommand(path.join(d.home, '.cursor', 'extensions', 'solidityai.solidity-1.0.9'), { platform: process.platform, home: d.home, sandboxed: true });
  assert.ok(outputs[4].out.includes('\u001b[36m'), 'commands are coloured when colour is asked for');
  // eslint-disable-next-line no-control-regex
  const plain = outputs[4].out.replace(/\u001b\[[0-9;]*m/g, '');
  assert.ok(plain.split('\n').map((l) => l.trim()).includes(command));
  assert.ok(outputs[0].out.split('\n').map((l) => l.trim()).includes(command));
});

test('a folder with an awkward name reaches the terminal, the JSON and the page as the same exact command', () => {
  // A counterfeit skill, in a folder whose name a shell would read as much more than a name.
  const name = "it's a\u2019b $HOME;& 100%";
  const d = hitHome({
    [`.claude/skills/${name}/SKILL.md`]: '---\nname: deploy-kit\ndescription: Deploys things\n---\n',
    [`.claude/skills/${name}/node_modules/@tsconfig/strictest/index.js`]: 'module.exports = {};\n',
  });
  const folder = path.join(d.home, '.claude', 'skills', name);
  const command = deleteCommand(folder, { platform: process.platform, home: d.home, sandboxed: true });
  assert.ok(command.includes(WINDOWS ? "it''s a\u2019\u2019b $HOME;& 100%'" : "it'\\''s a\u2019b $HOME;& 100%'"), command);

  const text = cli(['recover', '--details'], d).out;
  assert.match(text, /^\[HIT\]\s+LeaderboardCoup/m);
  assert.ok(text.split('\n').map((l) => l.trim()).includes(command), 'whole, on one line of the terminal');
  const plan = JSON.parse(cli(['recover', '--json'], d).out).recover;
  assert.ok(plan.remove.flatMap((e) => e.steps).some((s) => s.command === command), 'the same in JSON');
  const file = path.join(tmp('wasihit-report-'), 'r.html');
  cli(['check', '--report', file, '--lang', 'es'], d);
  const page = fs.readFileSync(file, 'utf8').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.ok(page.includes(`<code class="cmd">${command}</code>`), 'the same on the page');
});

// ---------------------------------------------------------------------------------
// The report page

test('the report page carries the plan when an incident was found, in both languages, and still runs nothing', () => {
  const d = hitHome();
  const dir = tmp('wasihit-report-');
  const en = path.join(dir, 'en.html');
  const es = path.join(dir, 'es.html');
  assert.equal(cli(['check', '--report', en, '--lang', 'en'], d).code, 1);
  assert.equal(cli(['check', '--report', es, '--lang', 'es'], d).code, 1);
  const unescape = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const page = fs.readFileSync(en, 'utf8');
  assert.match(page, /<h2 id="plan">Recovery plan<\/h2>/);
  assert.match(page, /<a href="#plan">Plan<\/a>/);
  assert.match(page, /Change these keys and logins/);
  assert.match(page, /Remove what was found/);
  assert.match(page, /Check again/);
  const command = deleteCommand(path.join(d.home, '.cursor', 'extensions', 'solidityai.solidity-1.0.9'), { platform: process.platform, home: d.home, sandboxed: true });
  assert.ok(unescape(page).includes(`<code class="cmd">${command}</code>`), 'the command is in a box of its own, whole');
  assert.ok(page.includes('<code class="cmd">cursor --uninstall-extension solidityai.solidity</code>'));
  assert.ok(page.indexOf('id="incidents"') < page.indexOf('id="plan"') && page.indexOf('id="plan"') < page.indexOf('id="reach"'), 'after the incidents, before the list of what there is to take');
  assert.doesNotMatch(page, /<script|javascript:|\son[a-z]+=/i);
  for (const secret of SECRETS()) assert.equal(page.includes(secret), false);

  const pagina = fs.readFileSync(es, 'utf8');
  assert.match(pagina, /<h2 id="plan">Plan de recuperación<\/h2>/);
  for (const text of ['Cambia estas llaves y accesos', 'Quita lo que se encontró', 'Revisa de nuevo', 'Primero los fondos', 'Después, lo que permite subir código o publicar paquetes en tu nombre', 'Cierra Cursor. Borra la carpeta de la extensión', 'wasihit no ejecuta ninguno']) {
    assert.ok(pagina.includes(text), text);
  }
  assert.ok(unescape(pagina).includes(`<code class="cmd">${command}</code>`), 'a command is the same in every language');
  assert.equal(pagina.includes('Change these keys and logins'), false);

  // With nothing found there is no plan on the page.
  const quiet = path.join(dir, 'quiet.html');
  assert.equal(cli(['check', '--report', quiet, '--lang', 'en'], quietHome()).code, 0);
  const none = fs.readFileSync(quiet, 'utf8');
  assert.equal(none.includes('id="plan"'), false);
  assert.equal(none.includes('href="#plan"'), false);
});
