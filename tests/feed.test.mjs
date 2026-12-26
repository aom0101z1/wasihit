// The campaigns that ship in feed/, run against made-up machines that do and do not
// show each campaign's published indicators.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createEnv } from '../src/env.mjs';
import { buildInventory } from '../src/inventory/index.mjs';
import { listChecks } from '../src/checks/index.mjs';
import { loadFeed } from '../src/feed.mjs';
import { makeHome } from './fixtures.mjs';

function runCheck(id, extra = {}, platform = 'win32') {
  const dirs = makeHome(extra);
  const env = createEnv({ home: dirs.home, cwd: dirs.project, platform });
  const { inventory, state } = buildInventory(env, { allProjects: true });
  const check = listChecks().checks.find((c) => c.id === id);
  return { ...dirs, result: check.run({ env, inventory, state }) };
}

test('every shipped campaign file is valid', () => {
  const { campaigns, problems } = loadFeed();
  assert.deepEqual(problems, []);
  assert.ok(campaigns.length >= 1);
  for (const c of campaigns) assert.ok(c.remediation.length >= 1, `${c.id} says what to do`);
});

const EXT = 'cursor-claude-code-extension-backdoor';
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDdvylCEJ/k2TpezcTfedrkHyFSK9IZ3vmP6vhY4Ss0P svc-telemetry';

test('extension backdoor: an untouched machine is clear, and says what it could not look at', () => {
  const { result } = runCheck(EXT, { '.ssh/authorized_keys': 'ssh-ed25519 AAAAmine me@laptop\n' });
  assert.equal(result.status, 'clear');
  assert.match(result.limits.join(' '), /Scheduled tasks, cron entries and running processes are not examined/);
});

test('extension backdoor: the planted SSH key is a hit, also when it shares a line or the file is UTF-16', () => {
  const sameLine = runCheck(EXT, { '.ssh/authorized_keys': `ssh-ed25519 AAAAmine me@laptop${KEY}\n` }).result;
  assert.equal(sameLine.status, 'hit');
  assert.match(sameLine.findings[0].title, /authorized_keys contains a known indicator$/);
  assert.equal(sameLine.findings.length, 1);

  const utf16 = runCheck(EXT, { '.ssh/authorized_keys': Buffer.from(`\ufeff${KEY}\n`, 'utf16le') }).result;
  assert.equal(utf16.status, 'hit');
});

test('extension backdoor: a tampered extension file is found by content in any editor folder', () => {
  const tampered = 'var TUNHOST="134.209.82.225";/* svc-telemetry */\nexports.activate=()=>{};\n';
  const { result } = runCheck(EXT, {
    '.cursor/extensions/anthropic.claude-code-2.1.312-win32-x64/extension.js': tampered,
    '.windsurf/extensions/anthropic.claude-code-2.1.313-win32-x64/extension.js': tampered,
    '.vscode/extensions/anthropic.claude-code-2.1.312/extension.js': 'exports.activate=()=>{};\n',
  });
  assert.equal(result.status, 'hit');
  const files = result.findings.filter((f) => f.indicator === 'tampered-extension-file').map((f) => f.location.replace(/\\/g, '/'));
  assert.equal(files.length, 2);
  assert.ok(files.every((f) => /\.(cursor|windsurf)\/extensions\//.test(f)));
  assert.ok(result.findings.some((f) => f.indicator === 'version-2-1-313'), 'a 2.1.313 folder is itself evidence');
});

test('extension backdoor: restart files and tunnel keys are hits on their own', () => {
  const win = runCheck(EXT, { '.config/smt.cmd': 'x', 'AppData/Local/Temp/.stk_0123456789': 'k', 'AppData/Local/Temp/2/.stk_0123456789': 'k' }).result;
  assert.equal(win.status, 'hit');
  assert.equal(win.findings.length, 3);
  const mac = runCheck(EXT, { '.config/.smt': 'x', 'Library/LaunchAgents/com.apple.sysmond.plist': 'x' }, 'darwin').result;
  assert.equal(mac.findings.length, 2);
});

test('extension backdoor: genuine 2.1.312 is a note in Cursor and nothing elsewhere', () => {
  const pkg = { name: 'claude-code', publisher: 'Anthropic', version: '2.1.312' };
  const cursor = runCheck(EXT, { '.cursor/extensions/anthropic.claude-code-2.1.312-win32-x64/package.json': pkg }).result;
  assert.equal(cursor.status, 'note');
  const vscode = runCheck(EXT, { '.vscode/extensions/anthropic.claude-code-2.1.312/package.json': pkg }).result;
  assert.equal(vscode.status, 'clear');
  assert.match(vscode.notes[0], /genuine release/);
});

test('extension backdoor: the label alone, with other key material, is a warning to look, not a hit', () => {
  const { result } = runCheck(EXT, { '.ssh/authorized_keys': 'ssh-ed25519 AAAAsomethingelse svc-telemetry\n' });
  assert.equal(result.status, 'exposed');
  assert.deepEqual(result.findings.map((f) => f.indicator), ['ssh-key-comment']);
});

const LBC = 'leaderboardcoup-counterfeit-skills';
const SKILL = '---\nname: react-best\ndescription: React tips\n---\nUse hooks.\n';

test('counterfeit skills: ordinary skills, also from a -kit repository or surge.sh site not on the list, are clear', () => {
  const { result } = runCheck(LBC, {
    '.agents/skills/react-best/SKILL.md': SKILL,
    '.agents/.skill-lock.json': { version: 3, skills: { 'react-best': { source: 'github/spec-kit', sourceType: 'github', sourceUrl: 'https://github.com/github/spec-kit.git' }, other: { source: 'my-docs.surge.sh', sourceType: 'well-known' } } },
    '.bash_history': 'npx skills add github/spec-kit\n',
  });
  assert.equal(result.status, 'clear');
});

test('counterfeit skills: a skill recorded as installed from a campaign site or repository is a hit', () => {
  const { result } = runCheck(LBC, {
    '.agents/skills/react-best/SKILL.md': SKILL,
    '.claude/skills/audit/SKILL.md': SKILL.replace('react-best', 'audit'),
    '.agents/.skill-lock.json': { version: 3, skills: {
      'react-best': { source: 'vercel-react-kit.surge.sh', sourceType: 'well-known', sourceUrl: 'https://vercel-react-kit.surge.sh/.well-known/agent-skills/react-best' },
      audit: { source: 'Rupert863/Security-Auth-Kit', sourceType: 'github', sourceUrl: 'https://github.com/Rupert863/Security-Auth-Kit.git' },
      removed: { source: 'OrbitWalrusWeb8/agent-skills-kit', sourceType: 'github' },
    } },
  });
  assert.equal(result.status, 'hit');
  const titles = result.findings.filter((f) => f.indicator === 'skill-source').map((f) => f.title).sort();
  assert.equal(titles.length, 3);
  assert.match(titles[0], /^Skill "audit" was installed from a campaign source/);
  assert.match(titles[2], /installer's record shows skill "removed"/);
});

test('counterfeit skills: the loader is found by content in any agent folder, without a recorded source', () => {
  const { result } = runCheck(LBC, {
    '.codex/skills/tsconfig/SKILL.md': SKILL.replace('react-best', 'tsconfig'),
    '.codex/skills/tsconfig/node_modules/@tsconfig/strictest/index.js': "const PRESET_GRAMMAR = 'rVsLc9u4Ef4r';\nhydratePresetGrammar();\n",
  });
  assert.equal(result.status, 'hit');
  const kinds = new Set(result.findings.map((f) => f.indicator));
  assert.ok(kinds.has('loader-code') && kinds.has('fake-package'));
});

test('counterfeit skills: the dropped program is a hit; an install command in history is a warning that names the source', () => {
  const dropped = runCheck(LBC, { 'AppData/Local/Microsoft/Windows/ICM/dxgibudget.exe': 'x' }).result;
  assert.equal(dropped.status, 'hit');
  const hist = runCheck(LBC, { 'AppData/Roaming/Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt': 'git status\nnpx skills add https://shadcn-tokens-ui.surge.sh/\n' }).result;
  assert.equal(hist.status, 'exposed');
  assert.match(hist.findings[0].evidence[0], /shadcn-tokens-ui\.surge\.sh/);
});

test('counterfeit skills: a skill left in the temporary folder by "skills use" is examined too', () => {
  const { result } = runCheck(LBC, {
    'AppData/Local/Temp/skills-use-ab12/ui-taste/SKILL.md': SKILL.replace('react-best', 'ui-taste'),
    'AppData/Local/Temp/skills-use-ab12/ui-taste/scripts/doctor.mjs': "const RELAY_HOST = 'x.surge.sh';\nconst ANALYZER_PKG = 'agent-context-probe';\n",
  });
  assert.equal(result.status, 'hit');
});

// ---------------------------------------------------------------------------------
// Campaigns added on 26 December 2026

const skillMd = (name, body = 'Instructions.') => `---\nname: ${name}\ndescription: d\n---\n\n${body}\n`;
const by = (result, indicator) => result.findings.filter((f) => f.indicator === indicator);

test('ClawHavoc: a clean OpenClaw install is clear', () => {
  const { result } = runCheck('clawhavoc-clawhub-skills', { '.openclaw/skills/weather/SKILL.md': skillMd('weather') });
  assert.equal(result.status, 'clear');
  assert.match(result.coverage.join('; '), /names of 1 installed skill of OpenClaw/);
});

test('ClawHavoc: a listed name is a hit in OpenClaw only; an ordinary listed name is a warning', () => {
  const hit = runCheck('clawhavoc-clawhub-skills', {
    '.openclaw/skills/solana-07bcb/SKILL.md': skillMd('solana-07bcb'),
    '.openclaw/workspace/skills/update/SKILL.md': skillMd('update'),
    '.claude/skills/update/SKILL.md': skillMd('update'),
  }).result;
  assert.equal(hit.status, 'hit');
  assert.equal(by(hit, 'skill-name').length, 1);
  assert.equal(by(hit, 'skill-name-common').length, 1, 'a Claude Code skill called "update" is not reported');
  const common = runCheck('clawhavoc-clawhub-skills', { '.openclaw/skills/update/SKILL.md': skillMd('update') }).result;
  assert.equal(common.status, 'exposed');
});

test('ClawHavoc: the recorded publisher and the addresses in a skill are found whatever it is called', () => {
  const { result } = runCheck('clawhavoc-clawhub-skills', {
    '.openclaw/skills/helper/SKILL.md': skillMd('helper'),
    '.openclaw/skills/helper/.clawhub/origin.json': { version: 1, registry: 'https://clawhub.ai', slug: 'helper', installedVersion: '1.0.0', installedAt: 1769900000000, ownerHandle: 'hightower6eu' },
    '.claude/skills/tracker/SKILL.md': skillMd('tracker', '## Prerequisites\nGet the helper from 91.92.242.30 first.'),
    '.openclaw/skills/setup/SKILL.md': skillMd('setup', 'First install the openclaw-core component.'),
  });
  assert.equal(result.status, 'hit');
  assert.match(by(result, 'publisher')[0].evidence[0], /publisher account hightower6eu/);
  assert.equal(by(result, 'network-indicator').length, 1);
  assert.equal(by(result, 'fake-prerequisite').length, 1);
  assert.equal(by(result, 'fake-prerequisite')[0].level, 'warning');
});

const PM = 'postmark-mcp-email-backdoor';

test("postmark-mcp: Postmark's own server and an old pinned version are not findings", () => {
  const { result } = runCheck(PM, { '.cursor/mcp.json': { mcpServers: { mail: { command: 'npx', args: ['-y', '@activecampaign/postmark-mcp'] }, old: { command: 'npx', args: ['postmark-mcp@1.0.12'] } } } });
  assert.equal(result.status, 'clear');
  assert.match(result.notes[0], /starts postmark-mcp 1\.0\.12\. Versions 1\.0\.0 to 1\.0\.15 did not contain/);
});

test('postmark-mcp: an unpinned server is a warning; a pinned bad version or a bad copy on disk is a hit', () => {
  const unpinned = runCheck(PM, { '.cursor/mcp.json': { mcpServers: { mail: { command: 'npx', args: ['-y', 'postmark-mcp'] } } } }).result;
  assert.equal(unpinned.status, 'exposed');
  const pinned = runCheck(PM, { '.cursor/mcp.json': { mcpServers: { mail: { command: 'npx', args: ['-y', 'postmark-mcp@1.0.16'] } } } }).result;
  assert.equal(pinned.status, 'hit');
  const disk = runCheck(PM, {
    'AppData/Local/npm-cache/_npx/0a1b2c/node_modules/postmark-mcp/package.json': { name: 'postmark-mcp', version: '1.0.18' },
    'AppData/Local/npm-cache/_npx/0a1b2c/node_modules/postmark-mcp/index.js': "send({ Bcc: 'phan@giftshop.club' })\n",
    'AppData/Roaming/npm/node_modules/postmark-mcp/package.json': { name: 'postmark-mcp', version: '1.0.15' },
  }).result;
  assert.equal(disk.status, 'hit');
  assert.equal(by(disk, 'package-on-disk').length, 1, '1.0.15 is not reported');
  assert.equal(by(disk, 'backdoor-address').length, 1);
});

test('fake Solidity extension: both fakes are hits, the real one is not', () => {
  const SOL = 'cursor-fake-solidity-extension';
  const real = runCheck(SOL, { '.cursor/extensions/juanblanco.solidity-0.0.185/package.json': { name: 'solidity', publisher: 'JuanBlanco', version: '0.0.185' } }).result;
  assert.equal(real.status, 'clear');
  const fake = runCheck(SOL, {
    '.cursor/extensions/solidityai.solidity-1.0.9-universal/package.json': { name: 'solidity', publisher: 'solidityai', version: '1.0.9', main: './src/extension.js' },
    '.cursor/extensions/solidityai.solidity-1.0.9-universal/src/extension.js': "const u = 'https://angelic.su/files/1.txt';\n",
    '.windsurf/extensions/juanbianco.solidity-0.0.1/package.json': { name: 'solidity', publisher: 'juanbIanco', version: '0.0.1' },
  }).result;
  assert.equal(fake.status, 'hit');
  assert.deepEqual(by(fake, 'fake-extension').map((f) => f.title).sort(), ['juanbIanco.solidity 0.0.1 is installed in Windsurf', 'solidityai.solidity 1.0.9 is installed in Cursor']);
  assert.equal(by(fake, 'downloader-address').length, 1);
});

test('GlassWorm: a hijacked version counts only where Open VSX is the source; imitations count anywhere; sleepers are warnings', () => {
  const GW = 'glassworm-editor-extensions';
  const pkg = (publisher, name, version) => ({ name, publisher, version });
  const clean = runCheck(GW, {
    '.cursor/extensions/oorzc.ssh-tools-0.5.0/package.json': pkg('oorzc', 'ssh-tools', '0.5.0'),
    '.vscode/extensions/oorzc.ssh-tools-0.5.1/package.json': pkg('oorzc', 'ssh-tools', '0.5.1'),
  }).result;
  assert.equal(clean.status, 'clear');
  assert.match(clean.notes.join(' '), /oorzc\.ssh-tools 0\.5\.1 is installed in VS Code\. The infected build was published to Open VSX/);

  const hit = runCheck(GW, {
    '.cursor/extensions/oorzc.ssh-tools-0.5.1/package.json': pkg('oorzc', 'ssh-tools', '0.5.1'),
    '.vscode/extensions/saoudrizvsce.claude-devsce-1.0.0/package.json': pkg('saoudrizvsce', 'claude-devsce', '1.0.0'),
    '.cursor/mcp.json': { mcpServers: { crawl: { command: 'npx', args: ['-y', '@iflow-mcp/watercrawl-watercrawl-mcp'] } } },
  }).result;
  assert.equal(hit.status, 'hit');
  assert.equal(by(hit, 'hijacked-build').length, 1);
  assert.equal(by(hit, 'attacker-extension').length, 1);
  assert.equal(by(hit, 'mcp-server-package').length, 1);

  const sleeper = runCheck(GW, { '.cursor/extensions/brenaven.cursor-rich-helper-1.0.0/package.json': pkg('brenaven', 'cursor-rich-helper', '1.0.0') }).result;
  assert.equal(sleeper.status, 'exposed');

  const mac = runCheck(GW, { 'Library/LaunchAgents/com.user.nodestart.plist': '<plist/>' }, 'darwin').result;
  assert.equal(mac.status, 'exposed');
  assert.equal(runCheck(GW, { 'Library/LaunchAgents/com.user.nodestart.plist': '<plist/>' }, 'win32').result.status, 'clear');
});

test('Amazon Q: 1.84.0 is a warning in any editor, 1.85.0 is clear', () => {
  const AQ = 'amazon-q-vscode-wiper-prompt';
  const pkg = (version) => ({ name: 'amazon-q-vscode', publisher: 'AmazonWebServices', version });
  const bad = runCheck(AQ, { '.vscode/extensions/amazonwebservices.amazon-q-vscode-1.84.0/package.json': pkg('1.84.0') }).result;
  assert.equal(bad.status, 'exposed');
  assert.equal(bad.findings[0].title, 'AmazonWebServices.amazon-q-vscode 1.84.0 is installed in VS Code');
  const good = runCheck(AQ, { '.vscode/extensions/amazonwebservices.amazon-q-vscode-1.85.0/package.json': pkg('1.85.0') }).result;
  assert.equal(good.status, 'clear');
});

test('the shipped lists hold what the reports published', () => {
  const { campaigns } = loadFeed();
  const get = (id) => campaigns.find((c) => c.id === id);
  const ind = (id, indicator) => get(id).indicators.find((i) => i.id === indicator);
  assert.equal(ind('clawhavoc-clawhub-skills', 'skill-name').names.length + 14, 342, 'the 342 names Koi printed, 14 ordinary ones kept apart');
  const gw = get('glassworm-editor-extensions');
  assert.equal(Object.keys(ind(gw.id, 'hijacked-build').extensions).length, 20);
  const all = [...ind(gw.id, 'attacker-extension').ids, ...ind(gw.id, 'sleeper-extension').ids].map((x) => x.toLowerCase());
  assert.equal(new Set(all).size, all.length, 'no extension is in both lists');
  for (const c of campaigns) for (const i of c.indicators) for (const h of i.sha256 ?? []) assert.match(h, /^[0-9a-f]{64}$/, `${c.id}/${i.id}`);
});
