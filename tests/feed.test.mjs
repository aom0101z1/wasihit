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
