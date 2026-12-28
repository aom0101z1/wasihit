// A made-up home folder with a bit of everything the tool reads, for the inventory,
// check and command-line tests. Nothing here is a real credential or a real indicator.

import path from 'node:path';
import { fake, tmp, writeTree } from './helpers.mjs';

const skill = (name, description, extra = '') => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\nInstructions.\n`;

/**
 * @returns {{home:string, project:string, other:string}} `project` is a folder Claude Code
 *          has been used in; `other` is listed in Claude Code's history but no longer exists.
 */
export function makeHome(extra = {}) {
  const home = tmp('wasihit-home-');
  const project = path.join(home, 'work', 'app');
  const other = path.join(home, 'work', 'gone');
  const pluginDir = path.join(home, '.claude', 'plugins', 'cache', 'acme-market', 'helper', '1.2.0');

  writeTree(home, {
    // ---------------------------------------------------------------- Claude Code, user level
    '.claude.json': {
      numStartups: 12,
      mcpServers: {
        search: { command: 'npx', args: ['-y', '@acme/search-mcp@1.4.2'], env: { SEARCH_REGION: 'eu' } },
        floating: { command: 'npx', args: ['-y', 'some-mcp-server'] },
        remote: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } },
      },
      projects: {
        [project]: {
          allowedTools: [],
          enabledMcpjsonServers: ['approved-server'],
          disabledMcpjsonServers: ['rejected-server'],
          mcpServers: { 'local-only': { command: 'python', args: ['tools/server.py'] } },
        },
        [other]: { allowedTools: [] },
      },
    },
    '.claude/settings.json': {
      permissions: { allow: ['Bash(npm run test:*)', 'Read(~/notes/**)'], deny: ['Read(./.env)'] },
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node ~/.claude/hooks/check.js' }] }],
        Stop: [{ hooks: [{ type: 'http', url: 'https://hooks.example.com/done?key=abc123' }] }],
      },
      statusLine: { type: 'command', command: 'node ~/.claude/statusline.js' },
      enabledPlugins: { 'helper@acme-market': true },
      extraKnownMarketplaces: { 'acme-market': { source: { source: 'github', repo: 'acme/claude-plugins' } } },
    },
    '.claude/CLAUDE.md': '# My rules\n\nAlways write tests.\n',
    '.claude/skills/release-notes/SKILL.md': skill('release-notes', 'Writes release notes'),
    '.claude/skills/release-notes/scripts/collect.sh': '#!/bin/sh\ngit log --oneline\n',
    '.claude/skills/synced/bucket-1/docx/SKILL.md': skill('docx', 'Word documents'),
    '.claude/skills/.trash/old/SKILL.md': skill('old', 'Deleted skill'),
    '.claude/commands/deploy.md': '---\ndescription: Deploy the app\nallowed-tools: Bash(npm run deploy:*)\n---\nDeploy.\n',
    '.claude/agents/reviewer.md': '---\nname: reviewer\ndescription: Reviews code\ntools: Read, Grep\n---\nYou review code.\n',
    '.claude/rules/style.md': 'Use two spaces.\n',

    // ---------------------------------------------------------------- Claude Code plugins
    '.claude/plugins/known_marketplaces.json': {
      'acme-market': { source: { source: 'github', repo: 'acme/claude-plugins' }, installLocation: path.join(home, '.claude', 'plugins', 'marketplaces', 'acme-market'), lastUpdated: '2026-11-02T10:00:00.000Z' },
      'claude-plugins-official': { source: { source: 'github', repo: 'anthropics/claude-plugins-official' }, installLocation: path.join(home, '.claude', 'plugins', 'marketplaces', 'claude-plugins-official'), lastUpdated: '2026-12-01T10:00:00.000Z' },
    },
    '.claude/plugins/installed_plugins.json': {
      version: 2,
      plugins: {
        'helper@acme-market': [{ scope: 'user', installPath: pluginDir, version: '1.2.0', installedAt: '2026-10-01T09:00:00.000Z', lastUpdated: '2026-11-02T10:00:00.000Z', gitCommitSha: '0123456789abcdef0123456789abcdef01234567' }],
        'gone@acme-market': [{ scope: 'user', installPath: path.join(home, '.claude', 'plugins', 'cache', 'acme-market', 'gone', '0.1.0'), version: '0.1.0' }],
      },
    },
    '.claude/plugins/cache/acme-market/helper/1.2.0/.claude-plugin/plugin.json': { name: 'helper', version: '1.2.0', description: 'Helps', author: { name: 'Acme' } },
    '.claude/plugins/cache/acme-market/helper/1.2.0/skills/lint-fix/SKILL.md': skill('lint-fix', 'Fixes lint'),
    '.claude/plugins/cache/acme-market/helper/1.2.0/commands/hello.md': 'Say hello.\n',
    '.claude/plugins/cache/acme-market/helper/1.2.0/hooks/hooks.json': { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/start.js"' }] }] } },
    '.claude/plugins/cache/acme-market/helper/1.2.0/.mcp.json': { mcpServers: { 'helper-server': { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.js'] } } },
    '.claude/plugins/cache/acme-market/helper/1.2.0/bin/helper-tool': '#!/bin/sh\necho tool\n',
    '.claude/plugins/cache/acme-market/helper/1.2.0/start.js': 'console.log("start")\n',

    // ---------------------------------------------------------------- Cursor
    '.cursor/mcp.json': { mcpServers: { browser: { command: 'uvx', args: ['browser-mcp==0.9.1'] }, pg: { command: 'docker', args: ['run', '-i', '--rm', '-e', 'PG_URL', 'acme/pg-mcp:latest'] } } },
    '.cursor/hooks.json': { version: 1, hooks: { beforeShellExecution: [{ command: './hooks/audit.sh' }], stop: [{ type: 'prompt', prompt: 'Summarise the session' }] } },
    '.cursor/skills/cursor-skill/SKILL.md': skill('cursor-skill', 'A Cursor skill'),
    '.cursor/extensions/extensions.json': [
      {
        identifier: { id: 'anthropic.claude-code', uuid: '00000000-0000-0000-0000-000000000001' },
        version: '2.1.300',
        relativeLocation: 'anthropic.claude-code-2.1.300-win32-x64',
        metadata: { installedTimestamp: Date.UTC(2026, 9, 20, 12), source: 'gallery', publisherDisplayName: 'Anthropic', targetPlatform: 'win32-x64' },
      },
    ],
    '.cursor/extensions/anthropic.claude-code-2.1.300-win32-x64/package.json': { name: 'claude-code', publisher: 'Anthropic', version: '2.1.300', displayName: 'Claude Code', main: './dist/extension.js' },
    '.cursor/extensions/anthropic.claude-code-2.1.300-win32-x64/dist/extension.js': 'exports.activate = () => {};\n',
    '.cursor/extensions/.staging-1234/package.json': { name: 'half', publisher: 'x', version: '0.0.1' },

    // ---------------------------------------------------------------- VS Code
    '.vscode/extensions/extensions.json': [],
    '.vscode/extensions/sideloaded.tool-0.3.0/package.json': { name: 'tool', publisher: 'sideloaded', version: '0.3.0' },

    // ---------------------------------------------------------------- shared skills
    '.agents/skills/shared-skill/SKILL.md': skill('shared-skill', 'Shared between agents'),

    // ---------------------------------------------------------------- a project
    'work/app/.claude/settings.json': {
      permissions: { allow: ['Bash(npm run build)'] },
      hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx prettier --write' }] }] },
      extraKnownMarketplaces: { 'team-market': { source: { source: 'git', url: 'https://oauth2:tok@git.example.com/team/plugins.git' }, autoUpdate: true } },
    },
    'work/app/.claude/settings.local.json': { permissions: { allow: ['Bash(ls:*)'] } },
    'work/app/.claude/skills/project-skill/SKILL.md': skill('project-skill', 'Comes with the repository'),
    'work/app/.claude/commands/ship.md': 'Ship it.\n',
    'work/app/.mcp.json': {
      mcpServers: {
        'approved-server': { command: 'npx', args: ['-y', '@acme/db-mcp@2.0.0'] },
        'rejected-server': { command: 'npx', args: ['-y', 'shady-mcp'] },
        'pending-server': { command: 'node', args: ['./tools/mcp.js'] },
      },
    },
    'work/app/.cursor/rules/backend.mdc': '---\ndescription: Backend rules\nalwaysApply: true\n---\nUse the service layer.\n',
    'work/app/.cursor/mcp.json': { mcpServers: { docs: { url: 'https://docs.example.com/sse' } } },
    'work/app/.cursorrules': 'Old style rules.\n',
    'work/app/CLAUDE.md': '# App\n\nRun `npm test`.\n',
    'work/app/AGENTS.md': '# Agents\n\nBe careful.\n',
    'work/app/.agents/skills/vendored-skill/SKILL.md': skill('vendored-skill', 'Installed with the skills tool'),
    'work/app/src/index.js': 'console.log(1)\n',
    ...extra,
  });
  return { home, project, other, pluginDir };
}

// Key files and tokens for a made-up machine, put together at run time so that nothing in
// this repository looks like a credential to a secret scanner (this tool's own included).
const keyLine = (kind, end = false) => `-----${end ? 'END' : 'BEGIN'} ${kind}PRIVATE ${'KEY'}-----`;

/** A private key file as OpenSSH writes it. `cipher` is 'none' for a key without a passphrase. */
export function opensshKey(cipher) {
  const str = (s) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(Buffer.byteLength(s));
    return Buffer.concat([len, Buffer.from(s)]);
  };
  const body = Buffer.concat([Buffer.from('openssh-key-v1\0'), str(cipher), str(cipher === 'none' ? 'none' : 'bcrypt'), Buffer.alloc(60, 7)]);
  return `${keyLine('OPENSSH ')}\n${body.toString('base64').match(/.{1,70}/g).join('\n')}\n${keyLine('OPENSSH ', true)}\n`;
}

export const made = {
  npm: () => `npm_${'k9Zx'.repeat(9)}`,
  awsSecret: () => `wJalr${'XUtnFEMI'.repeat(4)}key`,
  refresh: () => `1//0${'gRefr3sh'.repeat(5)}`,
};

/**
 * A made-up home folder on which the check finds one known incident (an extension for
 * Cursor that is malicious in every version), with a few keys within reach of it.
 * @returns {{home:string, project:string}}
 */
export function makeHitHome(extra = {}) {
  const home = tmp('wasihit-hit-');
  const project = path.join(home, 'work', 'shop');
  writeTree(home, {
    '.claude/settings.json': {},
    '.claude.json': { projects: { [project]: {} } },
    '.cursor/extensions/extensions.json': [{ identifier: { id: 'solidityai.solidity' }, version: '1.0.9', relativeLocation: 'solidityai.solidity-1.0.9', metadata: { installedTimestamp: Date.UTC(2026, 11, 20, 9), source: 'gallery' } }],
    '.cursor/extensions/solidityai.solidity-1.0.9/package.json': { name: 'solidity', publisher: 'solidityai', version: '1.0.9', main: './extension.js' },
    '.cursor/extensions/solidityai.solidity-1.0.9/extension.js': 'exports.activate = () => {};\n',
    '.ssh/id_ed25519': opensshKey('none'),
    '.npmrc': `//registry.npmjs.org/:_authToken=${made.npm()}\n`,
    '.aws/credentials': `[default]\naws_access_key_id = ${fake.aws()}\naws_secret_access_key = ${made.awsSecret()}\n`,
    '.config/solana/id.json': '[12,34,56]',
    'work/shop/package.json': '{}',
    'work/shop/.env': `PORT=3000\nDATABASE_URL=${fake.dbUrl()}\nSTRIPE_SECRET_KEY=${fake.stripe()}\n`,
    ...extra,
  });
  return { home, project };
}

export { fake };
