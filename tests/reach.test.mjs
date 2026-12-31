// Reach: what a program started by a coding agent could read. The rule these tests guard
// hardest is the tool's own: it may count what is in a credential file, never show it.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createEnv } from '../src/env.mjs';
import { buildInventory } from '../src/inventory/index.mjs';
import { countRunners } from '../src/inventory/summary.mjs';
import { publicReach, reachSummary, scanReach } from '../src/reach/index.mjs';
import { STORES, privateKeyState } from '../src/reach/stores.mjs';
import { main } from '../src/cli.mjs';
import { clearGitCaches } from '../src/util/git.mjs';
import { makeHome } from './fixtures.mjs';
import { capture, fake, tmp, writeTree } from './helpers.mjs';

// Key files and tokens are put together at run time, so that nothing in this repository
// looks like a credential to a secret scanner (this tool's own included).
const keyLine = (kind, end = false) => `-----${end ? 'END' : 'BEGIN'} ${kind}PRIVATE ${'KEY'}-----`;
function opensshKey(cipher) {
  const str = (s) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(Buffer.byteLength(s));
    return Buffer.concat([len, Buffer.from(s)]);
  };
  const body = Buffer.concat([Buffer.from('openssh-key-v1\0'), str(cipher), str(cipher === 'none' ? 'none' : 'bcrypt'), Buffer.alloc(60, 7)]);
  return `${keyLine('OPENSSH ')}\n${body.toString('base64').match(/.{1,70}/g).join('\n')}\n${keyLine('OPENSSH ', true)}\n`;
}
const pemKey = (encrypted) => `${keyLine('RSA ')}\n${encrypted ? 'Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n' : ''}${'Q'.repeat(64)}\n${keyLine('RSA ', true)}\n`;

const made = {
  npm: () => `npm_${'k9Zx'.repeat(9)}`,
  awsSecret: () => `wJalr${'XUtnFEMI'.repeat(4)}key`,
  session: () => `FwoGZX${'IvYXdz'.repeat(8)}`,
  cluster: () => `kube-${'t0k3n'.repeat(6)}`,
  refresh: () => `1//0${'gRefr3sh'.repeat(5)}`,
  apiToken: () => `abcd1234${'efgh5678'}ijkl`,
};
const SECRETS = () => [made.npm(), made.awsSecret(), made.session(), made.cluster(), made.refresh(), made.apiToken(), fake.aws(), fake.github(), fake.password(), fake.anthropic(), fake.stripe(), 's3cr3t-Pa55w0rd'];

/** A home folder that holds a bit of every kind of credential store, and one project. */
function loaded(extra = {}) {
  const home = tmp('wasihit-reach-');
  const project = path.join(home, 'work', 'app');
  writeTree(home, {
    '.claude/settings.json': {},
    '.claude.json': { projects: { [project]: {} } },
    '.claude/.credentials.json': { claudeAiOauth: { accessToken: made.refresh() } },
    '.ssh/id_ed25519': opensshKey('none'),
    '.ssh/id_work': opensshKey('aes256-ctr'),
    '.ssh/legacy.pem': pemKey(false),
    '.ssh/id_ed25519.pub': 'ssh-ed25519 AAAAC3Nza test@example\n',
    '.ssh/known_hosts': 'github.com ssh-ed25519 AAAAC3Nza\n',
    '.ssh/config': 'Host *\n  AddKeysToAgent yes\n',
    '.aws/credentials': `[default]\naws_access_key_id = ${fake.aws()}\naws_secret_access_key = ${made.awsSecret()}\n\n[session]\naws_access_key_id = ${fake.aws()}\naws_secret_access_key = ${made.awsSecret()}\naws_session_token = ${made.session()}\n`,
    '.npmrc': `registry=https://registry.npmjs.org/\n//registry.npmjs.org/:_authToken=${made.npm()}\n//npm.example/:_authToken=\${NPM_TOKEN}\n`,
    '.kube/config': `apiVersion: v1\nclusters:\n- cluster:\n    server: https://k8s.example\n  name: prod\nusers:\n- name: admin\n  user:\n    token: ${made.cluster()}\n`,
    '.docker/config.json': { auths: { 'ghcr.io': {} }, credsStore: 'desktop' },
    '.config/configstore/firebase-tools.json': { tokens: { refresh_token: made.refresh() }, additionalAccounts: [{ user: { email: 'second@example.com' }, tokens: { refresh_token: made.refresh() } }] },
    '.bash_history': `ls -la\nexport GITHUB_TOKEN=${fake.github()}\ncurl -u admin:${fake.password()} https://api.example/v1\ngit status\n`,
    '.zshrc': `export PATH=$HOME/bin:$PATH\nexport ANTHROPIC_API_KEY=${fake.anthropic()}\n`,
    '.pgpass': `# host:port:database:user:password\ndb.example:5432:app:app:${fake.password()}\n`,
    '.config/solana/id.json': '[12,34,56]',
    'work/app/README.md': 'x',
    'work/app/.env': `PORT=3000\nDATABASE_URL=${fake.dbUrl()}\nSTRIPE_SECRET_KEY=${fake.stripe()}\nDEBUG=true\n`,
    'work/app/.env.local': `API_TOKEN=${made.apiToken()}\n`,
    'work/app/.env.example': 'STRIPE_SECRET_KEY=your-key-here\nAPI_TOKEN=\n',
    ...extra,
  });
  return { home, project };
}

function scan(t, platform = 'linux') {
  clearGitCaches();
  const env = createEnv({ home: t.home, cwd: t.project, platform });
  const { inventory, state } = buildInventory(env, { allProjects: true });
  return { env, inventory, reach: scanReach({ env, inventory, state }) };
}

function cli(args, t) {
  clearGitCaches();
  const io = capture();
  const code = main([...args, '--home', t.home, '--project', t.project], { stdout: io.stdout, stderr: io.stderr, env: {}, cwd: t.project });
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

const byId = (reach) => Object.fromEntries(reach.stores.map((s) => [s.id, s]));

test('a private key file says from its first bytes whether it has a passphrase', () => {
  assert.equal(privateKeyState(opensshKey('none')), 'open');
  assert.equal(privateKeyState(opensshKey('aes256-ctr')), 'guarded');
  assert.equal(privateKeyState(opensshKey('chacha20-poly1305@openssh.com')), 'guarded');
  assert.equal(privateKeyState(pemKey(false)), 'open');
  assert.equal(privateKeyState(pemKey(true)), 'guarded');
  assert.equal(privateKeyState(`${keyLine('')}\nMIIEvQ\n`), 'open');
  assert.equal(privateKeyState(`${keyLine('ENCRYPTED ')}\nMIIFHD\n`), 'guarded');
  assert.equal(privateKeyState('PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: x\n'), 'open');
  assert.equal(privateKeyState('PuTTY-User-Key-File-2: ssh-rsa\r\nEncryption: aes256-cbc\r\nComment: x\r\n'), 'guarded');
  // Not keys, or too damaged to say: left out, never reported as protected.
  assert.equal(privateKeyState('ssh-ed25519 AAAAC3Nza test@example\n'), null);
  assert.equal(privateKeyState(`${keyLine('OPENSSH ')}\nb3Blbn\n`), null);
  assert.equal(privateKeyState(null), null);
});

test('finds each store, says how exposed it is, and counts instead of quoting', () => {
  const { reach } = scan(loaded());
  const s = byId(reach);
  assert.deepEqual(
    Object.keys(s).sort(),
    ['aws', 'claude-code-login', 'docker', 'dotenv', 'firebase', 'kubernetes', 'npm', 'pgpass', 'shell-history', 'shell-profiles', 'ssh', 'wallet-files'].sort(),
  );

  assert.equal(s.ssh.level, 'open');
  assert.equal(s.ssh.what, '2 private keys without a passphrase (id_ed25519, legacy.pem); 1 more protected by a passphrase');
  assert.equal(s.aws.what, '1 profile with long-lived access keys; 1 profile with temporary keys');
  assert.equal(s.npm.what, '1 registry token', 'a token given as ${NPM_TOKEN} is a reference, not a token');
  assert.equal(s.kubernetes.what, '1 cluster; 1 credential written in the file');
  assert.equal(s.firebase.what, 'signed in with 2 Google accounts: a refresh token for each, which does not expire by itself');
  assert.equal(s.pgpass.what, '1 database login with the password in plain text');
  assert.equal(s['shell-history'].what, '2 credentials typed or pasted on a command line (2 distinct), still in your shell history');
  assert.equal(s['shell-profiles'].what, '1 credential written in the files your shell loads at every start');
  assert.equal(s.dotenv.what, '3 credentials in 2 .env files across 1 project folder', 'the example file and the values that are not credentials are left out');
  assert.equal(s['wallet-files'].level, 'open');

  // A store that is already where it should be is listed as protected, with advice that fits.
  assert.equal(s.docker.level, 'guarded');
  assert.match(s.docker.fix, /^Nothing to move/);

  assert.equal(reach.open, 11);
  assert.equal(reach.guarded, 1);
  assert.equal(reach.places, STORES.length + 10);
  for (const store of reach.stores) {
    assert.ok(store.can && store.fix && store.what, `${store.id} says what it is, what it allows and what to do`);
    assert.ok(['open', 'guarded'].includes(store.level));
  }
});

test('no credential ever leaves the scan: not in the result, the terminal, the JSON or the page', () => {
  const t = loaded();
  const { reach, env } = scan(t);
  const outputs = {
    result: JSON.stringify(reach),
    public: JSON.stringify(publicReach(reach, env)),
    'reach text': cli(['reach', '--all'], t).out,
    'reach json': cli(['reach', '--json'], t).out,
    'check text': cli(['check'], t).out,
    'check json': cli(['check', '--json'], t).out,
  };
  const page = path.join(tmp('wasihit-out-'), 'report.html');
  assert.equal(cli(['check', '--report', page], t).code, 0);
  outputs.page = fs.readFileSync(page, 'utf8');

  for (const [where, text] of Object.entries(outputs)) {
    for (const secret of SECRETS()) assert.equal(text.includes(secret), false, `a credential appears in the ${where}`);
  }
  for (const where of ['reach text', 'check text', 'page', 'public']) assert.equal(outputs[where].includes(t.home), false, `the home folder path appears in the ${where}`);
  assert.match(outputs.page, /<h2 id="reach">/);
  assert.match(outputs.page, /2 private keys without a passphrase/);
});

test('reach: by default the list is short: how many keys, and one thing to do for each', () => {
  const t = loaded();
  const brief = cli(['reach'], t);
  const full = cli(['reach', '--details'], t);
  assert.equal(brief.code, 0);
  assert.match(brief.out, /^\[NOTE\]\s+\d+ keys and logins can be used as they are\.$/m);
  assert.match(brief.out, /^What to do next\n {2}1\. /m);
  assert.match(brief.out, /^ {2}\d+\. SSH keys: /m);
  assert.match(brief.out, /Run "wasihit reach --details"/);
  assert.doesNotMatch(brief.out, /Not covered:|It could:|Looked at/);
  assert.ok(brief.out.length < full.out.length / 2, 'much shorter than the full list');
  for (const secret of SECRETS()) assert.equal(brief.out.includes(secret), false, 'a credential was printed');
  // Nothing to take: nothing to do.
  const home = tmp('wasihit-reach-brief-');
  const project = path.join(home, 'work', 'app');
  writeTree(home, { 'work/app/README.md': 'x' });
  const empty = cli(['reach'], { home, project });
  assert.match(empty.out, /^\[CLEAR\]\s+Nothing to take in the usual places\.$/m);
  assert.match(empty.out, /^What to do next\n {2}Nothing\./m);
});

test('the reach command lists the stores with what to do, changes nothing and always exits 0', () => {
  const t = loaded();
  const before = snapshot(t.home);
  const r = cli(['reach', '--details'], t);
  assert.equal(r.code, 0);
  assert.equal(r.err, '');
  assert.deepEqual(snapshot(t.home), before, 'nothing was created, changed or deleted');
  for (const line of ['Who could take something', 'What it could take', 'SSH keys', 'Package publishing', 'It could: log in to every server', 'To do: Give each key a passphrase: ssh-keygen -p -f <key file>.', 'Bottom line', 'Not covered:']) {
    assert.ok(r.out.includes(line), `shows "${line}"`);
  }
  // Long sentences are wrapped to the width of a terminal.
  const flat = r.out.replace(/\s+/g, ' ');
  assert.match(flat, /\d+ of these can be used as they are; 1 more is protected/);
  assert.match(flat, /nothing was copied, and no key or password is shown above/);

  const json = JSON.parse(cli(['reach', '--json'], t).out);
  assert.equal(json.tool, 'wasihit');
  assert.ok(json.reach.stores.every((s) => s.path === null || s.path.startsWith('~')), 'paths are written from ~');
  assert.equal(cli(['reach', 'extra-word'], t).code, 2);
});

test('the check ends with what there is to take, unless asked not to look', () => {
  const t = loaded();
  const r = cli(['check', '--details'], t);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^Reach\s+Your agents and editors start no program of their own here\.$/m);
  assert.match(r.out, /Keys such a program could use without any further step: SSH keys, /);
  assert.match(r.out, /Run "wasihit reach" for the list and what to do about each\./);

  // The short answer counts the keys and sends the reader to the list.
  const brief = cli(['check'], t);
  assert.match(brief.out, /^\[NOTE\]\s+\d+ keys and logins could be used as they are by a program your agents start\.$/m);
  assert.match(brief.out, /\d\. Run "wasihit reach"\. It lists each key and how to protect it\./);
  assert.doesNotMatch(cli(['check', '--no-reach'], t).out, /wasihit reach/);

  const json = JSON.parse(cli(['check', '--json'], t).out);
  assert.equal(json.reach.programs, 0);
  assert.ok(json.reach.usableAsIs.includes('SSH keys') && json.reach.protected.includes('Docker registries'));

  const quiet = cli(['check', '--details', '--no-reach'], t);
  assert.equal(quiet.code, 0);
  assert.equal(/^Reach\s/m.test(quiet.out), false);
  assert.equal(JSON.parse(cli(['check', '--json', '--no-reach'], t).out).reach, undefined);

  // With agents that start programs, the first line counts them.
  const d = makeHome();
  const busy = cli(['check', '--details'], d);
  assert.match(busy.out, /^Reach\s+\d+ programs start under your account through your agents and editors; \d+ can change/m);
  assert.match(busy.out, /None of the \d+ usual places holds a credential that could be used as it is\./);
});

test('programs that start under your account are counted the same way everywhere', () => {
  const d = makeHome();
  const env = createEnv({ home: d.home, cwd: d.project, platform: process.platform });
  const { inventory } = buildInventory(env, { allProjects: true });
  const r = countRunners(inventory);
  assert.equal(r.total, r.parts.reduce((n, p) => n + p.n, 0));
  const kinds = r.parts.map((p) => p.many);
  for (const kind of ['MCP servers', 'hooks', 'editor extensions']) assert.ok(kinds.includes(kind) || r.parts.some((p) => p.one === kind.replace(/s$/, '')), `counts ${kind}`);
  assert.ok(r.floating >= 2, 'an MCP server started with npx and no version, and an extension the editor updates, can both change');
  assert.ok(r.floating <= r.total);

  const scanText = cli(['scan'], d).out;
  assert.ok(scanText.includes(`${r.total} programs started on this machine under your account`), 'the inventory shows the same number');
  const reachText = cli(['reach', '--details'], d).out;
  assert.ok(reachText.includes(`${r.total} programs start on this machine under your account`), 'and so does the reach list');
});

test('Windows locations, and a token that sits in a file instead of the credential store', () => {
  const home = tmp('wasihit-reach-win-');
  const project = path.join(home, 'work', 'app');
  writeTree(home, {
    'work/app/README.md': 'x',
    'AppData/Roaming/GitHub CLI/hosts.yml': `github.com:\n    user: someone\n    oauth_token: ${fake.github()}\n    git_protocol: https\n`,
    'AppData/Local/Google/Chrome/User Data/Default/Login Data': 'not read',
    'AppData/Local/Google/Chrome/User Data/Profile 1/Login Data': 'not read',
    'AppData/Local/Google/Chrome/User Data/Profile 1/Local Extension Settings/nkbihfbeogaeaoehlefnkodbefgpgknn/000003.log': 'not read',
    'AppData/Local/Google/Chrome/User Data/System Profile/x': 'not a profile',
  });
  const { reach } = scan({ home, project }, 'win32');
  const s = byId(reach);
  assert.equal(s['github-cli'].level, 'open');
  assert.equal(s['github-cli'].what, '1 token written in the file instead of the system credential store');
  assert.match(s.browsers.what, /Chrome \(2 profiles\)/);
  assert.equal(s.browsers.level, 'guarded');
  assert.match(s['wallet-extensions'].what, /^MetaMask\./);
  assert.deepEqual(reach.boundaries, [], 'nothing is said about an agent that is not there');
  assert.equal(JSON.stringify(reach).includes(fake.github()), false);

  // The same sign-in kept in the credential store leaves no token in the file.
  writeTree(home, { 'AppData/Roaming/GitHub CLI/hosts.yml': 'github.com:\n    user: someone\n    git_protocol: https\n' });
  const kept = byId(scan({ home, project }, 'win32').reach)['github-cli'];
  assert.equal(kept.level, 'guarded');
  assert.match(kept.fix, /gh auth token/);
});

test("what stands in the way is said only for agents whose rules are documented, and fits the platform", () => {
  const t = loaded({ '.claude/settings.json': { permissions: { deny: ['Read(~/.ssh/**)', 'Read(./.env)'] } } });
  const linux = scan(t, 'linux').reach.boundaries;
  assert.equal(linux.length, 3);
  assert.match(linux[0], /^Claude Code: the Bash sandbox is off\. Switched on \("sandbox": \{"enabled": true\}/);
  assert.match(linux[1], /you have 2 deny rules\./);
  assert.match(linux[2], /hooks and local MCP servers run outside the sandbox/);

  const on = loaded({ '.claude/settings.json': { sandbox: { enabled: true } } });
  assert.match(scan(on, 'darwin').reach.boundaries[0], /^Claude Code: the Bash sandbox is on\./);
  assert.match(scan(on, 'win32').reach.boundaries[0], /not on Windows itself/);
});

test('the names of credential variables come from the session, never their values, and not at all for another home folder', () => {
  const vars = { PATH: '/usr/bin', MAX_TOKENS: '4096', OPENAI_API_KEY: fake.anthropic(), DATABASE_URL: fake.dbUrl(), EDITOR: 'vim', GH_TOKEN: '' };
  const real = createEnv({ env: vars, cwd: '.' });
  assert.deepEqual(real.secretEnvNames, ['DATABASE_URL', 'OPENAI_API_KEY']);
  assert.equal(JSON.stringify(real.secretEnvNames).includes('sk-'), false);
  assert.deepEqual(createEnv({ env: vars, home: tmp('wasihit-home-'), cwd: '.' }).secretEnvNames, []);
});

test('an empty home folder has nothing to take, and says so', () => {
  const home = tmp('wasihit-reach-empty-');
  const project = path.join(home, 'work', 'app');
  writeTree(home, { 'work/app/README.md': 'x' });
  const { reach } = scan({ home, project });
  assert.deepEqual(reach.stores, []);
  assert.equal(reach.open + reach.guarded, 0);
  assert.deepEqual(reachSummary(reach), { programs: 0, canChange: 0, usableAsIs: [], protected: [], placesExamined: reach.places });
  const r = cli(['reach', '--details'], { home, project });
  assert.equal(r.code, 0);
  assert.match(r.out, /Nothing found in the \d+ places where developer tools usually keep credentials\./);
  assert.match(r.out, /Nothing to take in the usual places\./);
});
