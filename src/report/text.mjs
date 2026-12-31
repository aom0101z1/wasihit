// Output for people. Paths are shown relative to the home folder (~) so a report can be
// pasted into an issue or a chat without the user name in it.

import { KINDS, KIND_ORDER, FLAGS, PINS } from '../inventory/model.mjs';
import { countRunners } from '../inventory/summary.mjs';
import { STATUS_ORDER, newestFirst } from '../checks/index.mjs';
import { GROUPS, GROUP_ORDER } from '../reach/index.mjs';
import { TIERS } from '../recover/rotate.mjs';
import { PLAN, sayStep } from '../recover/words.mjs';
import { day, formatBytes, oneLine, plural, truncate, wrap } from '../util/format.mjs';

const WIDTH = 100;

function badge(style, status) {
  const label = { hit: ' HIT ', exposed: ' EXPOSED ', note: ' NOTE ', clear: ' CLEAR ', unknown: ' UNKNOWN ' }[status] ?? ` ${status} `;
  const paint = { hit: style.redBg, exposed: style.yellowBg, note: style.cyan, clear: style.greenBg, unknown: style.grayBg }[status] ?? style.bold;
  return style.enabled ? paint(label) : `[${label.trim()}]`;
}

function header(ctx, style, what) {
  const head = `${style.bold(`wasihit ${ctx.version}`)}  ${style.dim(`${what} · read-only · offline · nothing leaves this machine`)}`;
  // Only the answers that compare with the list of incidents depend on how old that list is.
  if (!ctx.list?.old || what === 'reach' || what === 'inventory') return head;
  return [head, '', ...oldListLines(ctx.list, style)].join('\n');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-31" as "31 Dec 2026". */
function listDay(date) {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** What to run to get the current list. */
export const UPDATE_STEP = 'Run "npx wasihit@latest" to check with the current list. If you installed wasihit, update it first with "npm install -g wasihit".';

/** Said when this copy's list of incidents is old: wasihit is offline and cannot fetch a newer one. */
function oldListLines(list, style) {
  const pad = '           ';
  return [
    `${badge(style, 'note')}     ${style.bold(`This list of attacks is from ${listDay(list.date)}, ${list.days} days ago.`)}`,
    wrap('Attacks reported since then are not in it. For the current list, run "npx wasihit@latest".', WIDTH, pad),
  ];
}

function lookedAt(ctx, style) {
  const { inventory: inv, env } = ctx;
  const lines = [];
  const agents = inv.agents.map((a) => `${a.name} ${a.found ? '(found)' : '(not found)'}`);
  const editors = (inv.editors ?? []).filter((e) => e.found).map((e) => e.name);
  lines.push(`${style.dim('Looked at')}  ${agents.join(', ')}${editors.length ? `; extensions of ${editors.join(', ')}` : ''}`);
  const existing = inv.projects.filter((p) => p.exists);
  const gone = inv.projects.length - existing.length;
  if (inv.projects.length === 1 && existing.length === 1) lines.push(`${style.dim('Project  ')}  ${env.display(existing[0].root)}`);
  else if (inv.projects.length > 0) lines.push(`${style.dim('Projects ')}  ${plural(existing.length, 'folder')}${gone ? ` (${gone} more listed by Claude Code no longer ${gone === 1 ? 'exists' : 'exist'})` : ''}`);
  return lines.join('\n');
}

export function renderChecks(ctx, results, style, opts = {}) {
  const { env, inventory: inv } = ctx;
  const out = [header(ctx, style, 'exposure check'), '', lookedAt(ctx, style), ''];
  const sorted = [...results].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || newestFirst(a, b));
  const pad = '           ';

  for (const r of sorted) {
    const b = badge(style, r.status);
    const gap = ' '.repeat(Math.max(1, 11 - (style.enabled ? r.status.length + 2 : r.status.length + 2)));
    out.push(`${b}${gap}${style.bold(r.title)}  ${style.dim(dated(r))}`);
    out.push(wrap(r.headline, WIDTH, pad));
    if (r.status === 'clear') {
      if (r.coverage.length) out.push(style.dim(wrap(`Checked: ${r.coverage.join('; ')}.`, WIDTH, pad)));
      for (const n of r.notes ?? []) out.push(style.dim(wrap(`Note: ${n}`, WIDTH, pad)));
      for (const l of r.limits) out.push(style.dim(wrap(`Not covered: ${l}`, WIDTH, pad)));
      out.push('');
      continue;
    }

    out.push('');
    out.push(wrap(r.summary, WIDTH, pad));
    out.push('');
    const max = opts.all ? Infinity : 12;
    const order = { critical: 0, warning: 1, note: 2 };
    const findings = [...r.findings].sort((a, b) => order[a.level] - order[b.level]);
    for (const f of findings.slice(0, max)) {
      const mark = f.level === 'critical' ? style.red('!!') : f.level === 'warning' ? style.yellow(' !') : style.cyan(' -');
      out.push(`${pad.slice(3)}${mark} ${env.displayText(f.title)}`);
      if (f.detail) out.push(style.dim(wrap(env.displayText(f.detail), WIDTH, `${pad}  `)));
      for (const e of f.evidence ?? []) out.push(`${pad}  ${truncate(env.displayText(e), WIDTH - pad.length - 2)}`);
      if (f.more) out.push(style.dim(`${pad}  …and ${f.more} more in this file`));
      if (f.git && f.git.remotes && f.git.remotes.length && f.level === 'critical') out.push(style.dim(`${pad}  repository remote: ${f.git.remotes.join(', ')}`));
    }
    if (findings.length > max) out.push(style.dim(`${pad}…and ${findings.length - max} more. Run with --all to list everything.`));
    for (const n of r.notes ?? []) out.push(style.dim(wrap(`Note: ${n}`, WIDTH, pad)));

    if (r.remediation.length) {
      out.push('');
      out.push(`${pad}${style.bold('What to do')}`);
      r.remediation.forEach((step, i) => out.push(wrap(`${i + 1}. ${step}`, WIDTH, pad, `${pad}   `)));
    }
    if (r.coverage.length) {
      out.push('');
      out.push(style.dim(wrap(`Checked: ${r.coverage.join('; ')}.`, WIDTH, pad)));
    }
    for (const l of r.limits) out.push(style.dim(wrap(`Not covered: ${l}`, WIDTH, pad)));
    for (const s of r.sources) out.push(style.dim(`${pad}Source: ${s.url}`));
    out.push('');
  }

  // Bottom line.
  const hits = results.filter((r) => r.status === 'hit').length;
  const exposed = results.filter((r) => r.status === 'exposed').length;
  const notes = results.filter((r) => r.status === 'note').length;
  const unknown = results.filter((r) => r.status === 'unknown').length;
  let line;
  if (hits) line = style.red(style.bold(`${plural(hits, 'check')} found a problem that needs action now.`));
  else if (exposed) line = style.yellow(style.bold(`${plural(exposed, 'check')} found something at risk.`));
  else if (unknown) line = style.bold(`${plural(unknown, 'check')} could not finish.`);
  else line = style.green(style.bold(clearLine(results)));
  if (!hits && !exposed && notes) line += ` ${plural(notes, 'check')} left a note worth reading.`;
  out.push(line);
  if (results.some((r) => r.kind === 'campaign' && (r.status === 'hit' || r.status === 'exposed'))) {
    out.push(wrap('Run "wasihit recover" for the order to work in on this machine: which keys to change first, and how to remove what was found.', WIDTH));
  }
  out.push(style.dim('A clear result means none of the known indicators were found. It is not proof that a machine is clean.'));
  if (inv.issues.length) {
    out.push(style.dim(`${plural(inv.issues.length, 'file')} could not be read${opts.verbose ? ':' : ' (run with --verbose to list them).'}`));
    if (opts.verbose) for (const i of inv.issues) out.push(style.dim(`  ${env.display(i.path)}: ${i.problem}`));
  }
  if (opts.reach) out.push('', ...reachTeaser(opts.reach, style));
  out.push(style.dim('Run "wasihit scan" to list everything your coding agents load.'));
  return out.join('\n');
}

/**
 * The short answer, which is what "wasihit" prints unless details are asked for: one line
 * for the known incidents, one for each thing found in the machine's own setup, one for the
 * keys within reach, and then what to do, as numbered steps. Everything renderChecks() says
 * about what was examined and what could not be is left to "wasihit --details".
 */
export function renderBrief(ctx, results, style, opts = {}) {
  const { env, inventory: inv } = ctx;
  const out = [header(ctx, style, 'exposure check'), ''];
  const pad = '           ';
  const row = (status, text, more) => {
    out.push(`${badge(style, status)}${' '.repeat(Math.max(1, 11 - (status.length + 2)))}${style.bold(env.displayText(text))}`);
    if (more) out.push(wrap(env.displayText(more), WIDTH, pad));
  };
  const bad = (r) => r.status === 'hit' || r.status === 'exposed';
  const byStatus = (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || newestFirst(a, b);
  const incidents = results.filter((r) => r.kind === 'campaign');
  const setup = results.filter((r) => r.kind !== 'campaign');
  const unknown = results.filter((r) => r.status === 'unknown');

  const found = incidents.filter(bad).sort(byStatus);
  for (const r of found) row(r.status, r.title, r.headline);
  const quiet = incidents.length - found.length - incidents.filter((r) => r.status === 'unknown').length;
  if (quiet && !found.length) row('clear', `No sign of the ${plural(quiet, 'known incident')}.`);
  else if (quiet) row('clear', `No sign of the other ${plural(quiet, 'known incident')}.`);

  const raised = setup.filter((r) => r.status !== 'clear' && r.status !== 'unknown').sort(byStatus);
  for (const r of raised) row(r.status, r.title, r.headline);
  const fine = setup.filter((r) => r.status === 'clear').length;
  if (fine && !raised.length) row('clear', `Nothing at risk in the ${plural(fine, 'check')} of your own setup.`);

  if (unknown.length) row('unknown', `${plural(unknown.length, 'check')} could not finish.`);

  const usable = opts.reach ? opts.reach.stores.filter((s) => s.level === 'open') : [];
  if (usable.length) {
    row('note', `${plural(usable.length, 'key or login', 'keys and logins')} could be used as ${usable.length === 1 ? 'it is' : 'they are'} by a program your agents start.`, `${someNames(usable)}. Nothing says one was taken: this is what there would be to lose.`);
  }

  // What to do, in the order to do it.
  const steps = [];
  if (ctx.list?.old) steps.push(UPDATE_STEP);
  if (found.length) steps.push('Run "wasihit recover". It gives the order to work in: which keys to change first, and how to remove what was found.');
  for (const r of raised) for (const step of r.remediation) steps.push(step);
  if (usable.length) steps.push('Run "wasihit reach". It lists each key and how to protect it.');
  if (unknown.length) steps.push('Run "wasihit --details" to see which check could not finish, and why.');
  out.push('', style.bold('What to do next'));
  if (steps.length) steps.forEach((step, i) => out.push(wrap(`${i + 1}. ${env.displayText(step)}`, WIDTH, '  ', '     ')));
  else out.push('  Nothing. Run "wasihit" again when a new attack is reported.');

  out.push('');
  out.push(style.dim('A clear result means none of the known indicators were found. It is not proof that a machine is clean.'));
  if (inv.issues.length) out.push(style.dim(`${plural(inv.issues.length, 'file')} could not be read (run with --verbose to list them).`));
  out.push(`${style.bold('Details')}    Run "wasihit --details" for every check: what was found, what was examined, and what could not be seen.`);
  return out.join('\n');
}

/** "reported 2026-12-21" for a check that follows from published research, else what kind of check it is. */
function dated(c) {
  return c.disclosed ? `reported ${c.disclosed}` : 'standing check';
}

/** The all-clear sentence. Incidents and checks of the machine's own setup are counted apart: only the first are "known incidents". */
export function clearLine(results) {
  const incidents = results.filter((r) => r.kind === 'campaign').length;
  const setup = results.length - incidents;
  if (incidents && setup) return `No sign of the ${plural(incidents, 'known incident')}, and nothing at risk in the ${plural(setup, 'check')} of your own setup.`;
  if (setup) return `Nothing at risk in the ${plural(setup, 'check')} of your own setup.`;
  return `No sign of the ${plural(incidents, 'known incident')} checked.`;
}

// ---------------------------------------------------------------------------------
// Reach

/** How many programs start under the user's account, in one sentence. */
export function runnersSentence(r) {
  if (r.total === 0) return 'Your coding agents and editors start no program of their own on this machine.';
  const parts = r.parts.map((p) => plural(p.n, p.one, p.many)).join(', ');
  return `${plural(r.total, 'program')} ${r.total === 1 ? 'starts' : 'start'} on this machine under your account, through your coding agents and editors: ${parts}.`;
}

/** Names of the stores usable as they are, shortened to fit a line. */
function someNames(stores, max = 5) {
  const names = stores.map((s) => s.name);
  return names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** Three lines under the result of a check. */
function reachTeaser(reach, style) {
  const pad = '           ';
  const r = reach.runners;
  const usable = reach.stores.filter((s) => s.level === 'open');
  const first = r.total
    ? `${plural(r.total, 'program')} ${r.total === 1 ? 'starts' : 'start'} under your account through your agents and editors${r.floating ? `; ${r.floating} can change without you choosing it` : ''}.`
    : 'Your agents and editors start no program of their own here.';
  const second = usable.length
    ? `Keys ${r.total ? 'each of them' : 'such a program'} could use without any further step: ${someNames(usable)}.`
    : `None of the ${reach.places} usual places holds a credential that could be used as it is.`;
  const out = [`${style.bold('Reach')}      ${wrap(first, WIDTH, pad).trimStart()}`];
  out.push(wrap(second, WIDTH, pad));
  if (reach.stores.length) out.push(style.dim(`${pad}Run "wasihit reach" for the list and what to do about each.`));
  return out;
}

export function renderReach(ctx, reach, style, opts = {}) {
  const { env, inventory: inv } = ctx;
  const out = [header(ctx, style, 'reach'), '', lookedAt(ctx, style), ''];
  const r = reach.runners;
  const pad = '      ';

  out.push(style.bold('Who could take something'));
  out.push(wrap(runnersSentence(r), WIDTH, '  '));
  if (r.floating) out.push(wrap(`${r.floating} of them can change without you choosing it: not pinned to a version, or kept up to date automatically.`, WIDTH, '  '));
  if (r.skills) out.push(wrap(`${plural(r.skills, 'skill')} ${r.skills === 1 ? 'carries' : 'carry'} scripts as well, which an agent may run when it uses ${r.skills === 1 ? 'it' : 'them'}.`, WIDTH, '  '));
  out.push(
    style.dim(
      wrap(
        r.total
          ? 'Each of them runs with your own access to files. If one is malicious, or is replaced by a malicious update, this is what it can read.'
          : 'Anything you install for them later runs with your own access to files. This is what it could read.',
        WIDTH,
        '  ',
      ),
    ),
  );
  out.push('');

  out.push(style.bold('What it could take'));
  if (reach.stores.length === 0) out.push(`  Nothing found in the ${reach.places} places where developer tools usually keep credentials.`);
  const max = opts.all ? Infinity : 6;
  for (const group of GROUP_ORDER) {
    const stores = reach.stores.filter((s) => s.group === group);
    if (stores.length === 0) continue;
    out.push(`  ${GROUPS[group]}`);
    for (const s of stores) {
      const mark = s.level === 'open' ? style.yellow(' !') : style.cyan(' -');
      out.push(`  ${mark} ${style.bold(s.name)}${s.path ? style.dim(`  ${env.display(s.path)}`) : ''}${s.level === 'guarded' ? style.dim('  protected') : ''}`);
      out.push(wrap(env.displayText(s.what), WIDTH, pad));
      for (const l of (s.lines ?? []).slice(0, max)) out.push(style.dim(`${pad}${truncate(env.displayText(l), WIDTH - pad.length)}`));
      if ((s.lines ?? []).length > max) out.push(style.dim(`${pad}…and ${s.lines.length - max} more. Run with --all to list everything.`));
      out.push(style.dim(wrap(`It could: ${s.can}.`, WIDTH, pad, `${pad}          `)));
      out.push(wrap(`To do: ${s.fix}`, WIDTH, pad, `${pad}       `));
    }
    out.push('');
  }
  if (reach.stores.length === 0) out.push('');

  out.push(style.bold('Bottom line'));
  let line;
  if (reach.open) line = style.yellow(style.bold(`${plural(reach.open, 'of these', 'of these')} can be used ${reach.open === 1 ? 'as it is' : 'as they are'}${reach.guarded ? `; ${reach.guarded} more ${reach.guarded === 1 ? 'is' : 'are'} protected by a passphrase, a password or the system` : ''}.`));
  else if (reach.guarded) line = style.green(style.bold(`None can be used as it is. ${plural(reach.guarded, 'store')} ${reach.guarded === 1 ? 'is' : 'are'} protected by a passphrase, a password or the system.`));
  else line = style.green(style.bold('Nothing to take in the usual places.'));
  out.push(`  ${line}`);
  out.push(style.dim(wrap(`${reach.places} places were examined. Files were read only to count what is in them: nothing was copied, and no key or password is shown above.`, WIDTH, '  ')));
  out.push(style.dim(wrap('This list is not a finding against you: it is what there would be to lose. It does not change the exit code.', WIDTH, '  ')));

  if (reach.boundaries.length) {
    out.push('', style.bold('What stands in the way'));
    for (const b of reach.boundaries) out.push(wrap(`- ${b}`, WIDTH, '  ', '    '));
    for (const s of reach.sources) out.push(style.dim(`    Source: ${s.url}`));
  }
  out.push('');
  for (const l of reach.limits) out.push(style.dim(wrap(`Not covered: ${l}`, WIDTH, '  ', '  ')));
  if (inv.issues.length) out.push(style.dim(`  ${plural(inv.issues.length, 'file')} could not be read${opts.verbose ? ':' : ' (run with --verbose to list them).'}`));
  if (opts.verbose) for (const i of inv.issues) out.push(style.dim(`    ${env.display(i.path)}: ${i.problem}`));
  out.push('', style.dim('Run "wasihit" to check this machine against known incidents.'));
  return out.join('\n');
}

/**
 * The short list, which is what "wasihit reach" prints unless details are asked for: how many
 * programs could take something, and for each key usable as it is, the one thing to do.
 */
export function renderReachBrief(ctx, reach, style) {
  const { env } = ctx;
  const out = [header(ctx, style, 'reach'), ''];
  const r = reach.runners;
  out.push(
    wrap(
      r.total
        ? `${plural(r.total, 'program')} ${r.total === 1 ? 'starts' : 'start'} under your account through your agents and editors${r.floating ? `; ${r.floating} can change without you choosing it` : ''}. If one were malicious, this is what it could use.`
        : 'Your agents and editors start no program of their own here. This is what one installed later could use.',
      WIDTH,
    ),
    '',
  );
  const open = reach.stores.filter((x) => x.level === 'open');
  const pad = '           ';
  if (open.length) out.push(`${badge(style, 'note')}     ${style.bold(`${plural(open.length, 'key or login', 'keys and logins')} can be used as ${open.length === 1 ? 'it is' : 'they are'}.`)}`);
  else out.push(`${badge(style, 'clear')}    ${style.bold(reach.stores.length ? 'None of your keys can be used as it is.' : 'Nothing to take in the usual places.')}`);
  if (reach.guarded) out.push(style.dim(wrap(`${reach.guarded} more ${reach.guarded === 1 ? 'is' : 'are'} protected by a passphrase, a password or the system.`, WIDTH, pad)));
  if (open.length) out.push(style.dim(wrap('Nothing says one was taken: this is what there would be to lose. No key or password is shown.', WIDTH, pad)));

  out.push('', style.bold('What to do next'));
  if (open.length) open.forEach((x, i) => out.push(wrap(`${i + 1}. ${x.name}: ${env.displayText(x.fix)}`, WIDTH, '  ', '     ')));
  else out.push('  Nothing.');
  out.push('');
  out.push(`${style.bold('Details')}    Run "wasihit reach --details" for where each key is, what it opens, and what stands in the way.`);
  return out.join('\n');
}

// ---------------------------------------------------------------------------------
// Recovery

/** The keys and logins to change, tier by tier. */
function keyLines(plan, env, style, opts, t) {
  const k = plan.keys;
  if (!k) return [wrap(t.keysSkipped, WIDTH, '   ')];
  if (k.found === 0) return [wrap(t.keysNone(k.placesExamined), WIDTH, '   ')];
  const out = [];
  const pad = '        ';
  const max = opts.all ? Infinity : 6;
  for (const tier of k.tiers) {
    const def = TIERS.find((x) => x.id === tier.id);
    out.push('', `   ${style.bold(def.title)}`, style.dim(wrap(def.why, WIDTH, '   ')));
    for (const s of tier.stores) {
      const mark = s.level === 'open' ? style.yellow(' !') : style.cyan(' -');
      out.push(`   ${mark} ${style.bold(s.name)}${s.path ? style.dim(`  ${env.display(s.path)}`) : ''}${s.level === 'open' ? '' : style.dim(`  ${t.protectedTag}`)}`);
      out.push(style.dim(wrap(env.displayText(s.what), WIDTH, pad)));
      for (const l of s.lines.slice(0, max)) out.push(style.dim(`${pad}${truncate(env.displayText(l), WIDTH - pad.length)}`));
      if (s.lines.length > max) out.push(style.dim(`${pad}…and ${s.lines.length - max} more. Run with --all to list everything.`));
      out.push(wrap(s.how, WIDTH, pad));
    }
  }
  return out;
}

/** What was found and how to remove it. A command is printed whole, on a line of its own, so that it can be copied. */
function removeLines(plan, env, style, t) {
  if (plan.remove.length === 0) return [wrap(t.removeNone, WIDTH, '   ')];
  const out = [style.dim(wrap(t.removeLead(plan.shell), WIDTH, '   '))];
  const pad = '       ';
  const head = (e) => {
    const mark = e.level === 'critical' ? style.red('!!') : style.yellow(' !');
    out.push('', `   ${mark} ${style.bold(e.target ? env.display(e.target) : env.displayText(e.findings[0]))}`);
    for (const f of e.findings) out.push(style.dim(wrap(env.displayText(f), WIDTH, pad)));
  };
  for (const e of plan.remove.filter((x) => !x.left)) {
    head(e);
    for (const s of e.steps) {
      out.push(wrap(sayStep(s), WIDTH, pad));
      if (s.command) out.push(`${pad}    ${style.cyan(s.command)}`);
    }
  }
  const left = plan.remove.filter((x) => x.left);
  if (left.length) {
    out.push('', wrap(t.leftTitle, WIDTH, '   '));
    for (const e of left) head(e);
  }
  out.push('', wrap(t.removeAfter, WIDTH, '   '));
  return out;
}

/**
 * @param {object} ctx
 * @param {object[]} results  from runChecks()
 * @param {object} plan       from buildRecovery()
 */
export function renderRecover(ctx, results, plan, style, opts = {}) {
  const { env, inventory: inv } = ctx;
  const t = PLAN.en;
  const out = [header(ctx, style, 'recovery plan'), '', lookedAt(ctx, style), ''];
  const pad = '           ';
  const line = (status, title, when, headline) => {
    const gap = ' '.repeat(Math.max(1, 11 - (status.length + 2)));
    out.push(`${badge(style, status)}${gap}${style.bold(title)}${when ? `  ${style.dim(when)}` : ''}`);
    if (headline) out.push(wrap(env.displayText(headline), WIDTH, pad));
  };
  const shown = [...plan.incidents, ...plan.setup];
  for (const r of shown) line(r.status, r.title, dated(r), r.headline);
  if (shown.length === 0) {
    if (plan.unknown) line('unknown', `${plural(plan.unknown, 'check')} could not finish.`, '', '');
    else line('clear', clearLine(results), '', '');
  }
  out.push('');

  const numbered = plan.state !== 'none';
  let n = 0;
  const title = (text, extra) => out.push(`${style.bold(`${numbered ? `${++n}  ` : ''}${text}`)}${extra ? style.dim(`  ${extra}`) : ''}`);
  const steps = (list) => {
    for (const r of list) {
      out.push('', `   ${style.bold(r.title)}`);
      r.steps.forEach((step, i) => out.push(wrap(`${i + 1}. ${step}`, WIDTH, '     ', '        ')));
    }
    out.push('');
  };

  if (numbered) out.push(wrap(t.lead, WIDTH));
  else out.push(wrap(plan.setup.length ? t.nothingButSetup : t.nothing, WIDTH));
  if (plan.unknown && shown.length) out.push(wrap(t.couldNotFinish(plan.unknown), WIDTH));
  out.push('');

  if (plan.incidents.length) {
    title(t.stepsTitle(plan.incidents.length));
    out.push(style.dim(wrap(t.stepsLead, WIDTH, '   ')));
    steps(plan.incidents);
  }
  if (plan.setup.length) {
    title(t.setupTitle);
    steps(plan.setup);
  }
  if (!numbered) out.push(wrap(t.otherCase, WIDTH), '');

  title(numbered ? t.keysTitle : t.keysTitleQuiet, plan.keys && plan.keys.found ? t.keysCount(plan.keys) : '');
  if (numbered && plan.keys && plan.keys.found) out.push(style.dim(wrap(t.keysLead, WIDTH, '   ')));
  out.push(...keyLines(plan, env, style, opts, t), '');

  if (numbered) {
    title(t.removeTitle);
    out.push(...removeLines(plan, env, style, t), '');
    title(t.againTitle);
    out.push(wrap(t.again, WIDTH, '   '), wrap(t.guard, WIDTH, '   '), '');
  }

  for (const l of plan.limits) out.push(style.dim(wrap(`Not covered: ${l}`, WIDTH)));
  if (inv.issues.length) {
    out.push(style.dim(`${plural(inv.issues.length, 'file')} could not be read${opts.verbose ? ':' : ' (run with --verbose to list them).'}`));
    if (opts.verbose) for (const i of inv.issues) out.push(style.dim(`  ${env.display(i.path)}: ${i.problem}`));
  }
  out.push(style.dim('Run "wasihit" for the check itself, and "wasihit reach" for the keys with what protects each.'));
  return out.join('\n');
}

/**
 * The short plan, which is what "wasihit recover" prints unless details are asked for: what
 * was found, and the numbered order to work in, with every step and every command. What each
 * key opens, why the order is what it is and what the plan cannot see are left to --details.
 */
export function renderRecoverBrief(ctx, results, plan, style) {
  const { env } = ctx;
  const t = PLAN.en;
  const out = [header(ctx, style, 'recovery plan'), ''];
  const pad = '           ';
  const line = (status, title, headline) => {
    out.push(`${badge(style, status)}${' '.repeat(Math.max(1, 11 - (status.length + 2)))}${style.bold(title)}`);
    if (headline) out.push(wrap(env.displayText(headline), WIDTH, pad));
  };
  const shown = [...plan.incidents, ...plan.setup];
  for (const r of shown) line(r.status, r.title, r.headline);
  if (shown.length === 0) {
    if (plan.unknown) line('unknown', `${plural(plan.unknown, 'check')} could not finish.`);
    else line('clear', clearLine(results));
  }
  out.push('');
  const details = `${style.bold('Details')}    Run "wasihit recover --details" for what each key opens, why this order, and what the plan cannot see.`;
  const steps = (list) => {
    for (const r of list) {
      out.push(`   ${style.bold(r.title)}`);
      r.steps.forEach((step, i) => out.push(wrap(`${i + 1}. ${step}`, WIDTH, '     ', '        ')));
    }
    out.push('');
  };

  if (plan.state === 'none') {
    out.push(style.bold('What to do next'));
    if (plan.setup.length) steps(plan.setup);
    else out.push('  Nothing: there is nothing to recover from.', '');
    out.push(details);
    return out.join('\n');
  }

  out.push(style.bold('What to do, in this order'), style.dim(wrap('wasihit has changed nothing on this machine. It prints; you decide.', WIDTH)), '');
  let n = 0;
  const title = (text, extra) => out.push(`${style.bold(`${++n}  ${text}`)}${extra ? style.dim(`  ${extra}`) : ''}`);
  if (plan.incidents.length) {
    title(t.stepsTitle(plan.incidents.length));
    steps(plan.incidents);
  }
  if (plan.setup.length) {
    title(t.setupTitle);
    steps(plan.setup);
  }
  const k = plan.keys;
  title(t.keysTitle, k && k.found ? t.keysCount(k) : '');
  if (!k) out.push(wrap(t.keysSkipped, WIDTH, '   '));
  else if (k.found === 0) out.push(wrap(t.keysNone(k.placesExamined), WIDTH, '   '));
  else {
    for (const tier of k.tiers) {
      out.push(`   ${style.bold(TIERS.find((x) => x.id === tier.id).title)}`);
      for (const s of tier.stores) out.push(wrap(`${s.level === 'open' ? '!' : '-'} ${s.name}: ${s.how}`, WIDTH, '     ', '       '));
    }
  }
  out.push('');
  title(t.removeTitle);
  out.push(...removeLines(plan, env, style, t), '');
  title(t.againTitle);
  out.push(wrap(t.again, WIDTH, '   '), '');
  out.push(details);
  return out.join('\n');
}

// ---------------------------------------------------------------------------------
// Inventory

/** Named in a project's list, where items of several agents sit side by side. */
const AGENT_NAMES = { 'claude-code': 'Claude Code', cursor: 'Cursor', shared: 'shared between agents', codex: 'Codex', 'gemini-cli': 'Gemini CLI', 'claude-desktop': 'Claude Desktop', openclaw: 'OpenClaw' };

function flagText(item) {
  return item.flags.filter((f) => FLAGS[f] && f !== 'runs-code' && f !== 'from-repo').map((f) => FLAGS[f]);
}

function sourceText(item) {
  const s = item.source;
  if (!s) return '';
  const parts = [];
  if (s.type === 'account-sync') return 'synced from your claude.ai account';
  if (s.type === 'clawhub') parts.push(`ClawHub: ${s.owner ? `@${s.owner}/` : ''}${s.slug ?? '?'}`);
  if (s.repo) parts.push(s.repo);
  else if (s.url) parts.push(s.url);
  if (s.version && s.version !== 'unknown') parts.push(`v${s.version}`);
  if (s.commit) parts.push(`commit ${String(s.commit).slice(0, 10)}`);
  if (s.type === 'gallery') parts.push('from the marketplace');
  if (s.type === 'vsix') parts.push('installed from a file');
  if (s.publisher) parts.push(`by ${s.publisher}`);
  const when = day(s.updatedAt ?? s.installedAt);
  if (when) parts.push(`${s.updatedAt ? 'updated' : 'installed'} ${when}`);
  return parts.join(', ');
}

/**
 * One inventory item in words, shared by the text and the HTML report.
 * @returns {{name:string, extra:string, tags:string[], flags:string[]}}  `extra` follows the name in a quieter voice
 */
export function describeItem(item, env) {
  const tags = [];
  let head = item.name;
  let extra = '';
  const style = { dim: (s) => ((extra = s.trim()), '') };
  switch (item.kind) {
    case 'settings-file':
      if (item.details?.allowRules) tags.push(plural(item.details.allowRules, 'allow rule'));
      break;
    case 'mcp-server': {
      const l = item.details?.launcher;
      // Each tool writes "this version of this package" its own way.
      const joiner = l && l.version ? (l.tool === 'uvx' || l.tool === 'uv run' ? '==' : l.version === 'sha256 digest' ? '@' : ['docker', 'podman', 'nerdctl'].includes(l.tool) ? ':' : '@') : '';
      if (l && l.package && ['npx', 'uvx', 'uv run', 'docker', 'podman', 'nerdctl'].includes(l.tool)) head += style.dim(`  ${l.tool} ${l.package}${l.version ? `${joiner}${l.version}` : ''}`);
      else if (item.runs) head += style.dim(`  ${truncate(item.runs, 70)}`);
      if (item.details?.envNames?.length) tags.push(`env: ${item.details.envNames.join(', ')}`);
      if (item.enabled === undefined && item.scope === 'project' && item.agent === 'claude-code') tags.push('not approved on this machine yet');
      if (item.details?.recorded) {
        const d = item.details;
        tags.push(d.builtIn ? 'part of the editor itself' : `recorded by the editor as loaded${d.workspaces?.length ? ` (workspace ${d.workspaces.join(', ')})` : ''}`);
        if (d.declaredBy) tags.push(`declared by ${d.declaredBy}`);
        if (d.tools) tags.push(plural(d.tools, 'tool'));
        if (d.failed) tags.push('its last start failed');
      }
      break;
    }
    case 'hook':
    case 'exec-setting':
    case 'lsp-server':
    case 'monitor':
      if (item.runs) head += style.dim(`  ${truncate(item.runs, 78)}`);
      break;
    case 'skill':
    case 'plugin':
      if (item.details?.missing) tags.push('its installed copy is missing from disk');
      if (item.files !== undefined) tags.push(`${plural(item.files, 'file')}, ${formatBytes(item.bytes ?? 0)}`);
      if (item.sha256) tags.push(`sha256 ${item.sha256.slice(0, 12)}${item.partial ? ' (partial)' : ''}`);
      break;
    case 'extension':
      if (item.source?.version) head += ` ${item.source.version}`;
      break;
    default:
      break;
  }
  if (item.project && item.kind !== 'plugin' && AGENT_NAMES[item.agent] && item.agent !== 'claude-code') tags.unshift(AGENT_NAMES[item.agent]);
  if (['settings-file', 'instructions', 'workflow', 'credential-file'].includes(item.kind)) tags.push(env.display(item.path));
  if (item.kind === 'plugin' && item.scope === 'project' && item.project) tags.push(`installed for project ${env.display(item.project)}`);
  const src = sourceText(item);
  if (src) tags.push(src);
  // "Not pinned" is left unsaid where the "updates itself automatically" flag already says it.
  const autoUpdates = item.flags.includes('auto-update');
  if (item.pin && item.pin !== 'local' && PINS[item.pin] && !(item.pin === 'none' && autoUpdates) && ['mcp-server', 'plugin', 'marketplace'].includes(item.kind)) {
    tags.push(PINS[item.pin].split(':')[0]);
  }
  if (item.via) tags.push(`from plugin ${item.via}`);
  // Names and commands were read from files others may have written: each is kept to one line.
  const shown = (t) => oneLine(env.displayText(t));
  return { name: shown(head), extra: shown(extra), tags: tags.map(shown), flags: flagText(item) };
}

function itemLines(item, env, style) {
  const d = describeItem(item, env);
  const lines = [`    ${d.name}${d.extra ? style.dim(`  ${d.extra}`) : ''}`];
  const more = [...d.tags, ...d.flags.map((t) => style.yellow(t))];
  if (more.length) lines.push(style.dim(`      ${more.join(' · ')}`));
  return lines;
}

function section(title, items, env, style, opts) {
  const out = [style.bold(title)];
  if (items.length === 0) {
    out.push(style.dim('  nothing found'));
    return out;
  }
  for (const kind of KIND_ORDER) {
    const group = items.filter((i) => i.kind === kind);
    if (group.length === 0) continue;
    out.push(`  ${KINDS[kind]} (${group.length})`);
    const max = opts.all ? Infinity : 25;
    for (const item of group.slice(0, max)) out.push(...itemLines(item, env, style));
    if (group.length > max) out.push(style.dim(`    …and ${group.length - max} more. Run with --all to list everything.`));
  }
  return out;
}

export function renderInventory(ctx, style, opts = {}) {
  const { inventory: inv, env } = ctx;
  const out = [header(ctx, style, 'inventory'), '', lookedAt(ctx, style), ''];
  const names = { 'claude-code': 'Claude Code', cursor: 'Cursor', codex: 'Codex', 'gemini-cli': 'Gemini CLI', 'claude-desktop': 'Claude Desktop', openclaw: 'OpenClaw', shared: 'Shared between agents' };
  for (const e of inv.editors ?? []) names[e.id] ??= e.name;

  const machine = inv.items.filter((i) => !i.project || i.kind === 'plugin');
  const agentsSeen = [...new Set(machine.map((i) => i.agent))];
  const orderOf = (a) => ['claude-code', 'cursor', 'codex', 'gemini-cli', 'claude-desktop', 'openclaw', 'shared'].indexOf(a) + 1 || 99;
  agentsSeen.sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b));
  for (const agent of agentsSeen) {
    out.push(...section(`${names[agent] ?? agent}: on this machine`, machine.filter((i) => i.agent === agent), env, style, opts), '');
  }
  for (const p of inv.projects) {
    if (!p.exists) continue;
    const items = inv.items.filter((i) => i.project && i.kind !== 'plugin' && samePathLoose(i.project, p.root));
    if (items.length === 0 && inv.projects.length > 1) continue; // keep a long project list readable
    out.push(...section(`Project ${env.display(p.root)}`, items, env, style, opts), '');
  }

  const all = inv.items;
  const runners = countRunners(inv);
  const hidden = all.filter((i) => i.flags.includes('hidden-characters')).length;
  const secrets = all.filter((i) => i.flags.includes('inline-secret')).length;
  out.push(style.bold('Summary'));
  out.push(`  ${plural(all.length, 'item')} loaded by your coding agents and editors`);
  out.push(`  ${plural(runners.total, 'program')} started on this machine under your account${runners.total ? ` (${runners.parts.map((p) => plural(p.n, p.one, p.many)).join(', ')})` : ''}`);
  if (runners.total) out.push(`  ${runners.floating} of those can change without you choosing it (not pinned to a version, or updated automatically)`);
  if (hidden) out.push(style.yellow(`  ${plural(hidden, 'file')} with invisible characters: worth opening in an editor that shows them`));
  if (secrets) out.push(style.yellow(`  ${plural(secrets, 'MCP server')} with a credential written in its configuration`));
  if (inv.issues.length) {
    out.push(style.dim(`  ${plural(inv.issues.length, 'file')} could not be read${opts.verbose ? ':' : ' (run with --verbose to list them).'}`));
    if (opts.verbose) for (const i of inv.issues) out.push(style.dim(`    ${env.display(i.path)}: ${i.problem}`));
  }
  if (opts.verbose) {
    out.push('', style.bold('Places examined'));
    for (const l of inv.looked) out.push(style.dim(`  ${l.found ? 'found  ' : 'absent '} ${l.label}: ${env.display(l.path)}`));
  }
  out.push('', style.dim('Run "wasihit" to check this machine against known incidents.'));
  return out.join('\n');
}

function samePathLoose(a, b) {
  return String(a).toLowerCase().replace(/[\\/]+$/, '') === String(b).toLowerCase().replace(/[\\/]+$/, '');
}

export function renderCampaigns(checks, style) {
  const out = [style.bold('Incidents and exposures this version checks for'), ''];
  for (const c of checks) {
    out.push(`${style.bold(c.title)}  ${style.dim(`${dated(c)} · id ${c.id}`)}`);
    out.push(wrap(c.summary, WIDTH, '  '));
    for (const s of c.sources) out.push(style.dim(`  ${s.title ? `${s.title}: ` : ''}${s.url}`));
    out.push('');
  }
  return out.join('\n');
}
