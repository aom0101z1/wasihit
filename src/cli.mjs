// Command line. Everything here is synchronous: read, compare, print, exit.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createEnv } from './env.mjs';
import { buildInventory, publicItem } from './inventory/index.mjs';
import { exitCodeFor, listChecks, runChecks } from './checks/index.mjs';
import { publicReach, reachSummary, scanReach } from './reach/index.mjs';
import { renderCampaigns, renderChecks, renderInventory, renderReach } from './report/text.mjs';
import { LANGUAGES, renderHtml } from './report/html.mjs';
import { writeReport } from './util/write.mjs';
import { makeStyle } from './util/format.mjs';
import { readJson } from './util/jsonc.mjs';
import { readStdin, realpathNative } from './util/fs.mjs';
import { loadFeed } from './feed.mjs';
import { canonicalEnv, guardEnv, guardedPlaces } from './guard/places.mjs';
import { compileFeed, decide } from './guard/rules.mjs';
import { runHook } from './guard/hook.mjs';
import { guardPlan, publicPlan, renderGuard, renderTry } from './guard/print.mjs';

const PKG = readJson(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), null) ?? {};
export const VERSION = PKG.version ?? '0.0.0';

const HELP = `wasihit ${VERSION}
Was I hit? Checks this machine against known attacks on AI coding agents, lists everything
those agents load, and shows what one of them could take. Read-only and offline: it reads
files, compares, and prints. It writes a file only when you ask for one with --report.

Usage
  wasihit [check] [id…]     Check for known incidents and risky setup (default). Name ids to run only those.
  wasihit reach             List the keys and logins a program started by your agents could read.
  wasihit scan              List everything your coding agents and editors load.
  wasihit campaigns         List the checks this version runs, with sources.
  wasihit guard             Show how to have Claude Code ask wasihit before it acts. Prints only.

Options
  --project <dir>     Project folder to include (default: the current folder)
  --all-projects      Include every folder Claude Code has been used in (default for check and reach)
  --current-only      Only this machine's own config and the one project folder (default for scan)
  --skip <id>         Leave a check out (repeat the option, or separate ids with commas)
  --no-reach          With check: do not look at the places where credentials are kept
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
  (What "reach" lists never changes the exit code.)
  "wasihit guard --hook" is what the agent calls. It reads one action on standard input and
  follows the agent's convention: 0 = the answer is on standard output, 2 = blocked.
`;

const OPTIONS = {
  project: { type: 'string' },
  'all-projects': { type: 'boolean' },
  'current-only': { type: 'boolean' },
  skip: { type: 'string', multiple: true },
  'no-reach': { type: 'boolean' },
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
 * @param {{stdout?:{write:Function, isTTY?:boolean}, stderr?:{write:Function}, env?:object, cwd?:string, locale?:string, stdin?:string}} [io]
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
    stderr.write(`wasihit: ${err.message}\nRun "wasihit --help" for usage.\n`);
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

  const known = ['check', 'reach', 'scan', 'campaigns', 'guard', 'help'];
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
  const { checks, problems } = listChecks();
  for (const p of problems) stderr.write(`wasihit: ignoring feed file ${p.file}: ${p.problems.join('; ')}\n`);

  if (command === 'campaigns') {
    if (values.json) stdout.write(`${JSON.stringify(checks.map(({ run, ...c }) => c), null, 2)}\n`);
    else stdout.write(`${renderCampaigns(checks, style)}\n`);
    return 0;
  }

  const skip = (values.skip ?? []).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);
  const unknownIds = command === 'check' ? [...rest, ...skip].filter((id) => !checks.some((c) => c.id === id)) : rest;
  if (unknownIds.length) {
    stderr.write(`wasihit: unknown ${command === 'check' ? 'check id' : 'argument'}: ${unknownIds.join(', ')}\nRun "wasihit campaigns" to list the ids.\n`);
    return 2;
  }

  if (values.report !== undefined && command !== 'check') {
    stderr.write(`wasihit: --report goes with the check, not with "${command}".\n`);
    return 2;
  }
  if (values.lang !== undefined && !LANGUAGES.includes(values.lang)) {
    stderr.write(`wasihit: --lang must be one of: ${LANGUAGES.join(', ')}\n`);
    return 2;
  }

  const env = createEnv({ home: values.home, systemRoot: values['system-root'], env: procEnv, cwd: io.cwd });
  const allProjects = values['current-only'] ? false : values['all-projects'] ? true : command !== 'scan';
  const { inventory, state } = buildInventory(env, { project: values.project ? path.resolve(values.project) : undefined, allProjects });
  const ctx = { env, inventory, state, version: VERSION };
  const opts = { all: Boolean(values.all), verbose: Boolean(values.verbose) };
  const stamp = { tool: 'wasihit', version: VERSION, generatedAt: new Date().toISOString(), platform: env.platform };

  if (command === 'scan') {
    if (values.json) {
      stdout.write(
        `${JSON.stringify({ ...stamp, agents: inventory.agents, editors: inventory.editors, projects: inventory.projects, items: inventory.items.map(publicItem), unreadable: inventory.issues, examined: inventory.looked }, null, 2)}\n`,
      );
    } else stdout.write(`${renderInventory(ctx, style, opts)}\n`);
    return 0;
  }

  if (command === 'guard') {
    const campaigns = loadFeed().campaigns;
    if (values.try !== undefined) {
      const g = guardEnv(env);
      const verdict = decide({ kind: 'shell', command: values.try, cwd: env.cwd, unattended: null }, { g, places: guardedPlaces(g), feed: () => compileFeed(campaigns) });
      if (values.json) stdout.write(`${JSON.stringify({ ...stamp, command: values.try, decision: verdict.decision ?? 'none', reason: verdict.reason ?? null }, null, 2)}\n`);
      else stdout.write(`${renderTry(values.try, verdict, style)}\n`);
      return 0;
    }
    const plan = guardPlan(ctx, { incidents: campaigns.length });
    if (values.json) stdout.write(`${JSON.stringify({ ...stamp, ...publicPlan(plan) }, null, 2)}\n`);
    else stdout.write(`${renderGuard(plan, VERSION, style)}\n`);
    return 0;
  }

  if (command === 'reach') {
    const reach = scanReach(ctx);
    if (values.json) stdout.write(`${JSON.stringify({ ...stamp, agents: inventory.agents, editors: inventory.editors, projects: inventory.projects, reach: publicReach(reach, env), unreadable: inventory.issues }, null, 2)}\n`);
    else stdout.write(`${renderReach(ctx, reach, style, opts)}\n`);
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
  if (values.json) {
    stdout.write(
      `${JSON.stringify({ ...stamp, agents: inventory.agents, editors: inventory.editors, projects: inventory.projects, results, ...(reach ? { reach: reachSummary(reach) } : {}), unreadable: inventory.issues }, null, 2)}\n`,
    );
  } else stdout.write(`${renderChecks(ctx, results, style, { ...opts, reach })}\n`);

  if (values.report !== undefined) {
    const lang = values.lang ?? (/^es\b/i.test(io.locale ?? Intl.DateTimeFormat().resolvedOptions().locale) ? 'es' : 'en');
    const written = writeReport(path.resolve(env.cwd, values.report), renderHtml(ctx, results, { lang, reach }));
    if (!written.ok) {
      stderr.write(`wasihit: the report was not written: ${written.problem}\n`);
      return 2;
    }
    // Kept off stdout so that --json output stays parseable.
    stderr.write(`Report written to ${written.path}\nOpen that file in a browser to read it.\n`);
  }
  return exitCodeFor(results);
}
