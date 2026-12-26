import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createEnv } from '../src/env.mjs';
import { buildInventory } from '../src/inventory/index.mjs';
import { run, secretsInJson } from '../src/checks/agent-config-secrets.mjs';
import { clearGitCaches } from '../src/util/git.mjs';
import { fake, git, hasGit, tmp, writeTree } from './helpers.mjs';

const needsGit = { skip: !hasGit() && 'git is not installed' };
const rule = () => `Bash(curl -H "X-N8N-API-KEY: ${fake.n8n()}" https://n8n.example.internal/api/v1/workflows)`;
const leakySettings = () => ({ permissions: { allow: ['Bash(npm test)', rule(), `Bash(PGPASSWORD=${fake.password()} psql -h db.example -U app)`] } });

/** A home folder with one project. `files` are written into the project. */
function setup(files, homeFiles = {}) {
  const home = tmp('wasihit-home-');
  const project = path.join(home, 'work', 'app');
  writeTree(home, { '.claude/settings.json': {}, '.claude.json': { projects: { [project]: {} } }, ...homeFiles });
  writeTree(project, { 'README.md': 'x', ...files });
  return { home, project };
}

function check({ home, project }) {
  clearGitCaches();
  const env = createEnv({ home, cwd: project, platform: process.platform });
  const { inventory, state } = buildInventory(env, { allProjects: true });
  return run({ env, inventory, state });
}

test('finds credentials inside saved permission rules, by position, without the value', () => {
  const found = secretsInJson(leakySettings());
  assert.deepEqual(
    found.map((f) => [f.pointer, f.label, f.accidental]),
    [
      ['permissions.allow[1]', 'n8n API key', true],
      ['permissions.allow[2]', 'Value of PGPASSWORD', true],
    ],
  );
  const env = secretsInJson({ mcpServers: { gh: { env: { GITHUB_TOKEN: fake.github(), LOG_LEVEL: 'debug' } } } });
  assert.deepEqual(env.map((f) => [f.pointer, f.accidental]), [['mcpServers.gh.env.GITHUB_TOKEN', false]]);
});

test('a clean machine is reported clear', () => {
  const t = setup({ '.claude/settings.local.json': { permissions: { allow: ['Bash(npm test)', 'Bash(curl -H "X-API-KEY: $API_KEY" https://api.example:*)'] } } });
  const r = check(t);
  assert.equal(r.status, 'clear');
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.remediation, []);
  assert.match(r.headline, /^No credentials found in \d+ agent configuration files\.$/);
});

test('outside git: a note, because nothing can publish the file by accident', () => {
  const r = check(setup({ '.claude/settings.local.json': leakySettings() }));
  assert.equal(r.status, 'note');
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].level, 'note');
  assert.match(r.findings[0].title, /^2 credentials in ~/);
  assert.match(r.findings[0].detail, /not inside a git repository/);
  assert.deepEqual(r.findings[0].evidence, ['permissions.allow[1]: n8n API key n8n_api_…(28 characters)', 'permissions.allow[2]: Value of PGPASSWORD …(17 characters)']);
});

test('committed to git: a hit, with the remote it may have been pushed to', needsGit, () => {
  const t = setup({ '.claude/settings.local.json': leakySettings() });
  git(t.project, 'init', '-q');
  git(t.project, 'remote', 'add', 'origin', 'https://github.com/acme/app.git');
  git(t.project, 'add', '-f', '.');
  const r = check(t);
  assert.equal(r.status, 'hit');
  assert.equal(r.findings[0].level, 'critical');
  assert.match(r.findings[0].detail, /^committed to git/);
  assert.deepEqual(r.findings[0].git.remotes, ['https://github.com/acme/app.git']);
  assert.match(r.remediation[0], /^Change \(rotate\) every credential/);
  assert.match(r.headline, /^2 distinct credentials in 1 file: 1 committed to git/);
});

test('in a repository and not ignored: exposed, one "git add ." away', needsGit, () => {
  const t = setup({ '.claude/settings.local.json': leakySettings() });
  git(t.project, 'init', '-q');
  const r = check(t);
  assert.equal(r.status, 'exposed');
  assert.equal(r.findings[0].level, 'warning');
  assert.match(r.findings[0].detail, /not ignored either/);
});

test("ignored by the project's own .gitignore: a note", needsGit, () => {
  const t = setup({ '.claude/settings.local.json': leakySettings(), '.gitignore': '.claude/settings.local.json\n' });
  git(t.project, 'init', '-q');
  const r = check(t);
  assert.equal(r.status, 'note');
  assert.match(r.findings[0].detail, /ignored by the project's \.gitignore/);
});

test('ignored only by a rule on this machine: a note that says the protection does not travel', needsGit, () => {
  const t = setup({ '.claude/settings.local.json': leakySettings() }, { '.config/git/ignore': '**/.claude/settings.local.json\n' });
  git(t.project, 'init', '-q');
  const r = check(t);
  assert.equal(r.status, 'note');
  assert.match(r.findings[0].detail, /ignored by a rule on this machine only \(~/);
});

test('a machine rule written with a backslash protects nothing', needsGit, () => {
  const t = setup({ '.claude/settings.local.json': leakySettings() }, { '.config/git/ignore': '**/.claude\\settings.local.json\n' });
  git(t.project, 'init', '-q');
  assert.equal(check(t).status, 'exposed');
});

test('a Docker build would copy the file unless .dockerignore excludes it', () => {
  const copied = check(setup({ '.claude/settings.local.json': leakySettings(), Dockerfile: 'FROM node:22\nCOPY . .\n' }));
  assert.equal(copied.status, 'exposed');
  assert.equal(copied.findings[0].docker, true);
  assert.match(copied.findings[0].detail, /a build would copy it into the image/);

  const excluded = check(setup({ '.claude/settings.local.json': leakySettings(), Dockerfile: 'FROM node:22\nCOPY . .\n', '.dockerignore': 'node_modules\n.claude/\n' }));
  assert.equal(excluded.status, 'note');
  assert.equal(excluded.findings[0].docker, false);
});

test('credentials that belong in a private file are not findings there, but are once committed', needsGit, () => {
  const mcp = { mcpServers: { gh: { command: 'npx', args: ['-y', '@acme/gh-mcp@1.0.0'], env: { GITHUB_TOKEN: fake.github() } } } };
  // The user's own ~/.claude.json holds MCP tokens by design.
  const privateOnly = check(setup({}, { '.claude.json': { mcpServers: mcp.mcpServers } }));
  assert.equal(privateOnly.status, 'clear');

  // The same definition in a project file that is committed is a leak.
  const t = setup({ '.mcp.json': mcp });
  git(t.project, 'init', '-q');
  git(t.project, 'add', '.mcp.json');
  const r = check(t);
  assert.equal(r.status, 'hit');
  assert.match(r.findings[0].evidence[0], /^mcpServers\.gh\.env\.GITHUB_TOKEN: GitHub token /);
});

test('a rule saved by accident is reported even in the private user-level file', () => {
  const r = check(setup({}, { '.claude/settings.local.json': leakySettings() }));
  assert.equal(r.status, 'note');
  assert.match(r.findings[0].title, /settings\.local\.json$/);
});

test('instruction files and committed login files are covered', needsGit, () => {
  const t = setup({
    'CLAUDE.md': `# Notes\n\nConnect with ${fake.dbUrl()} when testing.\n`,
    '.claude/.credentials.json': { claudeAiOauth: { accessToken: 'x' } },
  });
  git(t.project, 'init', '-q');
  git(t.project, 'add', '-f', '.');
  const r = check(t);
  assert.equal(r.status, 'hit');
  const titles = r.findings.map((f) => f.title.replace(/\\/g, '/'));
  assert.ok(titles.some((x) => /^1 credential in ~\/work\/app\/CLAUDE\.md$/.test(x)), titles.join(' | '));
  assert.ok(titles.some((x) => /^A login file is committed to git: ~\/work\/app\/\.claude\/\.credentials\.json$/.test(x)), titles.join(' | '));
  assert.match(r.findings.find((f) => /CLAUDE\.md$/.test(f.title)).evidence[0], /^line 3: Database password in a connection string /);
});

test('the result never contains a credential', needsGit, () => {
  const t = setup({ '.claude/settings.local.json': leakySettings(), '.mcp.json': { mcpServers: { s: { command: 'x', env: { API_TOKEN: fake.stripe() } } } }, 'CLAUDE.md': fake.dbUrl() });
  git(t.project, 'init', '-q');
  git(t.project, 'add', '-f', '.');
  const dump = JSON.stringify(check(t));
  for (const secret of [fake.n8n(), fake.password(), fake.stripe(), 's3cr3t-Pa55w0rd']) assert.equal(dump.includes(secret), false, 'a credential leaked into the result');
  assert.ok(dump.includes('n8n API key'));
});

test('Codex, Gemini CLI and Claude Desktop files are examined too', needsGit, () => {
  const desktop = process.platform === 'win32' ? 'AppData/Roaming/Claude' : process.platform === 'darwin' ? 'Library/Application Support/Claude' : '.config/Claude';
  const dirs = setup(
    {
      '.codex/config.toml': `[mcp_servers.gh]\ncommand = "npx"\nargs = ["-y", "gh-mcp@1.0.0"]\nenv = { GITHUB_TOKEN = "${fake.github()}" }\n`,
      '.gemini/settings.json': { mcpServers: { api: { httpUrl: 'https://api.example.com/mcp', headers: { Authorization: `Bearer ${fake.anthropic()}` } } } },
      'GEMINI.md': `Deploy with ${fake.dbUrl()}\n`,
    },
    {
      // "Always allow" answers saved by Codex: a credential here is there by accident.
      '.codex/rules/default.rules': `prefix_rule(pattern=["curl", "-H", "X-N8N-API-KEY: ${fake.n8n()}"], decision="allow")\n`,
      // Private files where a credential is expected: not findings.
      '.codex/config.toml': `[mcp_servers.x]\ncommand = "node"\nenv = { STRIPE_KEY = "${fake.stripe()}" }\n`,
      [`${desktop}/claude_desktop_config.json`]: { mcpServers: { s: { command: 'node', env: { AWS_ACCESS_KEY_ID: fake.aws() } } } },
    },
  );
  git(dirs.project, 'init', '-q');
  git(dirs.project, 'add', '-f', '.');
  const r = check(dirs);
  assert.equal(r.status, 'hit');
  const files = r.findings.map((f) => path.relative(dirs.home, f.location).split(path.sep).join('/')).sort();
  assert.deepEqual(files, ['.codex/rules/default.rules', 'work/app/.codex/config.toml', 'work/app/.gemini/settings.json', 'work/app/GEMINI.md']);
  assert.equal(r.findings.filter((f) => f.level === 'critical').length, 3);
  assert.equal(r.findings.find((f) => f.location.endsWith('default.rules')).level, 'note');
  const text = JSON.stringify(r);
  for (const secret of [fake.github(), fake.anthropic(), fake.n8n(), fake.stripe(), fake.aws(), 's3cr3t-Pa55w0rd']) assert.equal(text.includes(secret), false);
});
