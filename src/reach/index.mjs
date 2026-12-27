// Reach: what a program started by a coding agent could read on this machine.
//
// The incidents in the feed all end the same way: code that arrived through an agent's
// supply chain (an extension, an MCP server, a skill) ran under the user's account and
// took what it found there. Whether a machine was hit by one of them is one question.
// This module answers the other one: if the next one arrives, what is there to take?
//
// It has two halves. The inventory says how many programs the agents and editors start,
// and how many of those can change without the user choosing it. The catalogue in
// stores.mjs says which credentials sit on the disk in a form such a program could use.
// Nothing is copied, kept or shown: only what kind of thing is where, and how many.

import path from 'node:path';
import { isDir, isFile } from '../util/fs.mjs';
import { gitStatusOf } from '../util/git.mjs';
import { countRunners } from '../inventory/summary.mjs';
import { plural } from '../util/format.mjs';
import { GROUP_ORDER, STORES, browsers, projectEnvFiles, sessionVariables, shellHistory, shellProfiles, walletFiles } from './stores.mjs';

export { GROUPS, GROUP_ORDER } from './stores.mjs';

/** Where the statements about Claude Code below come from. */
export const REACH_SOURCES = [
  { title: 'Claude Code documentation: what the Bash sandbox covers and what runs outside it', url: 'https://code.claude.com/docs/en/sandboxing' },
  { title: 'Claude Code documentation: credentials the sandbox hides by default', url: 'https://code.claude.com/docs/en/sandbox-reference' },
  { title: 'Claude Code documentation: what Read and Edit deny rules cover', url: 'https://code.claude.com/docs/en/permissions' },
];

/** Every location a store may be at on this machine. */
function candidates(env, store) {
  const out = [];
  for (const p of store.paths) {
    const x = env.expand(p);
    if (x) out.push(x);
    // Tools that follow the XDG convention move with XDG_CONFIG_HOME.
    if (p.startsWith('~/.config/') && env.xdgConfig && env.xdgConfig !== path.join(env.home, '.config')) out.push(path.join(env.xdgConfig, p.slice('~/.config/'.length)));
  }
  return [...new Set(out)];
}

/** What stands between those programs and the stores, for the agents whose rules are documented. */
function boundaries(ctx) {
  const { env, inventory: inv } = ctx;
  const out = [];
  if (!(inv.agents ?? []).some((a) => a.id === 'claude-code' && a.found)) return out;
  const own = inv.ofKind('settings-file').filter((i) => i.agent === 'claude-code' && (i.scope === 'user' || i.scope === 'managed'));
  const sandboxOn = own.some((i) => i.details?.sandbox);
  const denyRules = own.reduce((n, i) => n + (i.details?.denyRules ?? 0), 0);
  const hides =
    'hides ~/.ssh, ~/.aws, ~/.config/gcloud, ~/.azure and a few more from the commands Claude runs (Claude Code 2.1.341 and later). npm, GitHub CLI, git, Docker and Kubernetes credentials stay readable unless you add them under sandbox.credentials.files';
  if (env.platform === 'win32') out.push('Claude Code: its Bash sandbox runs on macOS, Linux and WSL2, not on Windows itself. Here nothing confines the commands Claude runs.');
  else if (sandboxOn) out.push(`Claude Code: the Bash sandbox is on. It ${hides}.`);
  else out.push(`Claude Code: the Bash sandbox is off. Switched on ("sandbox": {"enabled": true} in ~/.claude/settings.json), it ${hides}.`);
  out.push(
    `Claude Code: ${denyRules ? `you have ${plural(denyRules, 'deny rule')}. A` : 'a'} deny rule such as Read(~/.ssh/**) stops Claude's own file tools from opening those files. A script, a hook or an MCP server is not stopped by it.`,
  );
  out.push('Claude Code: hooks and local MCP servers run outside the sandbox, with the same access you have. So does an editor extension. For those the only limit is what is on the disk in a usable form.');
  return out;
}

/**
 * @param {{env:object, inventory:import('../inventory/model.mjs').Inventory}} ctx
 * @returns {{runners:{total:number, parts:{one:string, many:string, n:number}[], floating:number, skills:number},
 *            stores:{id:string, group:string, name:string, path:string|null, level:'open'|'guarded', what:string, n?:number, lines?:string[], can:string, fix:string}[],
 *            places:number, open:number, guarded:number, boundaries:string[], limits:string[], sources:object[]}}
 */
export function scanReach(ctx) {
  const { env, inventory: inv } = ctx;
  const stores = [];

  for (const def of STORES) {
    for (const p of candidates(env, def)) {
      if (!(def.dir ? isDir(p) : isFile(p))) continue;
      const found = def.read(p, env);
      if (!found) continue;
      // A reader may bring its own advice, for the case where the store is already protected.
      stores.push({ id: def.id, group: def.group, name: def.name, path: p, can: def.can, fix: def.fix, ...found });
      break; // the first location that holds something speaks for the store
    }
  }

  // The agents' own sign-ins. Their folders are known to the environment, not to the catalogue.
  const signIn = (id, name, file, what, can, fix) => {
    if (isFile(file)) stores.push({ id, group: 'ai', name, path: file, level: 'open', what, can, fix });
  };
  signIn(
    'claude-code-login',
    'Claude Code sign-in',
    path.join(env.claudeDir, '.credentials.json'),
    'your Claude sign-in. Claude Code keeps it in this file on Windows and Linux, and in the Keychain on macOS',
    'use your Claude account as you',
    'This is where Claude Code keeps it, so there is nothing to move: it is listed because every program your agents start can read it. Sign out (/logout) on a machine you stop using.',
  );
  signIn('codex-login', 'Codex sign-in', path.join(env.codexHome, 'auth.json'), 'your sign-in for Codex', 'use your OpenAI account through Codex', 'codex logout removes it on a machine you stop using.');
  signIn('gemini-login', 'Gemini CLI sign-in', path.join(env.geminiHome, 'oauth_creds.json'), 'your Google sign-in for Gemini CLI', "use your Google account's access to Gemini", 'Delete the file to sign out on a machine you stop using.');

  const tracked = (file) => {
    const git = gitStatusOf(file, env);
    return Boolean(git.inRepo && git.tracked);
  };
  for (const extra of [shellHistory(env), shellProfiles(env), sessionVariables(env), projectEnvFiles(env, inv.projects, tracked), ...browsers(env), walletFiles(env)]) {
    if (extra) stores.push(extra);
  }

  // By group, and inside a group the ones usable as they are first.
  const rank = (s) => GROUP_ORDER.indexOf(s.group) * 2 + (s.level === 'open' ? 0 : 1);
  const order = new Map(stores.map((s, i) => [s, i]));
  stores.sort((a, b) => rank(a) - rank(b) || order.get(a) - order.get(b));

  return {
    runners: countRunners(inv),
    stores,
    // The catalogue, three agent sign-ins, and the seven places examined by their own functions.
    places: STORES.length + 3 + 7,
    open: stores.filter((s) => s.level === 'open').length,
    guarded: stores.filter((s) => s.level === 'guarded').length,
    boundaries: boundaries(ctx),
    limits: [
      'Secrets kept in the system credential store (Keychain, Windows Credential Manager, a Linux keyring) are not listed. That is the better place for them: a program that only copies files gets nothing, although one running as you can still ask the store for some of them.',
      'Only the usual locations are examined. A key saved somewhere else on the disk is not found.',
      'Whether a credential still works, and what it is allowed to do, cannot be told from here.',
    ],
    sources: REACH_SOURCES,
  };
}

/** The result with paths written from ~, for --json. */
export function publicReach(reach, env) {
  return { ...reach, stores: reach.stores.map((s) => ({ ...s, path: s.path ? env.display(s.path) : null })) };
}

/** The few numbers and names that fit in the result of a check. */
export function reachSummary(reach) {
  return {
    programs: reach.runners.total,
    canChange: reach.runners.floating,
    usableAsIs: reach.stores.filter((s) => s.level === 'open').map((s) => s.name),
    protected: reach.stores.filter((s) => s.level === 'guarded').map((s) => s.name),
    placesExamined: reach.places,
  };
}
