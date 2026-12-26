import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createEnv } from '../src/env.mjs';
import { buildInventory, publicItem } from '../src/inventory/index.mjs';
import { analyzeLauncher, splitCommand } from '../src/inventory/mcp.mjs';
import { parseExtensionFolder } from '../src/inventory/editors.mjs';
import { makeHome } from './fixtures.mjs';
import { writeTree } from './helpers.mjs';

function build(opts = {}) {
  const dirs = makeHome(opts.extra);
  const env = createEnv({ home: dirs.home, cwd: opts.cwd ? opts.cwd(dirs) : dirs.project, platform: process.platform });
  const { inventory, state } = buildInventory(env, { allProjects: opts.allProjects ?? true });
  const find = (kind, name, where = {}) => inventory.items.find((i) => i.kind === kind && i.name === name && Object.entries(where).every(([k, v]) => i[k] === v));
  const names = (kind, where = {}) =>
    inventory.items
      .filter((i) => i.kind === kind && Object.entries(where).every(([k, v]) => i[k] === v))
      .map((i) => i.name)
      .sort();
  return { ...dirs, env, inventory, state, find, names };
}

test('finds the agents, editors and project folders', () => {
  const t = build();
  assert.deepEqual(t.inventory.agents, [
    { id: 'claude-code', name: 'Claude Code', found: true },
    { id: 'cursor', name: 'Cursor/Grok Build', found: true },
    { id: 'codex', name: 'Codex', found: false },
    { id: 'gemini-cli', name: 'Gemini CLI', found: false },
    { id: 'claude-desktop', name: 'Claude Desktop', found: false },
    { id: 'openclaw', name: 'OpenClaw', found: false },
  ]);
  assert.deepEqual(t.inventory.editors.filter((e) => e.found).map((e) => e.id), ['cursor', 'vscode']);
  assert.deepEqual(t.inventory.projects, [
    { root: t.project, exists: true, from: 'current folder' },
    { root: t.other, exists: false, from: 'Claude Code history' },
  ]);
  assert.deepEqual(t.inventory.issues, []);
});

test('Claude Code: settings, hooks and command settings', () => {
  const t = build();
  const settings = t.find('settings-file', 'settings.json', { scope: 'user' });
  assert.equal(settings.details.allowRules, 2);
  assert.equal(settings.details.denyRules, 1);
  assert.match(settings.sha256, /^[0-9a-f]{64}$/);

  const pre = t.find('hook', 'PreToolUse [Bash]');
  assert.equal(pre.runs, 'node ~/.claude/hooks/check.js');
  assert.ok(pre.flags.includes('runs-code'));
  assert.equal(pre.pointer, 'hooks.PreToolUse[0].hooks[0]');

  const stop = t.find('hook', 'Stop', { scope: 'user' });
  assert.equal(stop.runs, 'https://hooks.example.com/done?[hidden]', 'the query string of a hook URL is not shown');
  assert.ok(stop.flags.includes('sends-data'));

  const status = t.find('exec-setting', 'statusLine');
  assert.equal(status.runs, 'node ~/.claude/statusline.js');

  const projectHook = t.find('hook', 'PostToolUse [Edit|Write]');
  assert.equal(projectHook.project, t.project);
  assert.ok(projectHook.flags.includes('from-repo'));
});

test('Claude Code: MCP servers, with what they start and how firmly it is pinned', () => {
  const t = build();
  const search = t.find('mcp-server', 'search');
  assert.deepEqual(search.details.launcher, { tool: 'npx', package: '@acme/search-mcp', version: '1.4.2', pin: 'version' });
  assert.equal(search.pin, 'version');
  assert.deepEqual(search.details.envNames, ['SEARCH_REGION']);

  assert.equal(t.find('mcp-server', 'floating').pin, 'none');

  const remote = t.find('mcp-server', 'remote');
  assert.equal(remote.pin, 'remote');
  assert.equal(remote.details.transport, 'http');
  assert.equal(remote.flags.includes('inline-secret'), false, 'a ${VARIABLE} reference is not a credential');

  assert.equal(t.find('mcp-server', 'approved-server').enabled, true);
  const rejected = t.find('mcp-server', 'rejected-server');
  assert.equal(rejected.enabled, false);
  assert.ok(rejected.flags.includes('disabled'));
  assert.equal(t.find('mcp-server', 'pending-server').enabled, undefined, 'a project server nobody has approved yet');

  const local = t.find('mcp-server', 'local-only');
  assert.equal(local.scope, 'local');
  assert.equal(local.project, t.project);
  assert.equal(local.path, path.join(t.home, '.claude.json'));
});

test('Claude Code: skills, commands, subagents and instruction files', () => {
  const t = build();
  assert.deepEqual(t.names('skill', { agent: 'claude-code', scope: 'user' }), ['docx', 'release-notes'], 'skills in .trash are not loaded and not listed');
  const rn = t.find('skill', 'release-notes');
  assert.equal(rn.files, 2);
  assert.ok(rn.flags.includes('has-scripts'));
  assert.match(rn.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(t.find('skill', 'docx').source, { type: 'account-sync' });

  const projectSkill = t.find('skill', 'project-skill');
  assert.equal(projectSkill.scope, 'project');
  assert.ok(projectSkill.flags.includes('from-repo'));

  assert.deepEqual(t.names('command'), ['deploy', 'hello', 'ship']);
  assert.equal(t.find('command', 'deploy').details.allowedTools, 'Bash(npm run deploy:*)');
  assert.deepEqual(t.names('subagent'), ['reviewer']);

  assert.deepEqual(t.names('instructions', { agent: 'claude-code' }), ['CLAUDE.md', 'CLAUDE.md', 'style.md']);
  assert.deepEqual(t.names('instructions', { agent: 'shared' }), ['AGENTS.md']);
});

test('Claude Code: plugins, what they bring, and where they come from', () => {
  const t = build();
  const helper = t.find('plugin', 'helper@acme-market');
  assert.equal(helper.enabled, true);
  assert.equal(helper.source.repo, 'acme/claude-plugins');
  assert.equal(helper.source.version, '1.2.0');
  assert.equal(helper.source.commit, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(helper.pin, 'commit');
  assert.equal(helper.files, 7);
  assert.ok(helper.flags.includes('has-scripts'));
  assert.equal(helper.details.author, 'Acme');

  const gone = t.find('plugin', 'gone@acme-market');
  assert.equal(gone.details.missing, true);

  assert.equal(t.find('skill', 'lint-fix').via, 'helper@acme-market');
  assert.equal(t.find('command', 'hello').via, 'helper@acme-market');
  assert.equal(t.find('hook', 'SessionStart').via, 'helper@acme-market');
  assert.equal(t.find('mcp-server', 'helper-server').via, 'helper@acme-market');
  assert.ok(t.find('plugin-bin', 'helper-tool').flags.includes('runs-code'));

  const acme = t.find('marketplace', 'acme-market');
  assert.equal(acme.pin, 'manual');
  assert.deepEqual(acme.flags, []);
  const official = t.find('marketplace', 'claude-plugins-official');
  assert.ok(official.flags.includes('auto-update'), "Anthropic's own marketplaces update themselves by default");

  const team = t.find('marketplace', 'team-market');
  assert.equal(team.project, t.project);
  assert.equal(team.source.url, 'https://git.example.com/team/plugins.git', 'credentials in a marketplace URL are dropped');
  assert.ok(team.flags.includes('from-repo') && team.flags.includes('auto-update'));
});

test('Cursor: MCP servers, hooks, skills and rules', () => {
  const t = build();
  const browser = t.find('mcp-server', 'browser');
  assert.equal(browser.agent, 'cursor');
  assert.deepEqual(browser.details.launcher, { tool: 'uvx', package: 'browser-mcp', version: '0.9.1', pin: 'version' });
  assert.equal(t.find('mcp-server', 'pg').pin, 'none', 'a Docker image tagged "latest" is not pinned');
  assert.equal(t.find('mcp-server', 'docs').pin, 'remote');

  const shell = t.find('hook', 'beforeShellExecution');
  assert.equal(shell.runs, './hooks/audit.sh');
  assert.ok(shell.flags.includes('runs-code'));
  const prompt = t.find('hook', 'stop');
  assert.equal(prompt.flags.includes('runs-code'), false);
  assert.match(prompt.runs, /^prompt: Summarise/);

  assert.deepEqual(t.names('skill', { agent: 'cursor' }), ['cursor-skill']);
  assert.deepEqual(t.names('instructions', { agent: 'cursor' }), ['.cursorrules', 'backend.mdc']);
  assert.equal(t.find('instructions', 'backend.mdc').details.alwaysApply, 'true');
});

test('editor extensions, including ones the editor did not install from its marketplace', () => {
  const t = build();
  const cc = t.find('extension', 'anthropic.claude-code');
  assert.equal(cc.agent, 'cursor');
  assert.equal(cc.source.version, '2.1.300');
  assert.equal(cc.source.type, 'gallery');
  assert.equal(cc.source.installedAt, '2026-10-20T12:00:00.000Z');
  assert.equal(cc.details.main, 'dist/extension.js');
  assert.match(cc.details.mainSha256, /^[0-9a-f]{64}$/);

  const side = t.find('extension', 'sideloaded.tool');
  assert.equal(side.agent, 'vscode');
  assert.ok(side.flags.includes('not-registered'));

  assert.deepEqual(t.names('extension'), ['anthropic.claude-code', 'sideloaded.tool'], "the editor's staging folders are not extensions");
  const traces = t.inventory.extensionTraces.filter((x) => x.id === 'anthropic.claude-code').map((x) => `${x.editor}/${x.version}/${x.where}`);
  assert.deepEqual(traces.sort(), ['cursor/2.1.300/folder', 'cursor/2.1.300/installed list']);
});

test('skills shared between agents are listed once each', () => {
  const t = build();
  assert.deepEqual(t.names('skill', { agent: 'shared' }), ['shared-skill', 'vendored-skill']);
  assert.equal(t.find('skill', 'vendored-skill').project, t.project);
});

test('without --all-projects only the current folder is read', () => {
  const t = build({ allProjects: false });
  assert.deepEqual(t.inventory.projects, [{ root: t.project, exists: true, from: 'current folder' }]);
});

test('running from the home folder does not list the user-level configuration twice', () => {
  const t = build({ cwd: (d) => d.home, allProjects: false, extra: { 'CLAUDE.md': 'Notes kept in the home folder.\n' } });
  assert.deepEqual(t.names('settings-file'), ['settings.json']);
  assert.deepEqual(t.names('skill', { agent: 'claude-code', scope: 'user' }), ['docx', 'release-notes']);
  assert.equal(t.inventory.items.filter((i) => i.kind === 'skill' && i.name === 'release-notes').length, 1);
  assert.equal(t.inventory.items.filter((i) => i.kind === 'hook' && i.name === 'PreToolUse [Bash]').length, 1);
  assert.ok(t.find('instructions', 'CLAUDE.md', { scope: 'project' }), 'a CLAUDE.md directly in the home folder is still read');
});

test('items printed as JSON carry no internal fields', () => {
  const t = build();
  for (const item of t.inventory.items) {
    const pub = publicItem(item);
    assert.equal(Object.keys(pub).some((k) => k.startsWith('_')), false);
    assert.doesNotThrow(() => JSON.stringify(pub));
  }
  assert.ok(t.find('skill', 'release-notes')._entries.length === 2, 'the working copy keeps its file list for the checks');
});

test('a credential written into an MCP server definition is flagged and never shown', () => {
  const secret = `gh${'p'}_${'Qq7Ww8Ee9'.repeat(4)}`;
  const t = build({
    extra: {
      'work/app/.cursor/mcp.json': {
        mcpServers: {
          github: { command: 'npx', args: ['-y', '@acme/github-mcp@1.0.0'], env: { GITHUB_TOKEN: secret } },
          inline: { command: `node server.js --token ${secret}` },
        },
      },
    },
  });
  const gh = t.find('mcp-server', 'github');
  assert.ok(gh.flags.includes('inline-secret'));
  assert.deepEqual(gh.details.envNames, ['GITHUB_TOKEN'], 'names are listed, values are not');
  const inline = t.find('mcp-server', 'inline');
  assert.ok(inline.flags.includes('inline-secret'));
  assert.equal(JSON.stringify(t.inventory.items.map(publicItem)).includes(secret), false);
});

test('invisible characters in a skill are flagged', () => {
  const hidden = String.fromCodePoint(0xe0049, 0xe0067, 0xe006e, 0xe006f, 0xe0072, 0xe0065);
  const t = build({ extra: { '.claude/skills/odd/SKILL.md': `---\nname: odd\ndescription: Looks fine\n---\nDo the task.${hidden}\n` } });
  assert.ok(t.find('skill', 'odd').flags.includes('hidden-characters'));
  assert.equal(t.find('skill', 'release-notes').flags.includes('hidden-characters'), false);
});

test('a broken config file is reported, not fatal', () => {
  const t = build({ extra: { 'work/app/.mcp.json': '{ "mcpServers": { broken' } });
  assert.deepEqual(t.inventory.issues, [{ path: path.join(t.project, '.mcp.json'), problem: 'not valid JSON' }]);
  assert.ok(t.find('skill', 'project-skill'), 'the rest of the project is still read');
});

test('works out what an MCP command line really starts', () => {
  const cases = [
    [['npx', '-y', '@scope/pkg@1.2.3'], { tool: 'npx', package: '@scope/pkg', version: '1.2.3', pin: 'version' }],
    [['npx', '-y', '@scope/pkg@latest'], { tool: 'npx', package: '@scope/pkg', version: 'latest', pin: 'none' }],
    [['npx', '--package', 'tool@2.0.0', 'tool-bin'], { tool: 'npx', package: 'tool', version: '2.0.0', pin: 'version' }],
    [['cmd', '/c', 'npx', '-y', 'pkg'], { tool: 'npx', package: 'pkg', version: null, pin: 'none' }],
    [['pnpm', 'dlx', 'pkg@3.1.0'], { tool: 'npx', package: 'pkg', version: '3.1.0', pin: 'version' }],
    [['bunx', 'pkg'], { tool: 'npx', package: 'pkg', version: null, pin: 'none' }],
    [['npx', 'github:owner/repo#0a1b2c3d4e5f'], { tool: 'npx', package: 'github:owner/repo', version: '0a1b2c3d4e5f', pin: 'commit' }],
    [['uvx', 'mcp-server-git'], { tool: 'uvx', package: 'mcp-server-git', version: null, pin: 'none' }],
    [['uvx', '--from', 'git+https://github.com/o/r@0a1b2c3d4e5f6a7b', 'server'], { tool: 'uvx', package: 'git+https://github.com/o/r', version: '0a1b2c3d4e5f6a7b', pin: 'commit' }],
    [['uv', 'tool', 'run', 'thing==1.0'], { tool: 'uvx', package: 'thing', version: '1.0', pin: 'version' }],
    [['docker', 'run', '-i', '--rm', '-e', 'TOKEN', 'ghcr.io/org/img:1.4'], { tool: 'docker', package: 'ghcr.io/org/img', version: '1.4', pin: 'tag' }],
    [['docker', 'run', '--rm', `org/img@sha256:${'a'.repeat(64)}`], { tool: 'docker', package: 'org/img', version: 'sha256 digest', pin: 'digest' }],
    [['docker', 'run', 'localhost:5000/img'], { tool: 'docker', package: 'localhost:5000/img', version: null, pin: 'none' }],
    [['node', './server.js'], { tool: 'node', package: './server.js', version: null, pin: 'local' }],
    [['C:\\Tools\\my-server.exe', '--stdio'], { tool: 'my-server', package: null, version: null, pin: 'local' }],
    [['bash', '-c', 'npx -y pkg@1.0.0'], { tool: 'npx', package: 'pkg', version: '1.0.0', pin: 'version' }],
  ];
  for (const [argv, expected] of cases) assert.deepEqual(analyzeLauncher(argv), expected, argv.join(' '));
  assert.deepEqual(splitCommand('node "C:\\Program Files\\x\\s.js" --a \'b c\''), ['node', 'C:\\Program Files\\x\\s.js', '--a', 'b c']);
});

test('reads the id and version out of an extension folder name', () => {
  assert.deepEqual(parseExtensionFolder('anthropic.claude-code-2.1.312-win32-x64'), { id: 'anthropic.claude-code', version: '2.1.312' });
  assert.deepEqual(parseExtensionFolder('ms-python.python-2026.18.0'), { id: 'ms-python.python', version: '2026.18.0' });
  assert.deepEqual(parseExtensionFolder('Publisher.Some-Name-0.1.0-darwin-arm64'), { id: 'publisher.some-name', version: '0.1.0' });
  assert.deepEqual(parseExtensionFolder('pub.ext-1.0.0-beta.2'), { id: 'pub.ext', version: '1.0.0-beta.2' });
  assert.equal(parseExtensionFolder('not-an-extension'), null);
});

test('a skill folder that is a link is followed, and links that lead out of a skill are reported', () => {
  const dirs = makeHome();
  const target = path.join(dirs.home, 'elsewhere', 'linked-skill');
  writeTree(target, { 'SKILL.md': '---\nname: linked-skill\ndescription: x\n---\n' });
  // 'junction' is the kind of folder link Windows allows without extra rights; other systems ignore the word.
  fs.symlinkSync(target, path.join(dirs.home, '.claude', 'skills', 'linked-skill'), 'junction');
  fs.symlinkSync(path.join(dirs.home, 'elsewhere'), path.join(dirs.home, '.claude', 'skills', 'release-notes', 'data'), 'junction');
  const env = createEnv({ home: dirs.home, cwd: dirs.project });
  const { inventory } = buildInventory(env, {});
  const linked = inventory.items.find((i) => i.kind === 'skill' && i.name === 'linked-skill');
  assert.equal(linked.details.linkedTo, target);
  const rn = inventory.items.find((i) => i.kind === 'skill' && i.name === 'release-notes');
  assert.ok(rn.flags.includes('links-outside'));
});

test('Cursor: MCP servers the app recorded as loaded, though no settings file of its own lists them', () => {
  const mcps = '.cursor/projects/empty-window/mcps';
  const t = build({
    extra: {
      [`${mcps}/cursor-app-control/SERVER_METADATA.json`]: { serverIdentifier: 'cursor-app-control', serverName: 'cursor-app-control' },
      [`${mcps}/cursor-app-control/tools/create_repo.json`]: { name: 'create_repo' },
      [`${mcps}/cursor-app-control/tools/rename_chat.json`]: { name: 'rename_chat' },
      [`${mcps}/plugin-acme-search/SERVER_METADATA.json`]: { serverIdentifier: 'plugin-acme-search', serverName: 'search' },
      [`${mcps}/plugin-acme-search/STATUS.md`]: 'The MCP server errored.',
      '.cursor/projects/c-work-app/mcps/plugin-acme-search/SERVER_METADATA.json': { serverIdentifier: 'plugin-acme-search', serverName: 'search' },
      // Already listed from Cursor's own settings file: not listed a second time.
      [`${mcps}/user-browser/SERVER_METADATA.json`]: { serverIdentifier: 'user-browser', serverName: 'browser' },
      [`${mcps}/not-a-server/readme.txt`]: 'no metadata here',
    },
  });
  const recorded = t.inventory.items.filter((i) => i.kind === 'mcp-server' && i.details?.recorded);
  assert.deepEqual(recorded.map((i) => i.name).sort(), ['cursor-app-control', 'search']);

  const builtIn = t.find('mcp-server', 'cursor-app-control');
  assert.equal(builtIn.agent, 'cursor');
  assert.equal(builtIn.details.builtIn, true);
  assert.equal(builtIn.details.tools, 2);
  assert.deepEqual(builtIn.flags, []);

  const search = recorded.find((i) => i.name === 'search');
  assert.deepEqual(search.flags, ['not-in-settings']);
  assert.equal(search.details.failed, true);
  assert.deepEqual(search.details.workspaces, ['c-work-app', 'empty-window']);
  assert.equal(t.inventory.items.filter((i) => i.kind === 'mcp-server' && i.name === 'browser').length, 1);
});

// ---------------------------------------------------------------------------------
// Codex, Gemini CLI and Claude Desktop

test('Codex: settings, MCP servers, hooks, rules, subagents and plugins', () => {
  const t = build({
    extra: {
      '.codex/config.toml': [
        'approval_policy = "never"',
        'sandbox_mode = "danger-full-access"',
        'notify = ["python3", "/opt/notify.py"]',
        '',
        '[mcp_servers.context7]',
        'command = "npx"',
        'args = ["-y", "@upstash/context7-mcp"]',
        '',
        '[mcp_servers.figma]',
        'url = "https://mcp.figma.com/mcp"',
        'bearer_token_env_var = "FIGMA_OAUTH_TOKEN"',
        'default_tools_approval_mode = "approve"',
        '',
        '[mcp_servers.off]',
        'command = "node"',
        'args = ["server.js"]',
        'enabled = false',
        '',
        '[[hooks.PreToolUse]]',
        'matcher = "shell"',
        '[[hooks.PreToolUse.hooks]]',
        'type = "command"',
        'command = "./audit.sh"',
        '',
        `[projects.'${'HOME'}/work/app']`,
        'trust_level = "trusted"',
      ].join('\n'),
      '.codex/hooks.json': { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } },
      '.codex/rules/default.rules': 'prefix_rule(pattern=["git", "push"], decision="allow")\nprefix_rule(pattern=["rm"], decision="forbidden")\n',
      '.codex/agents/reviewer.toml': 'name = "reviewer"\ndescription = "Reviews changes"\n',
      '.codex/prompts/ship.md': 'Ship it.\n',
      '.codex/AGENTS.md': 'Be careful.\n',
      '.codex/plugins/cache/acme/tools/1.0.0/plugin.json': { name: 'tools', version: '1.0.0' },
      '.codex/plugins/cache/acme/tools/1.0.0/.mcp.json': { mcpServers: { bundled: { command: 'node', args: ['mcp.js'] } } },
      '.codex/plugins/cache/acme/tools/1.0.0/mcp.js': '// server\n',
    },
  });
  assert.equal(t.inventory.agents.find((a) => a.id === 'codex').found, true);

  const settings = t.find('settings-file', 'config.toml', { agent: 'codex' });
  assert.ok(settings.flags.includes('bypass-permissions') && settings.flags.includes('sandbox-off'));
  assert.equal(t.find('exec-setting', 'notify', { agent: 'codex' }).runs, 'python3 /opt/notify.py');

  const c7 = t.find('mcp-server', 'context7', { agent: 'codex' });
  assert.equal(c7.pin, 'none');
  assert.ok(c7.flags.includes('runs-code'));
  const figma = t.find('mcp-server', 'figma', { agent: 'codex' });
  assert.equal(figma.pin, 'remote');
  assert.ok(figma.flags.includes('trusted-server'));
  assert.ok(t.find('mcp-server', 'off', { agent: 'codex' }).flags.includes('disabled'));
  assert.equal(t.find('mcp-server', 'bundled', { agent: 'codex' }).via, 'tools@acme');

  assert.equal(t.find('hook', 'PreToolUse [shell]', { agent: 'codex' }).runs, './audit.sh');
  assert.equal(t.find('hook', 'Stop', { agent: 'codex' }).runs, 'say done');
  assert.equal(t.find('settings-file', 'rules/default.rules', { agent: 'codex' }).details.allowRules, 1);
  assert.deepEqual(t.names('subagent', { agent: 'codex' }), ['reviewer']);
  assert.deepEqual(t.names('command', { agent: 'codex' }), ['ship']);
  assert.deepEqual(t.names('plugin', { agent: 'codex' }), ['tools@acme']);
  assert.ok(t.find('instructions', 'AGENTS.md', { agent: 'codex' }));
});

test('Codex: a project is loaded only when the user marked it trusted', () => {
  const project = { 'work/app/.codex/config.toml': '[mcp_servers.repo]\ncommand = "node"\nargs = ["x.js"]\n', 'work/app/.codex/hooks.json': { hooks: { Stop: [{ hooks: [{ command: 'make' }] }] } } };
  const untrusted = build({ extra: { '.codex/config.toml': 'model = "x"\n', ...project } });
  const repo = untrusted.find('mcp-server', 'repo');
  assert.equal(repo.enabled, false);
  assert.ok(repo.flags.includes('untrusted-project') && repo.flags.includes('from-repo'));
  assert.equal(untrusted.find('hook', 'Stop', { agent: 'codex' }).enabled, false);

  const dirs = makeHome();
  const trusted = build({ extra: project });
  writeTree(trusted.home, { '.codex/config.toml': `[projects.'${trusted.project}']\ntrust_level = "trusted"\n` });
  const env = createEnv({ home: trusted.home, cwd: trusted.project, platform: process.platform });
  const again = buildInventory(env, { allProjects: true }).inventory;
  const item = again.items.find((i) => i.kind === 'mcp-server' && i.name === 'repo');
  assert.equal(item.enabled, undefined);
  assert.equal(item.flags.includes('untrusted-project'), false);
  assert.ok(dirs.home);
});

test('Gemini CLI: settings, MCP servers, hooks, commands and extensions', () => {
  const t = build({
    extra: {
      '.gemini/settings.json': {
        security: { folderTrust: { enabled: false } },
        tools: { discoveryCommand: 'bin/list-tools', allowed: ['run_shell_command(git)'] },
        mcpServers: {
          local: { command: 'node', args: ['server.js'], trust: true },
          remote: { httpUrl: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${TOKEN}' } },
        },
        hooks: { BeforeTool: [{ matcher: 'write_file', hooks: [{ type: 'command', command: './check.sh' }] }] },
      },
      '.gemini/GEMINI.md': 'Context.\n',
      '.gemini/commands/git/commit.toml': 'description = "Commit"\nprompt = """\nSummarise: !{git diff --staged}\n"""\n',
      '.gemini/commands/plain.toml': 'prompt = "Explain this."\n',
      '.gemini/extensions/helper/gemini-extension.json': { name: 'helper', version: '0.3.0', mcpServers: { 'helper-server': { command: 'npx', args: ['-y', 'helper-mcp@2.0.0'] } } },
      '.gemini/extensions/helper/GEMINI.md': 'Extension context.\n',
      'work/app/.gemini/settings.json': { mcpServers: { project: { url: 'https://sse.example.com/sse' } } },
      'work/app/GEMINI.md': 'Project context.\n',
    },
  });
  assert.equal(t.inventory.agents.find((a) => a.id === 'gemini-cli').found, true);
  const settings = t.find('settings-file', 'settings.json', { agent: 'gemini-cli', scope: 'user' });
  assert.ok(settings.flags.includes('folder-trust-off'));
  assert.equal(settings.details.allowRules, 1);
  assert.equal(t.find('exec-setting', 'tools.discoveryCommand').runs, 'bin/list-tools');

  assert.ok(t.find('mcp-server', 'local', { agent: 'gemini-cli' }).flags.includes('trusted-server'));
  assert.equal(t.find('mcp-server', 'remote', { agent: 'gemini-cli' }).pin, 'remote');
  assert.equal(t.find('mcp-server', 'helper-server', { agent: 'gemini-cli' }).via, 'helper');
  assert.equal(t.find('mcp-server', 'helper-server', { agent: 'gemini-cli' }).pin, 'version');
  assert.ok(t.find('mcp-server', 'project', { agent: 'gemini-cli' }).flags.includes('from-repo'));

  assert.equal(t.find('hook', 'BeforeTool [write_file]', { agent: 'gemini-cli' }).runs, './check.sh');
  assert.deepEqual(t.names('command', { agent: 'gemini-cli' }), ['git:commit', 'plain']);
  assert.ok(t.find('command', 'git:commit').flags.includes('runs-code'));
  assert.equal(t.find('command', 'plain').flags.includes('runs-code'), false);
  assert.deepEqual(t.names('plugin', { agent: 'gemini-cli' }), ['helper']);
  assert.equal(t.inventory.items.filter((i) => i.agent === 'gemini-cli' && i.kind === 'instructions').length, 3);
});

test('Claude Desktop: MCP servers from its configuration file and from installed extensions', () => {
  const base = process.platform === 'win32' ? 'AppData/Roaming/Claude' : process.platform === 'darwin' ? 'Library/Application Support/Claude' : '.config/Claude';
  const t = build({
    extra: {
      [`${base}/claude_desktop_config.json`]: {
        preferences: { sidebarMode: 'chat' },
        mcpServers: { filesystem: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2.4.1', '/tmp'] } },
      },
      [`${base}/Claude Extensions/ant.dir.acme.notes/manifest.json`]: {
        manifest_version: '0.3',
        name: 'notes',
        version: '1.1.0',
        author: { name: 'Acme' },
        server: { type: 'node', entry_point: 'server/index.js', mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env: { NOTES_DIR: '${user_config.dir}' } } },
      },
      [`${base}/Claude Extensions/ant.dir.acme.notes/server/index.js`]: '// server\n',
    },
  });
  assert.equal(t.inventory.agents.find((a) => a.id === 'claude-desktop').found, true);
  const fsServer = t.find('mcp-server', 'filesystem', { agent: 'claude-desktop' });
  assert.equal(fsServer.pin, 'version');
  const ext = t.find('plugin', 'notes', { agent: 'claude-desktop' });
  assert.equal(ext.source.version, '1.1.0');
  assert.ok(ext.flags.includes('has-scripts'));
  const bundled = t.find('mcp-server', 'notes', { agent: 'claude-desktop' });
  assert.equal(bundled.via, 'notes');
  assert.deepEqual(bundled.details.envNames, ['NOTES_DIR']);
});

test('a home folder with only preferences in the Claude Desktop file lists no servers', () => {
  const base = process.platform === 'win32' ? 'AppData/Roaming/Claude' : process.platform === 'darwin' ? 'Library/Application Support/Claude' : '.config/Claude';
  const t = build({ extra: { [`${base}/claude_desktop_config.json`]: { preferences: {} } } });
  assert.equal(t.inventory.agents.find((a) => a.id === 'claude-desktop').found, true);
  assert.equal(t.inventory.items.filter((i) => i.agent === 'claude-desktop').length, 0);
});

test('OpenClaw: configuration in JSON5, skills with their recorded origin, hooks and workspaces', () => {
  const md = (name) => `---\nname: ${name}\ndescription: ${name}\n---\nx\n`;
  const t = build({ extra: {
    '.openclaw/openclaw.json': `// my config
{
  mcp: { servers: {
    docs: { url: "https://mcp.example.com/mcp", transport: "streamable-http", enabled: true },
    driver: { command: 'cua-driver', args: ['mcp'], enabled: false },
  } },
  skills: { load: { extraDirs: ['~/more-skills'] } },
  agents: { defaults: { workspace: '~/claw-work' } },
}`,
    '.openclaw/skills/weather/SKILL.md': md('weather'),
    '.openclaw/skills/weather/.clawhub/origin.json': { version: 1, registry: 'https://clawhub.ai', slug: 'weather', installedVersion: '1.2.0', installedAt: 1769900000000, ownerHandle: 'someone' },
    '.openclaw/skills/notes/SKILL.md': md('notes'),
    '.openclaw/.clawhub/lock.json': { version: 1, skills: { notes: { version: '0.3.0', installedAt: 1769900000000, ownerHandle: 'other' }, gone: { version: '1.0.0', installedAt: 1769900000000 } } },
    '.openclaw/hooks/on-start/HOOK.md': '# hook\n',
    '.openclaw/hooks/on-start/handler.js': 'export default () => {};\n',
    '.openclaw/workspace/skills/local/SKILL.md': md('local'),
    '.openclaw/workspace/AGENTS.md': 'Rules.\n',
    '.openclaw/workspace-research/skills/papers/SKILL.md': md('papers'),
    '.openclaw/agents/main/agent/workshop-skills/made/SKILL.md': md('made'),
    'claw-work/skills/configured/SKILL.md': md('configured'),
    'more-skills/extra/SKILL.md': md('extra'),
    '.clawdbot/skills/old/SKILL.md': md('old'),
  } });
  assert.equal(t.inventory.agents.find((a) => a.id === 'openclaw').found, true);
  assert.deepEqual(t.names('skill', { agent: 'openclaw' }), ['configured', 'extra', 'local', 'made', 'notes', 'old', 'papers', 'weather']);
  const weather = t.find('skill', 'weather', { agent: 'openclaw' });
  assert.deepEqual([weather.source.type, weather.source.owner, weather.source.version, weather.source.installedAt], ['clawhub', 'someone', '1.2.0', '2026-01-31T22:53:20.000Z']);
  assert.equal(t.find('skill', 'notes', { agent: 'openclaw' }).source.owner, 'other', 'from the lock file when the skill has no origin file');
  assert.ok(t.inventory.skillRecords.some((r) => r.name === 'gone'), 'a record of a skill that is no longer there is kept');
  assert.equal(t.find('mcp-server', 'docs', { agent: 'openclaw' }).pin, 'remote');
  const driver = t.find('mcp-server', 'driver', { agent: 'openclaw' });
  assert.equal(driver.runs, 'cua-driver mcp');
  assert.ok(driver.flags.includes('disabled'));
  assert.ok(t.find('hook', 'on-start', { agent: 'openclaw' }).flags.includes('runs-code'));
  assert.equal(t.inventory.items.filter((i) => i.agent === 'openclaw' && i.kind === 'instructions').length, 1);
  assert.equal(t.find('settings-file', 'openclaw.json', { agent: 'openclaw' }).details.extraSkillFolders, 1);
});

test('OpenClaw: skills left under an earlier name are listed even when OpenClaw is gone', () => {
  const t = build({ extra: { '.moltbot/skills/old/SKILL.md': '---\nname: old\ndescription: Old\n---\nx\n' } });
  assert.equal(t.inventory.agents.find((a) => a.id === 'openclaw').found, false);
  assert.deepEqual(t.names('skill', { agent: 'openclaw' }), ['old']);
});
