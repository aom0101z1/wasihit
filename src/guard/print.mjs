// Guard, part 5: what `wasihit guard` prints. It installs nothing: it shows the entries to
// add to the agent's settings, what is already set up on this machine, and what the guard
// can and cannot do.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isFile, stat } from '../util/fs.mjs';
import { plural, wrap } from '../util/format.mjs';
import { guardEnv, guardedPlaces } from './places.mjs';

const WIDTH = 100;
/** The first Claude Code version that calls a hook for the commands a skill runs while it loads. */
export const MIN_CLAUDE_CODE = '2.1.332';
/** Tools whose calls go to the guard. A `Bash` matcher also covers the commands Claude Code runs to watch something. */
export const TOOLS = 'Bash|PowerShell|Read|Edit|Write|NotebookEdit|Grep|WebFetch|ReadMcpResourceTool';
/** Folders that package runners clear on their own: a guard that points into one stops working without notice. */
const TEMPORARY = /[\\/](?:_npx|dlx-[^\\/]+|dlx|bunx-[^\\/]+|\.bun[\\/]install[\\/]cache)[\\/]/i;
const IS_GUARD = /wasihit(?:\.mjs)?["']?\s+guard\s+--hook\b/i;

/** Where this copy of wasihit starts from, with forward slashes (which Node accepts on every platform). */
export function handlerPath() {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'wasihit.mjs').split(path.sep).join('/');
}

/** A place as a Claude Code permission rule: `~/…` inside the home folder, `//…` from the root of the disk. */
function readRule(place, isDir, g) {
  const inHome = g.home && place.key.startsWith(`${g.home}/`);
  const where = inHome ? `~/${place.path.slice(g.home.length + 1)}` : `//${place.path.replace(/^([A-Za-z]):/, (_, d) => d.toLowerCase()).replace(/^\//, '')}`;
  return `Read(${where}${isDir ? '/**' : ''})`;
}

/**
 * @param {{env:object, inventory:object}} ctx
 * @param {{incidents:number, handler?:string}} [opts]
 */
export function guardPlan(ctx, opts = {}) {
  const { env, inventory: inv } = ctx;
  const g = guardEnv(env);
  const places = guardedPlaces(g);
  const handler = opts.handler ?? handlerPath();
  const hook = { type: 'command', command: 'node', args: [handler, 'guard', '--hook'], timeout: 10, onFailure: 'block' };

  // Deny rules for the credential places that exist here today. They cover what a hook does
  // not see (a file attached with @) and they still hold when hooks are switched off.
  const deny = [];
  let present = 0;
  for (const place of places) {
    const s = stat(place.path);
    if (!s) continue;
    present += 1;
    if (place.tier !== 'deny') continue;
    const rule = readRule(place, s.isDirectory(), g);
    if (!deny.includes(rule)) deny.push(rule);
  }

  const settings = {
    ...(deny.length ? { permissions: { deny } } : {}),
    hooks: {
      PreToolUse: [
        { matcher: TOOLS, hooks: [hook] },
        { matcher: 'mcp__.*', hooks: [hook] },
      ],
      PreSkillShellCommand: [{ matcher: 'Bash|PowerShell', hooks: [hook] }],
    },
  };

  // What is set up already.
  const byFile = new Map();
  for (const item of inv.ofKind('hook')) {
    if (item.agent !== 'claude-code' || !IS_GUARD.test(item.runs ?? '')) continue;
    if (!byFile.has(item.path)) byFile.set(item.path, { file: env.display(item.path), events: [], failsClosed: true, missing: null });
    const entry = byFile.get(item.path);
    if (item.details?.event && !entry.events.includes(item.details.event)) entry.events.push(item.details.event);
    if (item.details?.onFailure !== 'block') entry.failsClosed = false;
    // `node <file> guard --hook`: is the file still there?
    const m = /^node\s+(.+?)\s+guard\s+--hook\b/.exec(item.runs);
    if (m && !isFile(m[1].replace(/^["']|["']$/g, ''))) entry.missing = env.display(m[1].replace(/^["']|["']$/g, ''));
  }
  const settingsFiles = inv.ofKind('settings-file').filter((i) => i.agent === 'claude-code');
  const status = {
    claudeCode: (inv.agents ?? []).some((a) => a.id === 'claude-code' && a.found),
    installed: [...byFile.values()],
    hooksOff: settingsFiles.filter((i) => i.details?.hooksOff === true).map((i) => env.display(i.path)),
    managedHooksOnly: settingsFiles.some((i) => i.details?.managedHooksOnly === true),
  };

  return {
    handler,
    temporary: TEMPORARY.test(handler),
    settingsFile: env.display(path.join(env.claudeDir, 'settings.json')),
    settings,
    status,
    places: { known: places.length, present },
    incidents: opts.incidents ?? 0,
  };
}

/**
 * The entries as JSON text to paste. The handler is the same in all three places, so it is
 * written on one line each time; the rest is laid out as usual.
 */
export function settingsText(settings) {
  const MARK = '@@wasihit-guard-handler@@';
  let handler = null;
  const marked = JSON.stringify(
    settings,
    (key, value) => {
      if (key === 'hooks' && Array.isArray(value)) {
        handler ??= value[0];
        return [MARK];
      }
      return value;
    },
    2,
  );
  if (!handler) return marked;
  const flat = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));
  const line = `{ ${Object.entries(handler).map(([k, v]) => `${JSON.stringify(k)}: ${flat(v)}`).join(', ')} }`;
  return marked.replace(new RegExp(`\\[\\s*"${MARK}"\\s*\\]`, 'g'), () => `[${line}]`);
}

/** The plan without anything that only makes sense on screen. */
export function publicPlan(plan) {
  const { temporary, ...rest } = plan;
  return { ...rest, handlerIsTemporary: temporary, settings: temporary ? null : plan.settings, minimumClaudeCode: MIN_CLAUDE_CODE };
}

export function renderGuard(plan, version, style) {
  const out = [];
  const para = (text, indent = '') => out.push(wrap(text, WIDTH, indent));
  const title = (text) => out.push('', style.bold(text));
  const row = (label, text) => out.push(`  ${style.bold(label.padEnd(10))}${wrap(text, WIDTH, ' '.repeat(12)).slice(12)}`);
  const warn = (text) => out.push(wrap(`${style.yellow('!!')} ${text}`, WIDTH, '  ', '     '));

  out.push(`${style.bold(`wasihit ${version}`)}  ${style.dim('guard · prints only · changes nothing · nothing leaves this machine')}`, '');
  para(
    `A guard for Claude Code. Before the agent runs a command, opens a file, fetches a web address or calls an MCP tool, Claude Code hands the action to wasihit and waits for the answer. wasihit answers from what it already knows: where credentials are kept on a machine, and the sources named in the ${plural(plan.incidents, 'incident')} of its feed.`,
  );

  title('WHAT THE GUARD DOES');
  row('Blocks', 'reading, searching or changing private keys, cloud and package-registry logins, agent sign-ins and wallet files, whether through a file tool, a shell command or an MCP call');
  row('Blocks', 'commands, web addresses and MCP calls that name a source from a known incident: a package and version, an editor extension, a repository, an address');
  row('Asks you', 'before .env files, config files that can hold a login (~/.npmrc, ~/.kube/config, ~/.docker/config.json and others), browser profiles, commands that print a login (gh auth token, aws configure export-credentials and others), and changes to the agent\'s own settings. Where nobody would be asked (bypass mode, a command a skill runs while it loads) these are blocked instead');
  row('Stays out', 'of everything else. It never approves an action, so the agent\'s own permission questions keep working as before');

  title('ON THIS MACHINE');
  out.push(`  ${'Guarded places'.padEnd(16)}${plan.places.known} known locations, ${plan.places.present} of them ${plan.places.present === 1 ? 'exists' : 'exist'} here today`);
  const s = plan.status;
  if (s.installed.length === 0) out.push(`  ${'Claude Code'.padEnd(16)}${s.claudeCode ? 'no guard is set up yet' : 'not found on this machine'}`);
  for (const i of s.installed) {
    out.push(`  ${'Claude Code'.padEnd(16)}${style.green('guard set up')} in ${i.file} (${i.events.join(', ')})`);
    if (!i.events.includes('PreToolUse')) warn(`${i.file} has no PreToolUse entry: the agent's own tool calls do not reach the guard.`);
    if (!i.events.includes('PreSkillShellCommand')) warn(`${i.file} has no PreSkillShellCommand entry: commands a skill runs while it loads do not reach the guard.`);
    if (!i.failsClosed) warn(`${i.file}: an entry lacks "onFailure": "block". If the guard cannot run, the action goes ahead.`);
    if (i.missing) warn(`${i.file} points to ${i.missing}, which is not there. Every guarded action is refused until the path is corrected or the entries are removed.`);
  }
  for (const f of s.hooksOff) warn(`${f} sets "disableAllHooks". In a session where that value wins, no hook runs, this guard included.`);
  if (s.managedHooksOnly) warn('This machine\'s managed settings allow managed hooks only. A guard in your own settings will not run; it has to be added to the managed settings.');

  if (plan.temporary) {
    title('TO SET IT UP');
    para(`This copy of wasihit was started from a package runner's temporary folder (${plan.handler}). That folder is cleared without notice, and a guard that points into it would then refuse every action. Install wasihit for good, then run this again:`, '  ');
    out.push('', '    npm install -g wasihit', '    wasihit guard');
  } else {
    title(`TO SET IT UP  ${style.dim(`(Claude Code ${MIN_CLAUDE_CODE} or later; check with "claude --version")`)}`);
    para(`Add this to ${plan.settingsFile}. If the file already has "permissions" or "hooks", add these entries to the lists that are there; do not replace them.`, '  ');
    out.push('');
    for (const line of settingsText(plan.settings).split('\n')) out.push(`    ${line}`);
    out.push('');
    para(
      `${plan.settings.permissions ? 'The "deny" rules name the credential places that exist on this machine today. They cover what the guard is not shown, such as a file you attach with @, and they hold even where hooks are switched off. ' : ''}The "hooks" entries call the guard. It starts with the command "node", so Node.js has to be on the PATH that Claude Code runs with.`,
      '  ',
    );
  }

  title('TO TRY IT');
  out.push('  wasihit guard --try "cat ~/.ssh/id_rsa"');
  para('shows what the guard would answer to a command, with no agent involved and without running it. After setting it up, ask Claude Code to run that same command: it is refused before anything is read.', '      ');

  title('TO REMOVE IT');
  para(`Delete those entries from ${plan.settingsFile}. Do it before you move or uninstall wasihit: the guard is set to block when it cannot run, so a missing file refuses every action.`, '  ');

  title('WHAT IT CANNOT DO');
  const limit = (text) => out.push(wrap(`- ${text}`, WIDTH, '  ', '    '));
  limit('It sees what the agent is about to do. It does not see what an MCP server, an editor extension or another hook does by itself once it is running.');
  limit('A shell command is text, and text can be disguised: a variable, an encoded string, a script that opens the file itself. The guard catches the plain cases. File tools give a path, and a path is judged exactly.');
  limit('A search of a whole folder still reaches the files inside it.');
  limit('A project\'s own settings can switch every hook off, and a plugin that changes Claude Code\'s interface (a "mod") can approve what a hook refused. "wasihit" reports the first; only settings managed by an organisation sit above both.');
  limit('It asks again every time: an answer you give to its question is not remembered.');
  limit('Cursor reads Claude Code\'s settings by default and will call the guard too. That path follows Cursor\'s documentation and has not been tested with Cursor yet. Codex and Gemini CLI are not covered yet.');
  limit('It is not a sandbox. It refuses what it recognises; it does not confine a program that is already running.');
  return out.join('\n');
}

/** What `wasihit guard --try` prints for one verdict. */
export function renderTry(command, verdict, style) {
  const head = verdict.decision === 'deny' ? style.red('Blocked') : verdict.decision === 'ask' ? style.yellow('Asks you first') : style.green('No objection');
  const lines = [`${head}  ${style.dim(command)}`];
  if (verdict.reason) lines.push(wrap(verdict.reason.replace(/^(?:Blocked by )?wasihit guard: /, ''), WIDTH, '  '));
  else lines.push(wrap('The guard has nothing to say about this command. The agent\'s own permission rules decide.', WIDTH, '  '));
  return lines.join('\n');
}
