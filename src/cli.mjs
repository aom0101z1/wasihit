// Command line. Everything here is synchronous: read, compare, print, exit.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createEnv } from './env.mjs';
import { buildInventory, publicItem } from './inventory/index.mjs';
import { exitCodeFor, listChecks, runChecks } from './checks/index.mjs';
import { publicReach, reachSummary, scanReach } from './reach/index.mjs';
import { buildRecovery, publicRecovery } from './recover/index.mjs';
import { renderBrief, renderCampaigns, renderChecks, renderInventory, renderReach, renderReachBrief, renderRecover, renderRecoverBrief } from './report/text.mjs';
import { LANGUAGES, renderHtml } from './report/html.mjs';
import { writeReport } from './util/write.mjs';
import { jsonText, makeStyle, printable } from './util/format.mjs';
import { readJson } from './util/jsonc.mjs';
import { readStdin, realpathNative } from './util/fs.mjs';
import { loadFeed } from './feed.mjs';
import { canonicalEnv, guardEnv, guardedPlaces } from './guard/places.mjs';
import { compileFeed, decide } from './guard/rules.mjs';
import { runHook } from './guard/hook.mjs';
import { guardPlan, publicPlan, renderGuard, renderTry } from './guard/print.mjs';

const PKG = readJson(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), null) ?? {};
export const VERSION = PKG.version ?? '0.0.0';
/** The day the list of incidents in this copy was last brought up to date (package.json, "listDate"). */
export const LIST_DATE = /^\d{4}-\d{2}-\d{2}$/.test(PKG.listDate ?? '') ? PKG.listDate : null;
/** After this many days the answer says that the list may be missing newer attacks. */
export const LIST_OLD_AFTER_DAYS = 30;

/**
 * How old the list of incidents is. wasihit makes no network connection, so it cannot know
 * whether a newer list exists: it can only say how long ago its own was written.
 * @returns {{date:string, days:number, old:boolean}|null}
 */
export function listAge(now = new Date(), date = LIST_DATE) {
  if (!date) return null;
  const days = Math.floor((now.getTime() - Date.parse(`${date}T00:00:00Z`)) / 86400000);
  if (!Number.isFinite(days)) return null;
  return { date, days, old: days > LIST_OLD_AFTER_DAYS };
}

const HELP = `wasihit ${VERSION}
Was I hit? Checks this machine against known attacks on AI coding agents, lists everything
those agents load, shows what one of them could take, and says what to do after a hit.
Read-only and offline: it reads files, compares, and prints. It writes a file only when
you ask for one with --report.

Usage
  wasihit [check] [id…]     Check for known incidents and risky setup (default). Prints the short
                            answer and what to do next. Name ids to run only those, in full.
  wasihit reach             List the keys and logins a program started by your agents could read.
  wasihit recover           After a hit: which keys to change first, and how to remove what was
                            found on this machine. Prints only: wasihit deletes nothing.
  wasihit scan              List everything your coding agents and editors load.
  wasihit campaigns         List the checks this version runs, with sources.
  wasihit guard             Show how to have Claude Code ask wasihit before it acts. Prints only.

Options
  --project <dir>     Project folder to include (default: the current folder)
  --all-projects      Include every folder Claude Code has been used in (default for check, reach and recover)
  --current-only      Only this machine's own config and the one project folder (default for scan)
  --skip <id>         Leave a check out (repeat the option, or separate ids with commas)
  --no-reach          With check: do not look at the places where credentials are kept
  --details           With check, reach and recover: the full answer, with what was examined and
                      what could not be seen (the default is the short answer and what to do next)
  --all               Do not shorten long lists
  --verbose           Also list what was examined and what could not be read
  --json              Machine-readable output
  --report <file>     Also write the result of the check as a page to open in a browser
                      (a .html file; the only file this tool ever writes)
  --lang <en|es>      Language of that page (default: this machine's language, else English)
  --try <command>     With guard: say what the guard would answer to this shell command
  --no-color          Plain text (also when NO_COLOR is set or output is not a terminal)
  --home <dir>        Examine another home folder, such as a mounted backup
  -h, --help          Show this help
  -v, --version       Show the version

Exit codes
  0  nothing needing action was found    1  a hit or an exposure was found    2  the tool could not run
  (What "reach" lists never changes the exit code. "recover" exits as the check does.)
  "wasihit guard --hook" is what the agent calls. It reads one action on standard input and
  follows the agent's convention: 0 = the answer is on standard output, 2 = blocked.
`;

const OPTIONS = {
  project: { type: 'string' },
  'all-projects': { type: 'boolean' },
  'current-only': { type: 'boolean' },
  skip: { type: 'string', multiple: true },
  'no-reach': { type: 'boolean' },
  details: { type: 'boolean' },
  all: { type: 'boolean' },
  verbose: { type: 'boolean' },
  json: { type: 'boolean' },
  report: { type: 'string' },
  lang: { type: 'string' },
  hook: { type: 'boolean' },
  print: { type: 'boolean' },
  try: { type: 'string' },
  'no-color': { type: 'boolean' },
  color: { type: 'boolean' },
  home: { type: 'string' },
  'system-root': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

/**
 * @param {string[]} argv
 * @param {{stdout?:{write:Function, isTTY?:boolean}, stderr?:{write:Function}, env?:object, cwd?:string, locale?:string, stdin?:string, now?:Date}} [io]
 *        `now` stands in for the clock, which only the age of the list of incidents uses.
 *        `stdin` stands in for standard input, which only "guard --hook" reads.
 * @returns {number} exit code
 */
export function main(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const procEnv = io.env ?? process.env;

  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    stderr.write(`${printable(`wasihit: ${err.message}`)}\nRun "wasihit --help" for usage.\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }

  const known = ['check', 'reach', 'recover', 'scan', 'campaigns', 'guard', 'help'];
  let command = 'check';
  let rest = positionals;
  if (positionals.length && known.includes(positionals[0])) {
    command = positionals[0];
    rest = positionals.slice(1);
  }
  if (command === 'help') {
    stdout.write(HELP);
    return 0;
  }

  if ((values.hook || values.try !== undefined || values.print) && command !== 'guard') {
    stderr.write(`wasihit: --hook, --print and --try go with "guard", not with "${command}".\n`);
    return 2;
  }

  // The agent's call: one action in, one answer out. Nothing else is read or printed, and
  // it comes before everything below because it runs before each thing the agent does.
  if (command === 'guard' && values.hook) {
    const g = guardEnv(createEnv({ home: values.home, systemRoot: values['system-root'], env: procEnv, cwd: io.cwd }));
    let feed;
    let canonical;
    const G = {
      g,
      places: guardedPlaces(g),
      feed: () => (feed ??= compileFeed(loadFeed().campaigns)),
      // Where the path really leads; for a file that does not exist yet, where its folder leads.
      real: (p) => {
        const whole = realpathNative(p);
        if (whole) return whole;
        const folder = realpathNative(path.dirname(p));
        return folder ? path.join(folder, path.basename(p)) : null;
      },
      // This machine with its own folders under their real names, for comparing with real paths.
      canonical: () => {
        if (!canonical) {
          const cg = canonicalEnv(g, realpathNative);
          canonical = cg === g ? G : { g: cg, places: guardedPlaces(cg) };
        }
        return canonical;
      },
    };
    const out = runHook(io.stdin !== undefined ? { text: String(io.stdin), complete: true } : readStdin(), G);
    if (out.stdout) stdout.write(out.stdout);
    if (out.stderr) stderr.write(out.stderr);
    return out.code;
  }

  const useColor = values.color === true || (!values['no-color'] && !procEnv.NO_COLOR && Boolean(stdout.isTTY) && !values.json);
  const style = makeStyle(useColor);
  // Everything printed for a person or a program goes out through these, which take out
  // whatever could act on a terminal: much of it was read from files others may have written.
  const say = (text) => stdout.write(`${style.finish(text)}\n`);
  const sayJson = (value) => stdout.write(`${jsonText(value)}\n`);
  const warn = (text) => stderr.write(`${printable(text)}\n`);
  const { checks, problems } = listChecks();
  for (const p of problems) warn(`wasihit: ignoring feed file ${p.file}: ${p.problems.join('; ')}`);

  if (command === 'campaigns') {
    if (values.json) sayJson(checks.map(({ run, ...c }) => c));
    else say(renderCampaigns(checks, style));
    return 0;
  }

  const skip = (values.skip ?? []).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);
  const isCheckId = (id) => checks.some((c) => c.id === id);
  // Check ids are arguments of the check alone. "recover" runs the same checks and can leave some out, but takes no ids.
  const unknownIds = command === 'check' ? [...rest, ...skip].filter((id) => !isCheckId(id)) : command === 'recover' ? [...rest, ...skip.filter((id) => !isCheckId(id))] : rest;
  if (unknownIds.length) {
    warn(`wasihit: unknown ${command === 'check' ? 'check id' : 'argument'}: ${unknownIds.join(', ')}\nRun "wasihit campaigns" to list the ids.`);
    return 2;
  }

  if (values.report !== undefined && command !== 'check') {
    stderr.write(`wasihit: --report goes with the check, not with "${command}".\n`);
    return 2;
  }
  if (values['no-reach'] && command === 'recover') {
    stderr.write('wasihit: --no-reach goes with the check. "recover" needs the places where credentials are kept: they are its list of keys to change.\n');
    return 2;
  }
  if (values.lang !== undefined && !LANGUAGES.includes(values.lang)) {
    stderr.write(`wasihit: --lang must be one of: ${LANGUAGES.join(', ')}\n`);
    return 2;
  }

  const env = createEnv({ home: values.home, systemRoot: values['system-root'], env: procEnv, cwd: io.cwd });
  const allProjects = values['current-only'] ? false : values['all-projects'] ? true : command !== 'scan';
  const { inventory, state } = buildInventory(env, { project: values.project ? path.resolve(values.project) : undefined, allProjects });
  const list = listAge(io.now ?? new Date());
  const ctx = { env, inventory, state, version: VERSION, list };
  const opts = { all: Boolean(values.all), verbose: Boolean(values.verbose) };
  // The short answer is the default. The whole of it comes by asking for it, or for longer lists.
  const full = Boolean(values.details) || opts.all || opts.verbose;
  const stamp = { tool: 'wasihit', version: VERSION, listDate: LIST_DATE, generatedAt: (io.now ?? new Date()).toISOString(), platform: env.platform };

  if (command === 'scan') {
    if (values.json) {
      sayJson({ ...stamp, agents: inventory.agents, editors: inventory.editors, projects: inventory.projects, items: inventory.items.map(publicItem), unreadable: inventory.issues, examined: inventory.looked });
    } else say(renderInventory(ctx, style, opts));
    return 0;
  }

  if (command === 'guard') {
    const campaigns = loadFeed().campaigns;
    if (values.try !== undefined) {
      const g = guardEnv(env);
      const verdict = decide({ kind: 'shell', command: values.try, cwd: env.cwd, unattended: null }, { g, places: guardedPlaces(g), feed: () => compileFeed(campaigns) });
      if (values.json) sayJson({ ...stamp, command: values.try, decision: verdict.decision ?? 'none', reason: verdict.reason ?? null });
      else say(renderTry(values.try, verdict, style));
      return 0;
    }
    const plan = guardPlan(ctx, { incidents: campaigns.length });
    if (values.json) sayJson({ ...stamp, ...publicPlan(plan) });
    else say(renderGuard(plan, VERSION, style));
    return 0;
  }

  if (command === 'reach') {
    const reach = scanReach(ctx);
    if (values.json) sayJson({ ...stamp, agents: inventory.agents, editors: inventory.editors, projects: inventory.projects, reach: publicReach(reach, env), unreadable: inventory.issues });
    else say(full ? renderReach(ctx, reach, style, opts) : renderReachBrief(ctx, reach, style));
    return 0;
  }

  const results = runChecks(ctx, skip.length ? checks.filter((c) => !skip.includes(c.id)) : checks, rest);
  // What there is to take is extra information: if it cannot be worked out, the check still stands.
  let reach = null;
  if (!values['no-reach']) {
    try {
      reach = scanReach(ctx);
    } catch {
      reach = null;
    }
  }
  // What to do about what was found: asked for by name, and part of the page that --report writes.
  const plan = command === 'recover' || values.report !== undefined ? buildRecovery(ctx, results, reach) : null;
  if (command === 'recover') {
    if (values.json) sayJson({ ...stamp, agents: inventory.agents, editors: inventory.editors, projects: inventory.projects, recover: publicRecovery(plan, env), unreadable: inventory.issues });
    else say(full ? renderRecover(ctx, results, plan, style, opts) : renderRecoverBrief(ctx, results, plan, style));
    return exitCodeFor(results);
  }

  if (values.json) sayJson({ ...stamp, agents: inventory.agents, editors: inventory.editors, projects: inventory.projects, results, ...(reach ? { reach: reachSummary(reach) } : {}), unreadable: inventory.issues });
  // The short answer, unless the whole of it was asked for: by name, or by asking for particular checks or for longer lists.
  else if (full || rest.length) say(renderChecks(ctx, results, style, { ...opts, reach }));
  else say(renderBrief(ctx, results, style, { reach }));

  if (values.report !== undefined) {
    const lang = values.lang ?? (/^es\b/i.test(io.locale ?? Intl.DateTimeFormat().resolvedOptions().locale) ? 'es' : 'en');
    const written = writeReport(path.resolve(env.cwd, values.report), renderHtml(ctx, results, { lang, reach, plan }));
    if (!written.ok) {
      warn(`wasihit: the report was not written: ${written.problem}`);
      return 2;
    }
    // Kept off stdout so that --json output stays parseable.
    warn(`Report written to ${written.path}\nOpen that file in a browser to read it.`);
  }
  return exitCodeFor(results);
}
