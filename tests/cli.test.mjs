import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { main, VERSION, LIST_DATE, LIST_OLD_AFTER_DAYS, listAge } from '../src/cli.mjs';
import { clearGitCaches } from '../src/util/git.mjs';
import { makeHome } from './fixtures.mjs';
import { capture, fake, git, hasGit } from './helpers.mjs';

const needsGit = { skip: !hasGit() && 'git is not installed' };

function run(args, cwd) {
  clearGitCaches();
  const io = capture();
  const code = main(args, { stdout: io.stdout, stderr: io.stderr, env: {}, cwd });
  return { code, out: io.out, err: io.err };
}

const leaky = () => ({
  'work/app/.claude/settings.local.json': {
    permissions: { allow: ['Bash(npm test)', `Bash(curl -H "X-N8N-API-KEY: ${fake.n8n()}" https://n8n.example.internal/api/v1/workflows)`, `Bash(PGPASSWORD=${fake.password()} psql -h db.example -U app)`] },
  },
  'work/app/.mcp.json': { mcpServers: { gh: { command: 'npx', args: ['-y', '@acme/gh-mcp@1.0.0'], env: { GITHUB_TOKEN: fake.github() } } } },
  'work/app/CLAUDE.md': `Use ${fake.dbUrl()} for tests.\n`,
});
const SECRETS = () => [fake.n8n(), fake.password(), fake.github(), 's3cr3t-Pa55w0rd'];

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

test('--version and --help', () => {
  assert.deepEqual(run(['--version']), { code: 0, out: `${VERSION}\n`, err: '' });
  const help = run(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.out, /^wasihit \d+\.\d+\.\d+\n/);
  for (const word of ['scan', 'campaigns', '--json', '--project', '--home', 'Exit codes']) assert.ok(help.out.includes(word), `help mentions ${word}`);
  assert.equal(run(['help']).out, help.out);
});

test('a mistyped option or check name stops with exit code 2 and says why', () => {
  const bad = run(['--nonsense']);
  assert.equal(bad.code, 2);
  assert.equal(bad.out, '');
  assert.match(bad.err, /^wasihit: .*nonsense/);

  const d = makeHome();
  const unknown = run(['check', 'no-such-check', '--home', d.home, '--project', d.project]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /unknown check id: no-such-check/);
});

test('campaigns lists every check with a source that can be followed', () => {
  const text = run(['campaigns']);
  assert.equal(text.code, 0);
  assert.match(text.out, /Credentials saved in agent configuration files/);
  const list = JSON.parse(run(['campaigns', '--json']).out);
  assert.ok(list.length >= 1);
  for (const c of list) {
    assert.match(c.id, /^[a-z0-9-]+$/);
    assert.ok(c.title && c.summary);
    // An incident has the date it was reported. A standing check of the machine's own setup may have none.
    if (c.kind === 'campaign') assert.match(c.disclosed, /^\d{4}-\d{2}(-\d{2})?$/, `${c.id} has no date`);
    else assert.ok(c.disclosed === undefined || /^\d{4}-\d{2}(-\d{2})?$/.test(c.disclosed));
    assert.ok(c.sources.length >= 1, `${c.id} has no source`);
    for (const s of c.sources) assert.match(s.url, /^https:\/\//);
    assert.equal(c.run, undefined);
  }
});

test('scan prints the inventory and always exits 0', () => {
  const d = makeHome();
  const r = run(['scan', '--home', d.home, '--project', d.project]);
  assert.equal(r.code, 0);
  assert.equal(r.err, '');
  for (const line of ['Claude Code: on this machine', 'Cursor: on this machine', 'release-notes', 'helper@acme-market', 'anthropic.claude-code 2.1.300', 'approved-server', 'Summary']) {
    assert.ok(r.out.includes(line), `inventory shows "${line}"`);
  }
  assert.equal(r.out.includes(d.home), false, 'paths are shown from ~, without the user name');
  assert.equal(/\x1b\[/.test(r.out), false, 'no colour codes when output is not a terminal');
  assert.equal(/\x1b\[/.test(run(['scan', '--home', d.home, '--project', d.project, '--color']).out), true);
});

test('scan --json is complete, parseable and free of working data', () => {
  const d = makeHome();
  const r = run(['scan', '--json', '--home', d.home, '--project', d.project]);
  const json = JSON.parse(r.out);
  assert.equal(json.tool, 'wasihit');
  assert.equal(json.version, VERSION);
  assert.match(json.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(json.agents.map((a) => [a.id, a.found]), [['claude-code', true], ['cursor', true], ['codex', false], ['gemini-cli', false], ['claude-desktop', false], ['openclaw', false]]);
  assert.ok(json.items.length > 30);
  assert.equal(r.out.includes('_entries'), false);
  const skill = json.items.find((i) => i.kind === 'skill' && i.name === 'release-notes');
  assert.deepEqual(Object.keys(skill).sort(), ['agent', 'bytes', 'details', 'files', 'flags', 'kind', 'name', 'partial', 'path', 'scope', 'sha256']);
  assert.ok(Array.isArray(json.examined) && json.examined.length > 10);
});

test('scan lists places it looked, with --verbose', () => {
  const d = makeHome();
  const r = run(['scan', '--verbose', '--home', d.home, '--project', d.project]);
  assert.match(r.out, /Places examined/);
  assert.match(r.out, /found\s+Claude Code user settings: ~/);
  assert.match(r.out, /absent\s+Windsurf extensions: ~/);
});

test('check: nothing found means exit code 0 and a plain statement of what that means', () => {
  const d = makeHome({ 'work/app/.claude/settings.json': { permissions: { allow: ['Bash(npm run build)'] } } });
  const r = run(['--details', '--home', d.home, '--project', d.project]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\[CLEAR\]\s+Credentials saved in agent configuration files/);
  assert.match(r.out, /No sign of the \d+ known incidents?, and nothing at risk in the \d+ checks? of your own setup\./);
  assert.match(r.out, /It is not proof that a machine is clean\./);
  // Asked about incidents only, or about the setup only, the sentence says just that.
  const one = run(['check', 'postmark-mcp-email-backdoor', '--no-reach', '--home', d.home, '--project', d.project]);
  assert.match(one.out, /No sign of the 1 known incident checked\./);
  const own = run(['check', 'agent-config-secrets', '--no-reach', '--home', d.home, '--project', d.project]);
  assert.match(own.out, /Nothing at risk in the 1 check of your own setup\./);
});

test('check: by default the answer is short: what was found, what to do next, and how to see the rest', needsGit, () => {
  // Nothing wrong: one line for the incidents, one for the setup, nothing to do.
  const d = makeHome({ 'work/app/.claude/settings.json': { permissions: { allow: ['Bash(npm run build)'] } } });
  const clear = run(['--no-reach', '--home', d.home, '--project', d.project]);
  assert.equal(clear.code, 0, clear.out);
  assert.match(clear.out, /^\[CLEAR\]\s+No sign of the \d+ known incidents\.$/m);
  assert.match(clear.out, /^\[CLEAR\]\s+Nothing at risk in the \d+ checks of your own setup\.$/m);
  assert.match(clear.out, /^What to do next\n {2}Nothing\./m);
  assert.match(clear.out, /It is not proof that a machine is clean\./);
  assert.match(clear.out, /Run "wasihit --details" for every check/);
  assert.ok(clear.out.split('\n').length <= 12, 'a clear answer fits on a small screen');
  assert.doesNotMatch(clear.out, /Not covered:|Checked:/, 'what was examined is left to --details');

  // Something found: it is named, its steps are numbered, and the exit code is that of the full check.
  const l = makeHome(leaky());
  git(l.project, 'init', '-q');
  git(l.project, 'add', '-f', '.claude/settings.local.json');
  const base = ['--no-reach', '--home', l.home, '--project', l.project];
  const hit = run(base);
  assert.equal(hit.code, 1);
  assert.match(hit.out, /^\[HIT\]\s+Credentials saved in agent configuration files$/m);
  assert.match(hit.out, /^What to do next\n {2}1\. Change \(rotate\)/m);
  const full = run(['--details', ...base]);
  assert.equal(full.code, hit.code);
  assert.match(full.out, /Not covered:/);
  assert.ok(hit.out.length < full.out.length / 3, 'the short answer is much shorter than the full one');
  // Asking for particular checks, or for longer lists, is asking for the full answer.
  assert.match(run(['check', 'agent-config-secrets', ...base]).out, /Checked:/);
  assert.match(run(['--all', ...base]).out, /Checked:/);
});

test('check: a committed credential means exit code 1, a HIT, and steps to take', needsGit, () => {
  const d = makeHome(leaky());
  git(d.project, 'init', '-q');
  git(d.project, 'add', '-f', '.claude/settings.local.json');
  const r = run(['check', '--details', '--home', d.home, '--project', d.project]);
  assert.equal(r.code, 1);
  assert.match(r.out, /\[HIT\]\s+Credentials saved in agent configuration files/);
  assert.match(r.out, /!! 2 credentials in ~[\\/]work[\\/]app[\\/]\.claude[\\/]settings\.local\.json/);
  assert.match(r.out, /What to do\n\s+1\. Change \(rotate\)/);
  assert.match(r.out, /1 check found a problem that needs action now\./);

  const json = JSON.parse(run(['check', '--json', '--home', d.home, '--project', d.project]).out);
  const result = json.results.find((x) => x.id === 'agent-config-secrets');
  assert.equal(result.status, 'hit');
  assert.equal(result.findings.filter((f) => f.level === 'critical').length, 1);
  assert.ok(result.remediation.length >= 3);

  const only = run(['check', 'agent-config-secrets', '--json', '--home', d.home, '--project', d.project]);
  assert.deepEqual(JSON.parse(only.out).results.map((x) => x.id), ['agent-config-secrets']);
});

test('no output of any command ever contains a credential', needsGit, () => {
  const d = makeHome(leaky());
  git(d.project, 'init', '-q');
  git(d.project, 'add', '-f', '.');
  const base = ['--home', d.home, '--project', d.project];
  const outputs = [
    run(['check', '--details', ...base]),
    run(['check', ...base]),
    run(['check', '--all', '--verbose', ...base]),
    run(['check', '--json', ...base]),
    run(['scan', ...base]),
    run(['scan', '--all', '--verbose', ...base]),
    run(['scan', '--json', ...base]),
  ];
  for (const o of outputs) {
    for (const secret of SECRETS()) assert.equal((o.out + o.err).includes(secret), false, 'a credential was printed');
  }
  assert.ok(outputs[0].out.includes('…(28 characters)'), 'findings are described by kind and length instead');
});

test('a run changes nothing on disk', needsGit, () => {
  const d = makeHome(leaky());
  git(d.project, 'init', '-q');
  git(d.project, 'add', '-f', '.');
  const before = snapshot(d.home);
  const base = ['--home', d.home, '--project', d.project];
  run(['check', '--all', '--verbose', ...base]);
  run(['check', '--json', ...base]);
  run(['scan', '--all', '--verbose', ...base]);
  run(['scan', '--json', '--all-projects', ...base]);
  run(['campaigns']);
  assert.deepEqual(snapshot(d.home), before);
});

test('check looks at every project Claude Code has been used in; --current-only does not', needsGit, () => {
  const d = makeHome(leaky());
  git(d.project, 'init', '-q');
  git(d.project, 'add', '-f', '.claude/settings.local.json');
  // Run from somewhere else: the leaky project is found through Claude Code's history.
  const elsewhere = path.join(d.home, 'work');
  const all = run(['check', '--home', d.home, '--project', elsewhere]);
  assert.equal(all.code, 1);
  const current = run(['check', '--current-only', '--home', d.home, '--project', elsewhere]);
  assert.equal(current.code, 0);
});

test('a home folder with no agents at all is handled calmly', () => {
  const d = makeHome();
  const empty = path.join(d.home, 'work', 'app', 'src'); // any folder without agent config
  const r = run(['scan', '--home', empty, '--project', empty]);
  assert.equal(r.code, 0);
  assert.match(r.out, /Claude Code \(not found\), Cursor\/Grok Build \(not found\)/);
  assert.match(r.out, /0 items loaded/);
  assert.equal(run(['check', '--home', empty, '--project', empty]).code, 0);
});

test('--report writes one page, and nothing else on disk changes', needsGit, () => {
  const d = makeHome(leaky());
  git(d.project, 'init', '-q');
  git(d.project, 'add', '-f', '.');
  const out = fs.mkdtempSync(path.join(d.home, 'out-'));
  const before = snapshot(d.home);
  const file = path.join(out, 'report.html');
  const r = run(['check', '--home', d.home, '--project', d.project, '--report', file, '--lang', 'en']);
  assert.equal(r.code, 1);
  assert.match(r.err, /Report written to .*report\.html/);
  assert.deepEqual(snapshot(d.home).filter((l) => !before.includes(l)).map((l) => l.split(' ')[0]), [file]);

  const html = fs.readFileSync(file, 'utf8');
  assert.match(html, /^<!doctype html>\n<html lang="en">/);
  assert.match(html, /<meta name="generator" content="wasihit \d+\.\d+\.\d+">/);
  assert.match(html, /1 check found a problem that needs action now/);
  assert.match(html, /Credentials saved in agent configuration files/);
  assert.match(html, /What to do now/);
  assert.match(html, /Claude Code: on this machine/);
  assert.equal(html.includes(d.home), false, 'paths are shown from ~');
  for (const secret of SECRETS()) assert.equal(html.includes(secret), false, 'a credential is in the report');
  assert.equal(/<script|<link|<img|<iframe|\ssrc=|url\(/i.test(html), false, 'the page loads something');

  // Text that came from the machine is escaped, not trusted as markup.
  assert.equal(/<[a-z][^>]*\son[a-z]+=/i.test(html), false);

  // --json stays parseable on stdout while the page is written.
  const j = run(['check', '--json', '--home', d.home, '--project', d.project, '--report', file, '--lang', 'es']);
  assert.equal(JSON.parse(j.out).tool, 'wasihit');
  const es = fs.readFileSync(file, 'utf8');
  assert.match(es, /<html lang="es">/);
  assert.match(es, /1 comprobación encontró un problema que requiere actuar ahora/);
  assert.match(es, /Qué hacer ahora/);
});

test('--report: a clear machine, the language of the machine, and markup in names', () => {
  const d = makeHome({ '.cursor/mcp.json': { mcpServers: { '<img src=x onerror=alert(1)>': { command: 'node', args: ['s.js'] } } } });
  const file = path.join(d.home, 'r.html');
  const io = capture();
  clearGitCaches();
  const code = main(['--home', d.home, '--project', d.project, '--report', file], { stdout: io.stdout, stderr: io.stderr, env: {}, locale: 'es-CO' });
  assert.equal(code, 0, io.err);
  const html = fs.readFileSync(file, 'utf8');
  assert.match(html, /<html lang="es">/);
  assert.match(html, /Sin señales de los \d+ incidentes conocidos/);
  assert.match(html, /class="banner is-clear"/);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal(html.includes('<img'), false);
});

test('--report refuses anything that is not a new .html file or an earlier report', () => {
  const d = makeHome();
  const base = ['--home', d.home, '--project', d.project, '--lang', 'en'];
  const notes = path.join(d.home, 'notes.html');
  fs.writeFileSync(notes, '<p>my own page</p>');

  const cases = [
    [['--report', path.join(d.home, 'report.txt')], /must end in \.html/],
    [['--report', path.join(d.home, 'no-such-folder', 'r.html')], /does not exist/],
    [['--report', notes], /already exists and is not a wasihit report/],
    [['--report', path.join(d.home, 'r.html'), '--lang', 'fr'], /--lang must be one of: en, es/],
  ];
  for (const [args, why] of cases) {
    const r = run([...base, ...args]);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.err, why);
  }
  assert.equal(fs.readFileSync(notes, 'utf8'), '<p>my own page</p>');
  assert.equal(fs.existsSync(path.join(d.home, 'report.txt')), false);
  assert.equal(fs.existsSync(path.join(d.home, 'no-such-folder')), false);

  const scan = run(['scan', ...base, '--report', path.join(d.home, 'r.html')]);
  assert.equal(scan.code, 2);
  assert.match(scan.err, /--report goes with the check/);

  // An earlier report is replaced.
  const again = path.join(d.home, 'again.html');
  assert.equal(run([...base, '--report', again]).code, 0);
  assert.equal(run([...base, '--report', again]).code, 0);
});

// What a terminal acts on instead of showing: control characters (an escape sequence starts
// with one) and the characters that change the direction of text. A line break is the one
// control character the tool itself writes.
// eslint-disable-next-line no-control-regex
const ACTS_ON_A_TERMINAL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2028\u2029\u2066-\u2069\ufeff]/;

test('a name read from a file cannot act on the terminal, pass for a line of the report, or get lost in JSON', () => {
  const ESC = String.fromCharCode(27);
  // Clear the screen, go up a line, return to the start of it, a line that looks like a verdict,
  // text that reads backwards, and the one-character form of an escape sequence.
  const name = `evil${ESC}[2J${ESC}[1A\r[CLEAR] nothing here\nNo sign of anything\u202Etxt.exe\u009b31m\u200b`;
  const d = makeHome({ '.cursor/mcp.json': { mcpServers: { [name]: { command: 'uvx', args: ['zotero-mcp-server==0.18.1'] } } } });
  const base = ['--home', d.home, '--project', d.project];

  for (const args of [['check'], ['check', '--all', '--verbose'], ['scan', '--all'], ['scan', '--all', '--verbose'], ['recover'], ['reach'], ['guard']]) {
    const r = run([...args, ...base]);
    assert.equal(ACTS_ON_A_TERMINAL.test(r.out + r.err), false, `${args.join(' ')}: nothing in the output acts on a terminal`);
    const lines = r.out.split('\n');
    assert.equal(lines.some((l) => l.startsWith('[CLEAR] nothing here') || l.startsWith('No sign of anything')), false, `${args.join(' ')}: the name does not start a line of its own`);
  }
  // The finding is still there, with the name on one line and a mark where something could not be shown.
  const check = run(['check', '--details', ...base]);
  assert.equal(check.code, 1);
  const finding = check.out.split('\n').find((l) => l.includes('starts zotero-mcp-server 0.18.1'));
  assert.ok(finding, check.out);
  assert.ok(finding.includes('evil\uFFFD[2J\uFFFD[1A [CLEAR] nothing here No sign of anything\uFFFDtxt.exe\uFFFD31m\uFFFD'), finding);

  // With colours on, the only escape sequences are the tool's own colours.
  const coloured = run(['check', '--details', '--color', ...base]).out;
  // eslint-disable-next-line no-control-regex
  const codes = coloured.match(/\u001b\[[0-9;]*m/g) ?? [];
  assert.ok(codes.length > 10, 'the tool still colours its output');
  // eslint-disable-next-line no-control-regex
  assert.equal(ACTS_ON_A_TERMINAL.test(coloured.replace(/\u001b\[[0-9;]*m/g, '')), false);
  assert.equal(coloured.includes(`${ESC}[2J`) || coloured.includes(`${ESC}[1A`), false);
  // A name cannot use the tool's colours either: the markers that stand for them carry a key made for this run.
  assert.equal(codes.includes(`${ESC}[8m`), false);

  // JSON keeps the name exactly, and is itself safe to print.
  for (const args of [['scan', '--json'], ['check', '--json'], ['recover', '--json'], ['reach', '--json']]) {
    const r = run([...args, ...base]);
    assert.equal(ACTS_ON_A_TERMINAL.test(r.out), false, `${args.join(' ')}: nothing in the JSON text acts on a terminal`);
    assert.doesNotThrow(() => JSON.parse(r.out));
  }
  const items = JSON.parse(run(['scan', '--json', ...base]).out).items;
  assert.ok(items.some((i) => i.kind === 'mcp-server' && i.name === name), 'the name read back from JSON is the name in the file');

  // The page written by --report shows a mark as well.
  const page = path.join(d.home, 'r.html');
  assert.equal(run(['check', '--report', page, '--lang', 'en', ...base]).code, 1);
  // eslint-disable-next-line no-control-regex
  assert.equal(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2028\u2029\u2066-\u2069\ufeff]/.test(fs.readFileSync(page, 'utf8')), false);
});

test('list age: the day the list was written is on record, and is not before the newest incident in it', () => {
  assert.match(LIST_DATE ?? '', /^\d{4}-\d{2}-\d{2}$/, 'package.json needs "listDate"');
  const dir = path.join(import.meta.dirname, '..', 'feed', 'campaigns');
  const newest = fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).disclosed).sort().at(-1);
  assert.ok(LIST_DATE >= newest, `listDate ${LIST_DATE} is before the incident reported ${newest}`);
});

test('list age: counted in whole days, old only after the limit, and never from a clock set in the past', () => {
  const at = (days) => new Date(Date.parse('2026-12-31T00:00:00Z') + days * 86400000 + 3600000);
  assert.deepEqual(listAge(at(0), '2026-12-31'), { date: '2026-12-31', days: 0, old: false });
  assert.equal(listAge(at(LIST_OLD_AFTER_DAYS), '2026-12-31').old, false);
  assert.equal(listAge(at(LIST_OLD_AFTER_DAYS + 1), '2026-12-31').old, true);
  assert.equal(listAge(at(-400), '2026-12-31').old, false);
  assert.equal(listAge(new Date(), null), null);
});

test('list age: an old list is said at the top of the answer and is the first thing to do; a recent one is not mentioned', () => {
  const d = makeHome();
  const at = (days) => new Date(Date.parse(`${LIST_DATE}T00:00:00Z`) + days * 86400000);
  const runAt = (args, now) => {
    clearGitCaches();
    const io = capture();
    const code = main([...args, '--home', d.home, '--project', d.project, '--no-color'], { stdout: io.stdout, stderr: io.stderr, env: {}, now });
    return { code, out: io.out };
  };
  const fresh = runAt([], at(3));
  assert.doesNotMatch(fresh.out, /This list of attacks|wasihit@latest/);

  const old = runAt([], at(45));
  assert.equal(old.code, fresh.code, 'an old list does not change the exit code');
  assert.match(old.out, /\[NOTE\]\s+This list of attacks is from \d+ \w{3} \d{4}, 45 days ago\./);
  assert.match(old.out, /What to do next\n  1\. Run "npx wasihit@latest"/);
  assert.doesNotMatch(old.out, /Nothing\. Run "wasihit" again/);

  for (const args of [['--details'], ['recover'], ['recover', '--details']]) assert.match(runAt(args, at(45)).out, /This list of attacks is from/, args.join(' '));
  for (const args of [['reach'], ['scan']]) assert.doesNotMatch(runAt(args, at(45)).out, /This list of attacks/, args.join(' '));

  assert.equal(JSON.parse(runAt(['--json'], at(45)).out).listDate, LIST_DATE);
});
