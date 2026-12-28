// Recovery: what to do after a check found something, in order, for this machine.
//
// wasihit does not clean a machine, and this module does not change that. It reads nothing
// new and writes nothing: it arranges what the tool already knows into the order a person
// should work in.
//   1. The steps that the incident's own sources give (from the feed).
//   2. The keys and logins found on this machine, which a program running under this
//      account could have read (from reach), most urgent first, each with how to make a
//      stolen copy stop working.
//   3. Where each thing that was found is and, for the kinds whose removal is the same in
//      every incident (an editor extension, a skill, an MCP server), how to remove it.
// Only what an incident's sources call malicious gets a way to remove it. Something that
// is merely at risk (a genuine extension in a version to update, a skill with a name the
// attack also used) is left to the incident's steps, and so are the files an attack drops
// elsewhere. Whether to delete those, keep them as evidence or reinstall the system
// differs from one attack to the next, and a wrong general rule here would do more harm
// than no rule.

import path from 'node:path';
import { newestFirst } from '../checks/index.mjs';
import { oneLine } from '../util/format.mjs';
import { lstat, realpath } from '../util/fs.mjs';
import { deleteCommand, shellName, uninstallCommand } from './commands.mjs';
import { TIERS, howToReplace, tierOf } from './rotate.mjs';
import { sayStep } from './words.mjs';

const LEVELS = { critical: 0, warning: 1, note: 2 };
const found = (r) => r.status === 'hit' || r.status === 'exposed';

/** A name read from a file, as it may be printed inside a sentence. */
const plain = (s) => oneLine(s ?? '');

/** A path in the form two paths are compared in on this machine. */
function comparable(env, p) {
  const n = path.normalize(String(p)).replace(/[\\/]+$/, '');
  return env.caseInsensitiveFs ? n.toLowerCase() : n;
}

function isInside(env, folder, p) {
  const base = comparable(env, folder);
  const x = comparable(env, p);
  return x === base || x.startsWith(base + path.sep);
}

/** The installed extension or skill whose folder holds this location, if any: the innermost one. */
function holderOf(ctx, location) {
  let best = null;
  for (const item of ctx.inventory.items) {
    if (item.kind !== 'extension' && item.kind !== 'skill') continue;
    if (!isInside(ctx.env, item.path, location)) continue;
    if (!best || String(item.path).length > String(best.path).length) best = item;
  }
  return best;
}

const editorName = (inv, id) => (inv.editors ?? []).find((e) => e.id === id)?.name ?? id;

/** An extensions folder that belongs to an editor's remote server has no command-line program of its own here. */
const isServerFolder = (extensionsDir) => /-server(?:-insiders)?$/.test(path.basename(path.dirname(extensionsDir)));

/** Where a folder that is a link leads, or null for a real folder. A command for a link would remove the link and leave the files. */
function linkTarget(env, folder) {
  const st = lstat(folder);
  return st && st.isSymbolicLink() ? env.display(realpath(folder) ?? folder) : null;
}

/**
 * How to remove one editor extension. Deleting the folder comes first and the editor's
 * own uninstall second: an extension may name a script to run when it is uninstalled,
 * and with the folder gone there is nothing left for the editor to run.
 */
function extensionRemoval(ctx, { editor, id, trace, location }) {
  const { env, inventory: inv } = ctx;
  const name = editorName(inv, editor);
  if (trace === 'removal list') return { key: `note|${location}|${id}`, target: location, steps: [{ say: 'ext-removal-note', editor: name }] };
  const extensionsDir = path.dirname(location);
  const unlist = isServerFolder(extensionsDir) ? null : uninstallCommand(editor, id);
  if (trace === 'installed list') {
    return { key: `list|${location}|${id}`, target: location, steps: [unlist ? { say: 'ext-listed-only', editor: name, command: unlist } : { say: 'ext-listed-only-manual', editor: name }] };
  }
  const link = linkTarget(env, location);
  const del = link ? null : deleteCommand(location, env);
  return {
    key: `folder|${comparable(env, location)}`,
    target: location,
    steps: [
      link ? { say: 'ext-link', editor: name, target: link } : del ? { say: 'ext-folder', editor: name, command: del } : { say: 'ext-folder-manual', editor: name },
      unlist ? { say: 'ext-unlist', editor: name, command: unlist } : { say: 'ext-unlist-manual', editor: name },
    ],
  };
}

function skillRemoval(ctx, item) {
  const { env } = ctx;
  if (item.via) return { key: `plugin|${item.via}`, target: item.path, steps: [{ say: 'skill-plugin', plugin: plain(item.via) }] };
  const link = item.details?.linkedTo ? env.display(item.details.linkedTo) : linkTarget(env, item.path);
  if (link) return { key: `folder|${comparable(env, item.path)}`, target: item.path, steps: [{ say: 'skill-link', target: link }] };
  const del = deleteCommand(item.path, env);
  const steps = [];
  if (item.source?.type === 'account-sync') steps.push({ say: 'skill-synced' });
  steps.push(del ? { say: 'skill-folder', command: del } : { say: 'folder-manual' });
  if (item.project && isInside(env, item.project, item.path)) steps.push({ say: 'skill-project', project: env.display(item.project) });
  return { key: `folder|${comparable(env, item.path)}`, target: item.path, steps };
}

function serverRemoval(ctx, f) {
  const { env } = ctx;
  const s = f.subject;
  if (s.plugin) return { key: `mcp-plugin|${s.plugin}`, target: f.location, steps: [{ say: 'mcp-plugin', plugin: plain(s.plugin) }] };
  const steps = [{ say: 'mcp-entry', file: env.display(f.location), name: plain(s.name), section: s.section ? env.displayText(plain(s.section)) : null }];
  if (s.project && isInside(env, s.project, f.location)) steps.push({ say: 'mcp-project' });
  return { key: `mcp|${comparable(env, f.location)}|${s.name}`, target: f.location, steps };
}

const leftToSteps = (f) => ({ key: `see|${f.location ?? f.title}`, target: f.location ?? null, steps: [{ say: 'see-steps' }], left: true });

/** What removing the thing one finding points at would take: `steps`, or the note that the incident's steps cover it. */
function removalFor(ctx, f) {
  const s = f.subject;
  if (s?.kind === 'extension' && f.location) return extensionRemoval(ctx, { editor: s.editor, id: s.id, trace: s.trace, location: f.location });
  if (s?.kind === 'mcp-server' && f.location) return serverRemoval(ctx, f);
  if (!s && f.location) {
    const item = holderOf(ctx, f.location);
    if (item?.kind === 'extension') return extensionRemoval(ctx, { editor: item.agent, id: item.name, trace: 'folder', location: item.path });
    if (item?.kind === 'skill') return skillRemoval(ctx, item);
  }
  return leftToSteps(f);
}

/**
 * One entry per thing to remove, however many findings point at it. Things with their own
 * steps first, the worst first. A finding that is not critical says "at risk", not
 * "malicious": it gets no steps of its own, and is listed with a thing that is being
 * removed anyway when it points at the same one.
 */
function removal(ctx, incidents) {
  const entries = new Map();
  const add = (how, f, r) => {
    let e = entries.get(how.key);
    if (!e) entries.set(how.key, (e = { level: f.level, target: how.target, left: Boolean(how.left), steps: how.steps, findings: [], incidents: [] }));
    if (LEVELS[f.level] < LEVELS[e.level]) e.level = f.level;
    if (!e.findings.includes(f.title)) e.findings.push(f.title);
    if (!e.incidents.includes(r.id)) e.incidents.push(r.id);
  };
  const atRisk = [];
  for (const r of incidents) {
    for (const f of r.findings) {
      if (f.level === 'critical') add(removalFor(ctx, f), f, r);
      else if (f.level !== 'note') atRisk.push([f, r]);
    }
  }
  for (const [f, r] of atRisk) {
    const how = removalFor(ctx, f);
    add(entries.has(how.key) ? how : leftToSteps(f), f, r);
  }
  const list = [...entries.values()];
  const rank = new Map(list.map((e, i) => [e, i]));
  return list.sort((a, b) => Number(a.left) - Number(b.left) || LEVELS[a.level] - LEVELS[b.level] || rank.get(a) - rank.get(b));
}

/** The stores reach found, in the order to replace them. */
function keys(reach) {
  const tiers = TIERS.map((t) => ({ id: t.id, stores: [] }));
  for (const s of reach.stores) {
    tiers[tierOf(s)].stores.push({ id: s.id, name: s.name, path: s.path ?? null, level: s.level, what: s.what, lines: s.lines ?? [], how: howToReplace(s) });
  }
  // Inside a tier, what can be used as it is comes before what has some protection.
  for (const t of tiers) t.stores.sort((a, b) => Number(a.level !== 'open') - Number(b.level !== 'open'));
  return { found: reach.stores.length, usable: reach.open, protected: reach.guarded, placesExamined: reach.places, tiers: tiers.filter((t) => t.stores.length) };
}

const brief = (r) => ({ id: r.id, title: r.title, disclosed: r.disclosed, status: r.status, headline: r.headline, steps: r.remediation ?? [], sources: r.sources ?? [] });

/**
 * @param {{env:object, inventory:import('../inventory/model.mjs').Inventory}} ctx
 * @param {object[]} results   from runChecks()
 * @param {object|null} reach  from scanReach(), or null when the places of credentials were not examined
 * @returns {{state:'hit'|'exposed'|'none',
 *            incidents:object[], setup:object[], unknown:number,
 *            keys:{found:number, usable:number, protected:number, placesExamined:number, tiers:{id:string, stores:object[]}[]}|null,
 *            remove:{level:string, target:string|null, left:boolean, findings:string[], incidents:string[], steps:{say:string, command?:string}[]}[],
 *            shell:string, limits:string[]}}
 *          `state` speaks of known incidents only: 'none' when no incident was found, whatever the checks of the machine's own setup say.
 */
export function buildRecovery(ctx, results, reach) {
  const byWorst = (a, b) => Number(a.status !== 'hit') - Number(b.status !== 'hit') || newestFirst(a, b);
  const incidents = results.filter((r) => r.kind === 'campaign' && found(r)).sort(byWorst);
  const setup = results.filter((r) => r.kind !== 'campaign' && found(r)).sort(byWorst);
  return {
    state: incidents.some((r) => r.status === 'hit') ? 'hit' : incidents.length ? 'exposed' : 'none',
    incidents: incidents.map(brief),
    setup: setup.map(brief),
    unknown: results.filter((r) => r.status === 'unknown').length,
    keys: reach ? keys(reach) : null,
    remove: removal(ctx, incidents),
    shell: shellName(ctx.env),
    limits: [
      'Which keys were taken cannot be told from here, only which were within reach. That is why the list holds all of them.',
      ...(reach?.limits ?? []),
      'Removing what was found does not prove a machine is clean. An attack can leave things no published indicator describes.',
    ],
  };
}

/** The plan with paths written from ~ and every step in words, for --json. */
export function publicRecovery(plan, env) {
  return {
    state: plan.state,
    incidents: plan.incidents,
    setup: plan.setup,
    ...(plan.unknown ? { couldNotFinish: plan.unknown } : {}),
    keys: plan.keys && {
      ...plan.keys,
      tiers: plan.keys.tiers.map((t) => ({
        id: t.id,
        title: TIERS.find((x) => x.id === t.id).title,
        why: TIERS.find((x) => x.id === t.id).why,
        stores: t.stores.map((s) => ({ ...s, path: s.path ? env.display(s.path) : null, what: env.displayText(s.what), lines: s.lines.map((l) => env.displayText(l)) })),
      })),
    },
    remove: plan.remove.map((e) => ({
      level: e.level,
      where: e.target ? env.display(e.target) : null,
      findings: e.findings.map((t) => env.displayText(t)),
      incidents: e.incidents,
      steps: e.steps.map((s) => ({ text: sayStep(s), ...(s.command ? { command: s.command } : {}) })),
    })),
    commandsAreFor: plan.shell,
    limits: plan.limits,
  };
}
