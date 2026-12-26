// What Cursor loads. Cursor was renamed "Grok Build" on 30 November 2026; the desktop app
// and its older command-line agent kept their names on disk (`.cursor`, `~/.cursor`,
// %APPDATA%\Cursor), and those are what is read here. Locations are from the current
// documentation (https://docs.grok.com/build/agents-window/…: mcp, hooks, rules, skills,
// subagents, plugins, reference/permissions, reference/sandbox) and, for the older
// command-line agent, from the archived Cursor CLI reference.
//
// Not read in this version: the new `grok` terminal tool's own settings in ~/.grok (only
// its skills folders are read, in skills-cli.mjs), anything delivered from the team
// dashboard, and state kept in the editor's internal database.
//
// Extensions are handled with the other editors in editors.mjs.

import path from 'node:path';
import { isDir, isFile, listDir } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { sha256File } from '../util/hash.mjs';
import { redact } from '../util/secrets.mjs';
import { truncate } from '../util/format.mjs';
import { addMcpServers } from './mcp.mjs';
import { addInstructionFile, addMarkdownItems, addRulesUnder, addSkill, addSkillsUnder, describeTree } from './components.mjs';

const AGENT = 'cursor';

/**
 * Cursor's hooks file:
 *   { "version": 1, "hooks": { "<event>": [ { "command": "…" } | { "type": "prompt", "prompt": "…" } ] } }
 * A plugin's hooks/hooks.json holds the same `hooks` object.
 */
function addCursorHooks(inv, file, base, label = 'Cursor hooks') {
  const json = readJson(file, inv.issues);
  inv.look(label, file, json !== undefined);
  if (!isObject(json)) return;
  const hooks = isObject(json.hooks) ? json.hooks : json;
  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue;
    list.forEach((h, i) => {
      if (!isObject(h)) return;
      const isPrompt = h.type === 'prompt' || (typeof h.prompt === 'string' && typeof h.command !== 'string');
      const flags = [...(base.flags ?? [])];
      let runs;
      if (isPrompt) runs = `prompt: ${truncate(redact(String(h.prompt ?? '')), 100)}`;
      else {
        runs = truncate(redact(String(h.command ?? '')), 300);
        flags.push('runs-code');
      }
      const matcher = typeof h.matcher === 'string' && h.matcher ? h.matcher : null;
      inv.add({ ...base, kind: 'hook', name: matcher ? `${event} [${matcher}]` : event, path: file, pointer: `hooks.${event}[${i}]`, runs, flags, details: { event, matcher, type: isPrompt ? 'prompt' : 'command' } });
    });
  }
}

function settingsItem(inv, file, scope, project, flags, details) {
  inv.add({ agent: AGENT, kind: 'settings-file', scope, project, name: path.basename(file), path: file, sha256: sha256File(file) ?? undefined, flags: [...flags, ...(scope === 'project' ? ['from-repo'] : [])], details });
}

/** Allow-lists that let the agent run commands and MCP tools without asking. */
function addPermissions(inv, file, scope, project) {
  const json = readJson(file, inv.issues);
  inv.look('Cursor permissions', file, json !== undefined);
  if (!isObject(json)) return;
  const terminal = Array.isArray(json.terminalAllowlist) ? json.terminalAllowlist : [];
  const mcp = Array.isArray(json.mcpAllowlist) ? json.mcpAllowlist : [];
  const flags = [];
  if (terminal.some((r) => typeof r === 'string' && r.trim() === '*')) flags.push('broad-shell-rule');
  if (mcp.some((r) => typeof r === 'string' && r.replace(/\s/g, '') === '*:*')) flags.push('auto-approves-all-mcp-tools');
  settingsItem(inv, file, scope, project, flags, { allowRules: terminal.length + mcp.length });
}

function addSandbox(inv, file, scope, project) {
  const json = readJson(file, inv.issues);
  inv.look('Cursor sandbox settings', file, json !== undefined);
  if (!isObject(json)) return;
  settingsItem(inv, file, scope, project, json.type === 'insecure_none' ? ['sandbox-off'] : [], { sandboxType: typeof json.type === 'string' ? json.type : undefined });
}

/** Permission rules of the older Cursor command-line agent. A project file replaces the user's rules. */
function addCliConfig(inv, file, scope, project) {
  const json = readJson(file, inv.issues);
  inv.look('Cursor CLI settings', file, json !== undefined);
  if (!isObject(json)) return;
  const perms = isObject(json.permissions) ? json.permissions : {};
  const allow = Array.isArray(perms.allow) ? perms.allow : [];
  const flags = [];
  if (allow.some((r) => typeof r === 'string' && /^Shell\(\s*\*?\s*\)$/.test(r.trim()))) flags.push('broad-shell-rule');
  if (json.approvalMode === 'unrestricted') flags.push('bypass-permissions');
  settingsItem(inv, file, scope, project, flags, { allowRules: allow.length, denyRules: Array.isArray(perms.deny) ? perms.deny.length : 0 });
}

function addMcpFile(inv, file, base, label) {
  const json = readJson(file, inv.issues);
  inv.look(label, file, json !== undefined);
  if (!isObject(json)) return;
  addMcpServers(inv, { ...base, file, pointer: 'mcpServers', servers: isObject(json.mcpServers) ? json.mcpServers : json });
}

/** The editor's own settings file: only the keys that change where extensions come from. */
function addEditorSettings(inv, env) {
  const file = path.join(env.appData, 'Cursor', 'User', 'settings.json');
  const json = readJson(file, inv.issues);
  inv.look('Cursor editor settings', file, json !== undefined);
  if (!isObject(json)) return;
  const gallery = json['extensions.gallery.serviceUrl'];
  if (typeof gallery !== 'string' || gallery === '') return;
  settingsItem(inv, file, 'user', undefined, ['custom-extension-gallery'], { extensionGallery: redact(gallery) });
}

// ---------------------------------------------------------------------------------
// Plugins

/** Folders under `root` that hold a plugin manifest. The layout of the cache is not documented, so it is searched. */
function findPluginRoots(root, issues, maxDepth = 5) {
  const out = [];
  const visit = (dir, depth) => {
    if (isFile(path.join(dir, '.cursor-plugin', 'plugin.json')) || (depth > 0 && isFile(path.join(dir, 'plugin.json')))) {
      out.push(dir);
      return;
    }
    if (depth >= maxDepth) return;
    for (const e of listDir(dir, issues)) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue;
      visit(path.join(dir, e.name), depth + 1);
    }
  };
  if (isDir(root)) visit(root, 0);
  return out;
}

function addCursorPlugin(inv, dir, pluginsRoot) {
  const manifestFile = isFile(path.join(dir, '.cursor-plugin', 'plugin.json')) ? path.join(dir, '.cursor-plugin', 'plugin.json') : path.join(dir, 'plugin.json');
  const manifest = readJson(manifestFile, inv.issues);
  const man = isObject(manifest) ? manifest : {};
  const rel = path.relative(pluginsRoot, dir).split(path.sep);
  const local = rel[0] === 'local';
  const name = typeof man.name === 'string' && man.name ? man.name : path.basename(dir);
  const key = local ? `${name} (local)` : name;
  const tree = describeTree(dir, inv.issues);

  inv.add({
    agent: AGENT,
    kind: 'plugin',
    scope: 'user',
    name: key,
    path: dir,
    sha256: tree.sha256,
    files: tree.files,
    bytes: tree.bytes,
    partial: tree.partial,
    source: { type: local ? 'local-folder' : 'marketplace', version: typeof man.version === 'string' ? man.version : undefined, url: typeof man.repository === 'string' ? man.repository : undefined },
    // Marketplace plugins are updated by the editor; a local folder changes only when its owner changes it.
    pin: local ? 'manual' : 'none',
    flags: tree.flags,
    details: {
      description: typeof man.description === 'string' ? truncate(man.description, 160) : undefined,
      author: isObject(man.author) ? man.author.name : man.author,
    },
    _entries: tree.entries,
  });

  const base = { agent: AGENT, scope: 'plugin', via: key };
  addSkillsUnder(inv, path.join(dir, 'skills'), base);
  if (isFile(path.join(dir, 'SKILL.md'))) addSkill(inv, dir, base);
  addMarkdownItems(inv, path.join(dir, 'commands'), 'command', base);
  addMarkdownItems(inv, path.join(dir, 'agents'), 'subagent', base);
  addRulesUnder(inv, path.join(dir, 'rules'), base);
  if (isFile(path.join(dir, 'hooks', 'hooks.json'))) addCursorHooks(inv, path.join(dir, 'hooks', 'hooks.json'), base, 'Cursor plugin hooks');
  if (isFile(path.join(dir, 'mcp.json'))) addMcpFile(inv, path.join(dir, 'mcp.json'), base, 'Cursor plugin MCP servers');
  if (isObject(man.mcpServers)) addMcpServers(inv, { ...base, file: manifestFile, pointer: 'mcpServers', servers: man.mcpServers });
}

// ---------------------------------------------------------------------------------

export function collectCursorUser(inv, env) {
  const dir = path.join(env.home, '.cursor');
  const present = isDir(dir);
  inv.look('Cursor folder', dir, present);
  inv.cursorFound = present;
  const grokDir = path.join(env.home, '.grok');
  inv.grokFound = inv.look('Grok Build terminal tool folder', grokDir, isDir(grokDir));

  // Set by an administrator for every user of the machine.
  if (env.managedCursorDir) addCursorHooks(inv, path.join(env.managedCursorDir, 'hooks.json'), { agent: AGENT, scope: 'managed' }, 'Cursor enterprise hooks');
  if (!present) return;

  const base = { agent: AGENT, scope: 'user' };
  addMcpFile(inv, path.join(dir, 'mcp.json'), base, 'Cursor user MCP servers');
  addCursorHooks(inv, path.join(dir, 'hooks.json'), base);
  addPermissions(inv, path.join(dir, 'permissions.json'), 'user');
  addSandbox(inv, path.join(dir, 'sandbox.json'), 'user');
  addCliConfig(inv, path.join(dir, 'cli-config.json'), 'user');
  addEditorSettings(inv, env);

  // Hooks a team pushes from its dashboard: the app writes each one as a script file here.
  for (const team of listDir(path.join(dir, 'managed'), inv.issues)) {
    if (!team.isDirectory() || !team.name.startsWith('team_')) continue;
    const hooksDir = path.join(dir, 'managed', team.name, 'hooks');
    for (const e of listDir(hooksDir, inv.issues)) {
      if (!e.isFile()) continue;
      const p = path.join(hooksDir, e.name);
      inv.add({ agent: AGENT, kind: 'hook', scope: 'managed', name: `team hook ${e.name}`, path: p, runs: p, sha256: sha256File(p) ?? undefined, flags: ['runs-code'], details: { type: 'command', team: team.name } });
    }
  }

  addSkillsUnder(inv, path.join(dir, 'skills'), base);
  addMarkdownItems(inv, path.join(dir, 'commands'), 'command', base);
  addMarkdownItems(inv, path.join(dir, 'agents'), 'subagent', base);
  addRulesUnder(inv, path.join(dir, 'rules'), base);

  const pluginsRoot = path.join(dir, 'plugins');
  inv.look('Cursor plugins', pluginsRoot, isDir(pluginsRoot));
  for (const p of findPluginRoots(pluginsRoot, inv.issues)) addCursorPlugin(inv, p, pluginsRoot);
}

/**
 * MCP servers the app itself recorded as loaded. For every workspace it keeps a folder
 *   ~/.cursor/projects/<workspace>/mcps/<server id>/SERVER_METADATA.json   { serverIdentifier, serverName }
 * with a tools/ folder (one file per tool) and, when the server failed to start, a
 * STATUS.md. This layout is not documented: it is what Grok Build wrote on Windows in
 * December 2026. It matters because the app loads servers that are in none of its own
 * settings files, such as the ones declared by Claude Code plugins.
 *
 * Runs after every settings file has been read, so that a server already listed from its
 * declaration is not listed twice.
 */
export function collectCursorMcpRecords(inv, env) {
  const root = path.join(env.home, '.cursor', 'projects');
  const found = new Map();
  for (const ws of listDir(root, inv.issues)) {
    if (!ws.isDirectory()) continue;
    const mcps = path.join(root, ws.name, 'mcps');
    for (const e of listDir(mcps, inv.issues)) {
      if (!e.isDirectory()) continue;
      const dir = path.join(mcps, e.name);
      const meta = readJson(path.join(dir, 'SERVER_METADATA.json'), inv.issues);
      if (!isObject(meta)) continue;
      const id = typeof meta.serverIdentifier === 'string' && meta.serverIdentifier ? meta.serverIdentifier : e.name;
      const name = typeof meta.serverName === 'string' && meta.serverName ? meta.serverName : id;
      const rec = found.get(id) ?? { id, name, dir, workspaces: [], tools: 0, failed: false };
      rec.workspaces.push(ws.name);
      rec.tools = Math.max(rec.tools, listDir(path.join(dir, 'tools'), inv.issues).filter((t) => t.isFile() && t.name.endsWith('.json')).length);
      if (isFile(path.join(dir, 'STATUS.md'))) rec.failed = true;
      found.set(id, rec);
    }
  }
  inv.look('Cursor record of loaded MCP servers', root, found.size > 0);

  const declared = inv.items.filter((i) => i.kind === 'mcp-server');
  for (const rec of found.values()) {
    if (declared.some((i) => i.agent === AGENT && i.name === rec.name)) continue;
    const builtIn = /^cursor-/.test(rec.id);
    // "plugin-<plugin>-<server>": a server that a Claude Code plugin declares.
    const origin = /^plugin-/.test(rec.id) ? declared.find((i) => i.agent === 'claude-code' && i.name === rec.name && i.via) : undefined;
    inv.add({
      agent: AGENT,
      kind: 'mcp-server',
      scope: 'user',
      name: rec.name,
      path: rec.dir,
      runs: origin?.runs,
      flags: builtIn ? [] : ['not-in-settings'],
      details: {
        recorded: true,
        identifier: rec.id,
        builtIn: builtIn || undefined,
        workspaces: rec.workspaces,
        tools: rec.tools,
        failed: rec.failed || undefined,
        declaredBy: origin ? `Claude Code plugin ${origin.via}` : undefined,
      },
    });
  }
}

export function collectCursorProject(inv, env, root) {
  const dot = path.join(root, '.cursor');
  const base = { agent: AGENT, scope: 'project', project: root, flags: ['from-repo'] };
  addInstructionFile(inv, path.join(root, '.cursorrules'), base);
  if (!isDir(dot)) return;
  addMcpFile(inv, path.join(dot, 'mcp.json'), base, 'Cursor project MCP servers');
  addCursorHooks(inv, path.join(dot, 'hooks.json'), base);
  addPermissions(inv, path.join(dot, 'permissions.json'), 'project', root);
  addSandbox(inv, path.join(dot, 'sandbox.json'), 'project', root);
  if (isFile(path.join(dot, 'cli.json'))) addCliConfig(inv, path.join(dot, 'cli.json'), 'project', root);
  addRulesUnder(inv, path.join(dot, 'rules'), base);
  addSkillsUnder(inv, path.join(dot, 'skills'), base);
  addMarkdownItems(inv, path.join(dot, 'commands'), 'command', base);
  addMarkdownItems(inv, path.join(dot, 'agents'), 'subagent', base);

  // Shell commands the app runs when it creates a worktree for an agent.
  const wtFile = path.join(dot, 'worktrees.json');
  const wt = readJson(wtFile, inv.issues);
  if (isObject(wt)) {
    for (const key of ['setup-worktree', 'setup-worktree-unix', 'setup-worktree-windows']) {
      const v = wt[key];
      const cmd = Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' && ') : typeof v === 'string' ? v : '';
      if (cmd) inv.add({ ...base, kind: 'exec-setting', name: key, path: wtFile, pointer: key, runs: truncate(redact(cmd), 300), flags: ['runs-code', 'from-repo'] });
    }
  }
}
