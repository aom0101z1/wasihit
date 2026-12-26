// Output for people. Paths are shown relative to the home folder (~) so a report can be
// pasted into an issue or a chat without the user name in it.

import { KINDS, KIND_ORDER, FLAGS, PINS } from '../inventory/model.mjs';
import { STATUS_ORDER } from '../checks/index.mjs';
import { day, formatBytes, plural, truncate, wrap } from '../util/format.mjs';

const WIDTH = 100;

function badge(style, status) {
  const label = { hit: ' HIT ', exposed: ' EXPOSED ', note: ' NOTE ', clear: ' CLEAR ', unknown: ' UNKNOWN ' }[status] ?? ` ${status} `;
  const paint = { hit: style.redBg, exposed: style.yellowBg, note: style.cyan, clear: style.greenBg, unknown: style.grayBg }[status] ?? style.bold;
  return style.enabled ? paint(label) : `[${label.trim()}]`;
}

function header(ctx, style, what) {
  return `${style.bold(`wasihit ${ctx.version}`)}  ${style.dim(`${what} · read-only · offline · nothing leaves this machine`)}`;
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
  const sorted = [...results].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || (a.disclosed < b.disclosed ? 1 : -1));
  const pad = '           ';

  for (const r of sorted) {
    const b = badge(style, r.status);
    const gap = ' '.repeat(Math.max(1, 11 - (style.enabled ? r.status.length + 2 : r.status.length + 2)));
    out.push(`${b}${gap}${style.bold(r.title)}  ${style.dim(`reported ${r.disclosed}`)}`);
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
  else line = style.green(style.bold(`No sign of the ${plural(results.length, 'known incident')} checked.`));
  if (!hits && !exposed && notes) line += ` ${plural(notes, 'check')} left a note worth reading.`;
  out.push(line);
  out.push(style.dim('A clear result means none of the known indicators were found. It is not proof that a machine is clean.'));
  if (inv.issues.length) {
    out.push(style.dim(`${plural(inv.issues.length, 'file')} could not be read${opts.verbose ? ':' : ' (run with --verbose to list them).'}`));
    if (opts.verbose) for (const i of inv.issues) out.push(style.dim(`  ${env.display(i.path)}: ${i.problem}`));
  }
  out.push(style.dim('Run "wasihit scan" to list everything your coding agents load.'));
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
  return { name: env.displayText(head), extra: env.displayText(extra), tags: tags.map((t) => env.displayText(t)), flags: flagText(item) };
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
  const runs = all.filter((i) => i.flags.includes('runs-code') && i.enabled !== false).length;
  const floating = all.filter((i) => (i.pin === 'none' || i.pin === 'remote') && i.enabled !== false && ['mcp-server', 'plugin'].includes(i.kind)).length;
  const hidden = all.filter((i) => i.flags.includes('hidden-characters')).length;
  const secrets = all.filter((i) => i.flags.includes('inline-secret')).length;
  out.push(style.bold('Summary'));
  out.push(`  ${plural(all.length, 'item')} loaded by your coding agents and editors`);
  out.push(`  ${plural(runs, 'entry', 'entries')} that start a program on this machine (hooks, MCP servers, command settings, plugin programs)`);
  out.push(`  ${plural(floating, 'MCP server or plugin', 'MCP servers and plugins')} whose content can change without you choosing it`);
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
    out.push(`${style.bold(c.title)}  ${style.dim(`reported ${c.disclosed} · id ${c.id}`)}`);
    out.push(wrap(c.summary, WIDTH, '  '));
    for (const s of c.sources) out.push(style.dim(`  ${s.title ? `${s.title}: ` : ''}${s.url}`));
    out.push('');
  }
  return out.join('\n');
}
