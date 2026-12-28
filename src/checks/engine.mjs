// Matches the indicators of a known campaign against this machine.
//
// A campaign is data, not code: a JSON file in feed/campaigns/ listing indicators that
// researchers published. Each indicator has a `type` handled by one small function here.
// Adding a new incident is therefore a matter of adding a file, which is what makes a
// same-day check possible.

import path from 'node:path';
import { isFile, lstat, listDir, readText } from '../util/fs.mjs';
import { sha256File } from '../util/hash.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { textFilesOf } from '../inventory/components.mjs';
import { plural } from '../util/format.mjs';

const LEVELS = ['note', 'warning', 'critical'];

function expandAll(env, value) {
  const list = Array.isArray(value) ? value : [value];
  return list.map((p) => env.expand(p)).filter(Boolean);
}

// The most folders one wildcard may expand to. A package cache can hold thousands of entries.
const GLOB_LIMIT = 20000;

/**
 * Existing paths that match `p`, where any part of the path may contain `*`.
 * `onCut` is called when more than GLOB_LIMIT entries matched and the rest were left out.
 */
function globLast(p, onCut) {
  const parts = path.normalize(p).split(path.sep);
  let found = [parts[0] === '' ? path.sep : parts[0] + path.sep];
  for (const part of parts.slice(1)) {
    if (part === '') continue;
    const next = [];
    if (!part.includes('*')) {
      for (const dir of found) next.push(path.join(dir, part));
    } else {
      const re = new RegExp(`^${part.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
      for (const dir of found) for (const e of listDir(dir, null)) if (re.test(e.name)) next.push(path.join(dir, e.name));
    }
    found = next;
    if (found.length > GLOB_LIMIT) {
      found = found.slice(0, GLOB_LIMIT);
      onCut?.();
    }
    if (found.length === 0) break;
  }
  return found.filter((f) => lstat(f));
}

/** Tells the reader, once per location, that a search was cut short. */
function cutNote(out, env, p) {
  return () => out.limits.push(`More than ${GLOB_LIMIT.toLocaleString('en-US')} entries matched part of ${env.display(p)}; only the first ${GLOB_LIMIT.toLocaleString('en-US')} were examined.`);
}

/** The text files that make up an inventory item: its own file, or the files of its folder. */
function filesOf(item) {
  if (Array.isArray(item._entries)) return textFilesOf(item._entries, 400).map((e) => e.abs);
  return isFile(item.path) ? [item.path] : [];
}

/**
 * What a finding about an MCP server is about, for the recovery plan: the server's name and
 * where in its settings file it is declared. `location` alone names the file, which may
 * declare several servers.
 */
function serverSubject(s) {
  const tail = `.${s.name}`;
  const section = typeof s.pointer === 'string' && s.pointer.endsWith(tail) ? s.pointer.slice(0, -tail.length) : undefined;
  return { kind: 'mcp-server', name: s.name, agent: s.agent, section, plugin: s.via, project: s.project };
}

function describe(item, env) {
  const where = item.via ? ` (from plugin ${item.via})` : item.project ? ` (project ${env.display(item.project)})` : '';
  return `${item.kind} "${item.name}"${where}`;
}

// Lower-cased file texts, kept for the length of one run so that several indicators can
// search the same files without reading them again.
const textCaches = new WeakMap();
function lowerText(ctx, file) {
  let cache = textCaches.get(ctx.inventory);
  if (!cache) textCaches.set(ctx.inventory, (cache = new Map()));
  if (!cache.has(file)) cache.set(file, (readText(file, null, 1024 * 1024) ?? '').toLowerCase());
  return cache.get(file);
}

/**
 * One function per indicator type. Each receives the indicator, the context, and `out`
 * with arrays to push to: findings, coverage (what was examined), limits (what was not).
 * A finding whose `location` does not say by itself what the thing is (an entry in a
 * settings file, a line in an editor's list) also carries `subject`, which says it.
 */
const MATCHERS = {
  /**
   * A specific build of an editor extension.
   * { type, extensionId, versions:[…], editors?:[…], level, meaning }
   * `editors` limits the match to the editors whose marketplace carried the build.
   */
  'extension-version'(ind, ctx, out) {
    const { inventory: inv, env } = ctx;
    // One extension (extensionId + versions) or several ({ extensions: { id: [versions] } }).
    if (isObject(ind.extensions)) {
      for (const [extensionId, versions] of Object.entries(ind.extensions)) MATCHERS['extension-version']({ ...ind, extensions: undefined, extensionId, versions }, ctx, out);
      return;
    }
    const id = String(ind.extensionId).toLowerCase();
    const versions = new Set(ind.versions ?? []);
    const editors = ind.editors ? new Set(ind.editors) : null;
    const traces = (inv.extensionTraces ?? []).filter((t) => t.id === id);
    const scoped = editors ? traces.filter((t) => editors.has(t.editor)) : traces;
    const editorNames = (inv.editors ?? []).filter((e) => e.found && (!editors || editors.has(e.id))).map((e) => e.name);
    out.coverage.push(editorNames.length ? `extensions of ${editorNames.join(', ')}` : 'no affected editor is installed');
    // One finding per editor and version, described by the strongest trace of it.
    const strength = ['folder', 'removal list', 'installed list'];
    const groups = new Map();
    for (const t of scoped) {
      if (!versions.has(t.version)) continue;
      const key = `${t.editor}|${t.version}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    for (const traces of groups.values()) {
      traces.sort((a, b) => strength.indexOf(a.where) - strength.indexOf(b.where));
      const t = traces[0];
      const editor = (inv.editors ?? []).find((e) => e.id === t.editor)?.name ?? t.editor;
      const how =
        t.where === 'folder'
          ? `is installed in ${editor}`
          : t.where === 'removal list'
            ? `was installed in ${editor} and is waiting to be deleted`
            : `is in ${editor}'s list of installed extensions, though its folder is gone`;
      const installedAt = traces.map((x) => x.installedAt).find(Boolean);
      out.findings.push({
        level: ind.level ?? 'warning',
        title: `${ind.extensionId} ${t.version} ${how}`,
        location: t.path,
        detail: ind.meaning,
        evidence: installedAt ? [`installed ${installedAt}`] : [],
        subject: { kind: 'extension', id: String(ind.extensionId), editor: t.editor, trace: t.where },
      });
    }
    // The same version number in an editor whose marketplace was not affected is worth saying, without alarm.
    if (editors) {
      for (const t of traces) {
        if (editors.has(t.editor) || !versions.has(t.version) || t.where !== 'folder') continue;
        const editor = (inv.editors ?? []).find((e) => e.id === t.editor)?.name ?? t.editor;
        out.notes.push(ind.elsewhere ? `${ind.extensionId} ${t.version} is installed in ${editor}. ${ind.elsewhere}` : `${ind.extensionId} ${t.version} is installed in ${editor}, which the reports do not name as affected.`);
      }
    }
  },

  /**
   * An editor extension that is malicious in every version.
   * { type, ids:[publisher.name…], editors?:[…], level, meaning }
   */
  'extension-installed'(ind, ctx, out) {
    const inv = ctx.inventory;
    const ids = new Map((ind.ids ?? []).map((i) => [String(i).toLowerCase(), String(i)]));
    const editors = ind.editors ? new Set(ind.editors) : null;
    const nameOf = (id) => (inv.editors ?? []).find((e) => e.id === id)?.name ?? id;
    const editorNames = (inv.editors ?? []).filter((e) => e.found && (!editors || editors.has(e.id))).map((e) => e.name);
    out.coverage.push(editorNames.length ? `extensions of ${editorNames.join(', ')} (${plural(ids.size, 'known name')})` : 'no affected editor is installed');
    const strength = ['folder', 'removal list', 'installed list'];
    const groups = new Map();
    for (const t of inv.extensionTraces ?? []) {
      if (!ids.has(t.id) || (editors && !editors.has(t.editor))) continue;
      const key = `${t.editor}|${t.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    for (const traces of groups.values()) {
      traces.sort((a, b) => strength.indexOf(a.where) - strength.indexOf(b.where));
      const t = traces[0];
      const how = t.where === 'folder' ? `is installed in ${nameOf(t.editor)}` : t.where === 'removal list' ? `was installed in ${nameOf(t.editor)} and is waiting to be deleted` : `is in ${nameOf(t.editor)}'s list of installed extensions, though its folder is gone`;
      const installedAt = traces.map((x) => x.installedAt).find(Boolean);
      out.findings.push({
        level: ind.level ?? 'critical',
        title: `${ids.get(t.id)}${t.version ? ` ${t.version}` : ''} ${how}`,
        location: t.path,
        detail: ind.meaning,
        evidence: installedAt ? [`installed ${installedAt}`] : [],
        subject: { kind: 'extension', id: ids.get(t.id), editor: t.editor, trace: t.where },
      });
    }
  },

  /**
   * An installed skill with a name the campaign used.
   * { type, names:[…], agents?:[…], level, meaning }
   * A name proves less than content or a recorded source, so `agents` should limit the
   * match to the agents whose marketplace carried the skills.
   */
  'skill-name'(ind, ctx, out) {
    const names = new Set((ind.names ?? []).map((n) => String(n).toLowerCase()));
    const agents = ind.agents ? new Set(ind.agents) : null;
    const skills = ctx.inventory.ofKind('skill').filter((s) => !agents || agents.has(s.agent));
    out.coverage.push(`names of ${plural(skills.length, 'installed skill')}${ind.where ? ` ${ind.where}` : ''}`);
    for (const s of skills) {
      const folder = String(s.details?.folder ?? path.basename(s.path)).toLowerCase();
      const hit = names.has(folder) ? folder : names.has(String(s.name).toLowerCase()) ? String(s.name).toLowerCase() : null;
      if (!hit) continue;
      out.findings.push({ level: ind.level ?? 'warning', title: `Skill "${s.name}" has a name the campaign used`, location: s.path, detail: ind.meaning, evidence: [`name: ${hit}`] });
    }
  },

  /**
   * An MCP server that is started from a known package.
   * { type, packages:[…], versions?:[…], level, meaning, otherVersion? }
   * With `versions`, a server pinned to a version outside the list is a note, not a finding.
   */
  'mcp-package'(ind, ctx, out) {
    const packages = new Set((ind.packages ?? []).map((p) => String(p).toLowerCase()));
    const versions = ind.versions ? new Set(ind.versions) : null;
    const servers = ctx.inventory.ofKind('mcp-server');
    out.coverage.push(`the program each of ${plural(servers.length, 'MCP server')} starts`);
    for (const s of servers) {
      const l = s.details?.launcher;
      const pkg = typeof l?.package === 'string' ? l.package.toLowerCase() : '';
      if (!packages.has(pkg)) continue;
      const where = `${describe(s, ctx.env)}`;
      if (versions && l.version && !versions.has(l.version)) {
        out.notes.push(`${where} starts ${pkg} ${l.version}. ${ind.otherVersion ?? 'The reports do not name that version as affected.'}`);
        continue;
      }
      out.findings.push({ level: (!l.version && ind.unpinnedLevel) || ind.level || 'critical', title: `${where} starts ${pkg}${l.version ? ` ${l.version}` : ''}`, location: s.path, detail: ind.meaning, evidence: s.runs ? [`runs: ${shorten(ctx.env.displayText(s.runs))}`] : [], subject: serverSubject(s) });
    }
  },

  /**
   * An MCP server recognised by the program it starts. For servers that are installed
   * first and then started by name, so that no package name appears in the setting.
   * { type, commands?:[program names], contains?:[parts of the command line], all?:[parts that must
   *   all be there too], unlessRead?, readNote?, level, meaning }
   * The setting cannot say which version is installed, so this is a reason to look, not proof.
   * A server reported by one of these indicators is not reported again by a later one of the
   * same campaign, so the stronger rule goes first in the file.
   * `unlessRead` names an earlier file-contains indicator that reads the installed copy: when
   * that one found a copy to read, its verdict stands and this one adds a note instead.
   */
  'mcp-command'(ind, ctx, out) {
    const commands = new Set((ind.commands ?? []).map((c) => String(c).toLowerCase()));
    const lower = (list) => (list ?? []).map((c) => String(c).toLowerCase().replace(/\\/g, '/'));
    const parts = lower(ind.contains);
    const required = lower(ind.all);
    const servers = ctx.inventory.ofKind('mcp-server');
    out.coverage.push(`the program each of ${plural(servers.length, 'MCP server')} starts`);
    for (const s of servers) {
      if (!s.runs || !s.details?.launcher) continue; // a remote server starts no program here
      const tool = s.details?.launcher?.tool ?? '';
      const line = String(s.runs).toLowerCase().replace(/\\/g, '/');
      if (!(tool && commands.has(tool)) && !parts.some((p) => line.includes(p))) continue;
      if (!required.every((p) => line.includes(p))) continue;
      if (out.servers.has(s)) continue;
      out.servers.add(s);
      const runs = shorten(ctx.env.displayText(s.runs));
      const copies = ind.unlessRead ? (out.read.get(ind.unlessRead) ?? 0) : 0;
      if (copies > 0) {
        // A copy that was read and flagged already has its own finding; a clean one earns a note.
        if (!out.findings.some((f) => f.indicator === ind.unlessRead)) {
          out.notes.push(`${describe(s, ctx.env)} starts ${runs}. ${ind.readNote ?? 'The installed copy was read by this check.'} (${plural(copies, 'copy', 'copies')} read.)`);
        }
        continue;
      }
      out.findings.push({ level: ind.level ?? 'warning', title: `${describe(s, ctx.env)} starts ${runs}`, location: s.path, detail: ind.meaning, evidence: [`runs: ${runs}`], subject: serverSubject(s) });
    }
  },

  /**
   * A copy of a package, in specific versions, at a known place on disk.
   * { type, paths:[folders that hold a package.json], name?, versions:[…], level, meaning }
   */
  'package-version'(ind, ctx, out) {
    const versions = new Set(ind.versions ?? []);
    const candidates = expandAll(ctx.env, ind.paths ?? ind.path);
    out.coverage.push(ind.covers ?? plural(candidates.length, 'package location'));
    for (const p of candidates) {
      for (const dir of globLast(p, cutNote(out, ctx.env, p))) {
        const pkg = readJson(path.join(dir, 'package.json'), null);
        if (!isObject(pkg) || typeof pkg.version !== 'string') continue;
        if (ind.name && pkg.name !== ind.name) continue;
        if (!versions.has(pkg.version)) continue;
        out.findings.push({ level: ind.level ?? 'critical', title: `${pkg.name ?? path.basename(dir)} ${pkg.version} is on this machine`, location: dir, detail: ind.meaning, evidence: [ctx.env.display(dir)] });
      }
    }
  },

  /** A file or folder the attack leaves behind. { type, paths:[…], level, meaning } */
  'path-exists'(ind, ctx, out) {
    const candidates = expandAll(ctx.env, ind.paths ?? ind.path);
    out.coverage.push(ind.covers ?? plural(candidates.length, 'known file location'));
    for (const p of candidates) {
      for (const hit of globLast(p, cutNote(out, ctx.env, p))) {
        out.findings.push({ level: ind.level ?? 'critical', title: `Found ${ctx.env.display(hit)}`, location: hit, detail: ind.meaning, evidence: [] });
      }
    }
  },

  /** A known string inside a specific file. { type, paths:[…], needles:[…], level, meaning } */
  'file-contains'(ind, ctx, out) {
    const needles = (ind.needles ?? []).map((n) => String(n));
    if (ind.covers) out.coverage.push(ind.covers);
    for (const p of expandAll(ctx.env, ind.paths ?? ind.path)) {
      for (const file of globLast(p, cutNote(out, ctx.env, p))) {
        if (!isFile(file)) continue;
        const text = readText(file, ctx.inventory.issues, 8 * 1024 * 1024);
        if (text === null) continue;
        out.read.set(ind.id, (out.read.get(ind.id) ?? 0) + 1);
        if (!ind.covers) out.coverage.push(ctx.env.display(file));
        // Windows tools sometimes save text as UTF-16; dropping the NUL bytes makes plain text searchable either way.
        const lower = text.replace(/\0/g, '').toLowerCase();
        // `unless`: strings whose presence means a stronger indicator already covers this file.
        if ((ind.unless ?? []).some((u) => lower.includes(String(u).toLowerCase()))) continue;
        for (const n of needles) {
          if (!lower.includes(n.toLowerCase())) continue;
          out.findings.push({ level: ind.level ?? 'critical', title: `${ctx.env.display(file)} contains a known indicator`, location: file, detail: ind.meaning, evidence: [`matched: ${ind.label ? (ind.showMatch ? `${ind.label}: ${shorten(n)}` : ind.label) : shorten(n)}`] });
          break; // one finding per file is enough
        }
      }
    }
  },

  /**
   * A known string anywhere in the files of installed items.
   * { type, in:[kinds], needles:[…], level, meaning }
   */
  'content-contains'(ind, ctx, out) {
    const kinds = ind.in ?? ['skill', 'plugin', 'hook', 'mcp-server', 'instructions', 'command', 'subagent', 'settings-file'];
    const needles = (ind.needles ?? []).map((n) => String(n).toLowerCase());
    const items = ctx.inventory.items.filter((i) => kinds.includes(i.kind));
    let files = 0;
    const reported = new Set();
    for (const item of items) {
      for (const file of filesOf(item)) {
        files += 1;
        const lower = lowerText(ctx, file);
        if (!lower) continue;
        for (const n of needles) {
          if (!lower.includes(n)) continue;
          const key = `${file}|${n}`;
          if (reported.has(key)) continue;
          reported.add(key);
          out.findings.push({
            level: ind.level ?? 'critical',
            title: `Known indicator in ${describe(item, ctx.env)}`,
            location: file,
            detail: ind.meaning,
            evidence: [`matched: ${ind.label ?? shorten(n)}`],
          });
        }
      }
    }
    out.coverage.push(`${plural(files, 'file')} of ${plural(items.length, 'installed item')}`);
  },

  /** A file with a known hash inside installed items. { type, in:[kinds], sha256:[…], level, meaning } */
  'file-sha256'(ind, ctx, out) {
    const kinds = ind.in ?? ['skill', 'plugin', 'extension'];
    const hashes = new Set((ind.sha256 ?? []).map((h) => String(h).toLowerCase()));
    const items = ctx.inventory.items.filter((i) => kinds.includes(i.kind));
    let files = 0;
    for (const item of items) {
      const candidates = [];
      if (Array.isArray(item._entries)) for (const e of item._entries) candidates.push([e.abs, e.sha256]);
      if (item.sha256 && !item._entries) candidates.push([item.path, item.sha256]);
      if (item.details?.mainSha256) candidates.push([path.join(item.path, item.details.main ?? ''), item.details.mainSha256]);
      for (const [file, hash] of candidates) {
        files += 1;
        if (hash && hashes.has(hash)) {
          out.findings.push({ level: ind.level ?? 'critical', title: `A known malicious file is present in ${describe(item, ctx.env)}`, location: file, detail: ind.meaning, evidence: [`sha256 ${hash}`] });
        }
      }
    }
    out.coverage.push(`hashes of ${plural(files, 'file')}`);
  },

  /** A file with a known hash at a specific location. { type, paths:[…], sha256:[…], level, meaning } */
  'path-sha256'(ind, ctx, out) {
    const hashes = new Set((ind.sha256 ?? []).map((h) => String(h).toLowerCase()));
    for (const p of expandAll(ctx.env, ind.paths ?? ind.path)) {
      for (const file of globLast(p, cutNote(out, ctx.env, p))) {
        if (!isFile(file)) continue;
        const hash = sha256File(file);
        if (hash && hashes.has(hash)) out.findings.push({ level: ind.level ?? 'critical', title: `A known malicious file is present: ${ctx.env.display(file)}`, location: file, detail: ind.meaning, evidence: [`sha256 ${hash}`] });
      }
    }
  },

  /**
   * Where an installed skill came from, as recorded by the tool that installed it.
   * { type, repos?:[owner/repo], owners?:[…], hosts?:[…], hostSuffixes?:[…], repoPatterns?:[regex], level, meaning }
   */
  'skill-source'(ind, ctx, out) {
    const skills = ctx.inventory.ofKind('skill');
    const withSource = skills.filter((s) => s.source && (s.source.repo || s.source.url || s.source.owner));
    const repos = new Set((ind.repos ?? []).map((r) => r.toLowerCase()));
    const owners = new Set((ind.owners ?? []).map((r) => r.toLowerCase()));
    const hosts = new Set((ind.hosts ?? []).map((r) => r.toLowerCase()));
    const suffixes = (ind.hostSuffixes ?? []).map((r) => r.toLowerCase());
    const patterns = (ind.repoPatterns ?? []).map((r) => new RegExp(r, 'i'));
    // Installed skills first, then installer records whose skill folder is no longer there.
    const seenRecords = new Set(withSource.map((s) => s.source));
    const gone = (ctx.inventory.skillRecords ?? []).filter((r) => !seenRecords.has(r.source));
    const subjects = [...withSource.map((s) => ({ name: s.name, path: s.path, source: s.source, present: true })), ...gone.map((r) => ({ name: r.name, path: r.source.lockFile, source: r.source, present: false }))];
    for (const s of subjects) {
      const repo = (s.source.repo ?? '').toLowerCase();
      const host = s.source.host ?? hostOf(s.source.url);
      const why =
        (repo && repos.has(repo) && `source repository ${repo}`) ||
        (s.source.owner && owners.has(s.source.owner.toLowerCase()) && `publisher account ${s.source.owner}`) ||
        (repo && owners.has(repo.split('/')[0]) && `source account ${repo.split('/')[0]}`) ||
        (host && hosts.has(host) && `source host ${host}`) ||
        (host && suffixes.some((x) => host.endsWith(x)) && `source host ${host}`) ||
        (repo && patterns.some((re) => re.test(repo)) && `source repository ${repo} matches the campaign's naming pattern`);
      if (!why) continue;
      if (s.present) out.findings.push({ level: ind.level ?? 'critical', title: `Skill "${s.name}" was installed from a campaign source`, location: s.path, detail: ind.meaning, evidence: [why] });
      else out.findings.push({ level: ind.level ?? 'critical', title: `The installer's record shows skill "${s.name}" was installed from a campaign source`, location: s.path, detail: `${ind.meaning} The skill's folder was not found in the places examined, but the record of installing it remains.`, evidence: [why], subject: { kind: 'skill-record', name: s.name } });
    }
    out.coverage.push(`${plural(skills.length, 'installed skill')} (${withSource.length} with a recorded source)${gone.length ? ` and ${plural(gone.length, 'other installer record')}` : ''}`);
    if (skills.length > withSource.length) {
      out.limits.push(`${plural(skills.length - withSource.length, 'skill')} ${skills.length - withSource.length === 1 ? 'has' : 'have'} no recorded source, so only ${skills.length - withSource.length === 1 ? 'its' : 'their'} content could be compared with the campaign.`);
    }
  },
};

function hostOf(url) {
  if (typeof url !== 'string') return '';
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?([^/:?#]+)/i.exec(url);
  return m ? m[1].toLowerCase() : '';
}

function shorten(s) {
  const t = String(s);
  return t.length <= 48 ? t : `${t.slice(0, 45)}…`;
}

export function knownIndicatorTypes() {
  return Object.keys(MATCHERS);
}

/**
 * @param {object} campaign  A feed entry (see feed/README.md)
 * @param {{env:object, inventory:import('../inventory/model.mjs').Inventory}} ctx
 */
export function runCampaign(campaign, ctx) {
  const out = { findings: [], coverage: [], limits: [...(campaign.limits ?? [])], notes: [], read: new Map(), servers: new Set() };
  for (const ind of campaign.indicators ?? []) {
    if (Array.isArray(ind.platforms) && !ind.platforms.includes(ctx.env.platform)) continue;
    const match = MATCHERS[ind.type];
    if (!match) {
      out.limits.push(`This version does not understand the indicator type "${ind.type}". Update wasihit to check it.`);
      continue;
    }
    const before = out.findings.length;
    match(ind, ctx, out);
    for (const f of out.findings.slice(before)) f.indicator = ind.id;
  }
  const worst = out.findings.reduce((m, f) => Math.max(m, LEVELS.indexOf(f.level)), -1);
  const status = worst === 2 ? 'hit' : worst === 1 ? 'exposed' : worst === 0 ? 'note' : 'clear';
  const headline =
    status === 'clear'
      ? 'No sign of this campaign.'
      : status === 'hit'
        ? `${plural(out.findings.filter((f) => f.level === 'critical').length, 'indicator')} of this campaign found.`
        : `${plural(out.findings.length, 'thing')} to look at.`;
  return {
    id: campaign.id,
    kind: 'campaign',
    title: campaign.title,
    disclosed: campaign.disclosed,
    summary: campaign.summary,
    sources: campaign.sources ?? [],
    status,
    headline,
    findings: out.findings,
    notes: out.notes,
    coverage: [...new Set(out.coverage)],
    limits: [...new Set(out.limits)],
    remediation: status === 'clear' ? [] : (campaign.remediation ?? []),
  };
}
