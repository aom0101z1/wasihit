// Everything Claude Code loads, from the locations its documentation lists
// (https://code.claude.com/docs/en/settings, /hooks, /mcp, /plugins, /skills, /memory).

import path from 'node:path';
import { isDir, isFile, listDir } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { sha256File } from '../util/hash.mjs';
import { redact } from '../util/secrets.mjs';
import { truncate } from '../util/format.mjs';
import { addMcpServers } from './mcp.mjs';
import { addClaudeHooks, addInstructionFile, addMarkdownItems, addRulesUnder, addSkillsUnder, describeTree } from './components.mjs';

const AGENT = 'claude-code';

/** Settings keys whose value is a program or shell command that Claude Code runs. */
const EXEC_KEYS = [
  'statusLine',
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport',
  'gcpAuthRefresh',
  'otelHeadersHelper',
  'customHeadersHelper',
  'fileSuggestion',
  'policyHelper',
  'processWrapper',
  'sshHostCommands',
  'sandbox.ripgrep',
  'sandbox.bwrapPath',
  'sandbox.socatPath',
];

function dig(obj, dotted) {
  let cur = obj;
  for (const part of dotted.split('.')) {
    if (!isObject(cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** The command line inside a setting, whatever shape the setting has. */
function commandOf(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(' ');
  if (isObject(value)) {
    if (typeof value.command === 'string') {
      const args = Array.isArray(value.args) ? value.args.filter((a) => typeof a === 'string') : [];
      return [value.command, ...args].join(' ');
    }
    return JSON.stringify(value);
  }
  return '';
}

function count(v) {
  return Array.isArray(v) ? v.length : 0;
}

export function marketplaceSource(src) {
  if (typeof src === 'string') return { type: 'marketplace', url: src };
  if (!isObject(src)) return { type: 'marketplace' };
  return {
    type: 'marketplace',
    how: src.source,
    repo: typeof src.repo === 'string' ? src.repo : undefined,
    url: typeof src.url === 'string' ? src.url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1') : undefined,
    ref: typeof src.ref === 'string' ? src.ref : undefined,
    path: typeof src.path === 'string' ? src.path : undefined,
  };
}

/**
 * One settings file: the file itself, and the hooks, command settings and marketplaces it declares.
 * @returns the parsed settings, or null if the file is absent or unreadable
 */
export function addClaudeSettings(inv, file, scope, project) {
  const exists = isFile(file);
  inv.look(`Claude Code ${scope} settings`, file, exists);
  if (!exists) return null;
  const json = readJson(file, inv.issues);
  if (!isObject(json)) return null;

  const perms = isObject(json.permissions) ? json.permissions : {};
  const allow = Array.isArray(perms.allow) ? perms.allow : [];
  const flags = [];
  if (perms.defaultMode === 'bypassPermissions') flags.push('bypass-permissions');
  if (json.skipDangerousModePermissionPrompt === true) flags.push('skips-danger-prompt');
  if (json.enableAllProjectMcpServers === true) flags.push('auto-approves-project-mcp');
  if (allow.some((r) => typeof r === 'string' && /^Bash(?:\(\s*(?:\*|:\*|\*\*)?\s*\))?$/.test(r.trim()))) flags.push('broad-shell-rule');

  const base = { agent: AGENT, scope, project, path: file };
  inv.add({
    ...base,
    kind: 'settings-file',
    name: path.basename(file),
    sha256: sha256File(file) ?? undefined,
    flags,
    details: {
      allowRules: allow.length,
      denyRules: count(perms.deny),
      askRules: count(perms.ask),
      defaultMode: typeof perms.defaultMode === 'string' ? perms.defaultMode : undefined,
      envNames: isObject(json.env) ? Object.keys(json.env) : [],
      // The two settings that limit the others: the Bash sandbox, and the lock on bypass mode.
      sandbox: isObject(json.sandbox) && json.sandbox.enabled === true ? true : undefined,
      bypassLocked: perms.disableBypassPermissionsMode === 'disable' ? true : undefined,
      // A file can switch every hook off, the guard's included, or say that hooks stay on.
      hooksOff: typeof json.disableAllHooks === 'boolean' ? json.disableAllHooks : undefined,
      managedHooksOnly: scope === 'managed' && json.allowManagedHooksOnly === true ? true : undefined,
    },
  });

  const fromRepo = scope === 'project' ? ['from-repo'] : [];
  addClaudeHooks(inv, json.hooks, { ...base, flags: fromRepo }, 'hooks');

  for (const key of EXEC_KEYS) {
    const value = dig(json, key);
    if (value === undefined || value === null || value === '') continue;
    const cmd = commandOf(value);
    if (!cmd) continue;
    inv.add({ ...base, kind: 'exec-setting', name: key, pointer: key, runs: truncate(redact(cmd), 300), flags: ['runs-code', ...fromRepo] });
  }

  // A marketplace named in the user's own settings shows up in known_marketplaces.json once
  // it is fetched, and is listed from there. One named by a project or an administrator is
  // listed here, because it arrives with the folder and not by the user's choice.
  if (scope !== 'user' && isObject(json.extraKnownMarketplaces)) {
    for (const [name, def] of Object.entries(json.extraKnownMarketplaces)) {
      inv.add({
        ...base,
        kind: 'marketplace',
        name,
        pointer: `extraKnownMarketplaces.${name}`,
        source: marketplaceSource(isObject(def) ? def.source : def),
        flags: [...fromRepo, ...(isObject(def) && def.autoUpdate === true ? ['auto-update'] : [])],
        details: { declaredOnly: true },
      });
    }
  }

  // Servers an administrator pushes through managed settings.
  if (scope === 'managed' && isObject(json.managedMcpServers)) {
    addMcpServers(inv, { agent: AGENT, scope, file, pointer: 'managedMcpServers', servers: json.managedMcpServers });
  }
  return json;
}

/** `*.js` workflow scripts in a workflows folder. */
function addWorkflows(inv, dir, base) {
  for (const e of listDir(dir, inv.issues)) {
    if (!e.isFile() || !/\.(?:js|mjs|cjs)$/i.test(e.name)) continue;
    const p = path.join(dir, e.name);
    inv.add({ ...base, kind: 'workflow', name: e.name, path: p, sha256: sha256File(p) ?? undefined, flags: ['runs-code', ...(base.flags ?? [])] });
  }
}

/** The project list and per-project MCP servers that Claude Code keeps in ~/.claude.json. */
export function readClaudeState(inv, env) {
  const projects = new Map(); // resolved path -> entry
  const userServers = [];
  for (const file of env.claudeJsonCandidates) {
    const json = readJson(file, inv.issues);
    inv.look('Claude Code state file', file, json !== undefined);
    if (!isObject(json)) continue;
    if (isObject(json.mcpServers)) userServers.push({ file, servers: json.mcpServers });
    if (isObject(json.projects)) {
      for (const [key, entry] of Object.entries(json.projects)) {
        if (!isObject(entry)) continue;
        const root = path.resolve(key);
        const id = env.caseInsensitiveFs ? root.toLowerCase() : root;
        if (!projects.has(id)) projects.set(id, { root, file, key, entry });
      }
    }
  }
  return { projects, userServers };
}

/** User-level and machine-wide Claude Code configuration. */
export function collectClaudeUser(inv, env, state) {
  const dir = env.claudeDir;
  inv.look('Claude Code folder', dir, isDir(dir));

  // Set by an administrator: files in the system directory, and settings pushed from a server.
  const managed = env.managedClaudeDir;
  if (managed) {
    addClaudeSettings(inv, path.join(managed, 'managed-settings.json'), 'managed');
    for (const e of listDir(path.join(managed, 'managed-settings.d'), inv.issues)) {
      if (e.isFile() && e.name.endsWith('.json')) addClaudeSettings(inv, path.join(managed, 'managed-settings.d', e.name), 'managed');
    }
    const managedMcp = path.join(managed, 'managed-mcp.json');
    const mm = readJson(managedMcp, inv.issues);
    inv.look('Claude Code managed MCP servers', managedMcp, mm !== undefined);
    if (isObject(mm)) addMcpServers(inv, { agent: AGENT, scope: 'managed', file: managedMcp, pointer: 'mcpServers', servers: mm.mcpServers ?? mm });
    addInstructionFile(inv, path.join(managed, 'CLAUDE.md'), { agent: AGENT, scope: 'managed' });
    addSkillsUnder(inv, path.join(managed, '.claude', 'skills'), { agent: AGENT, scope: 'managed' });
  }
  addClaudeSettings(inv, path.join(dir, 'remote-settings.json'), 'managed');

  const settings = [addClaudeSettings(inv, path.join(dir, 'settings.json'), 'user'), addClaudeSettings(inv, path.join(dir, 'settings.local.json'), 'user')];

  for (const { file, servers } of state.userServers) {
    addMcpServers(inv, { agent: AGENT, scope: 'user', file, pointer: 'mcpServers', servers });
  }

  const base = { agent: AGENT, scope: 'user' };
  const skillsDir = path.join(dir, 'skills');
  inv.look('Claude Code personal skills', skillsDir, isDir(skillsDir));
  addSkillsUnder(inv, skillsDir, base);
  // Skills under skills/synced are delivered by the user's claude.ai account, not installed by hand.
  for (const item of inv.items) {
    if (item.kind === 'skill' && item.agent === AGENT && item.scope === 'user' && !item.source) {
      const rel = path.relative(skillsDir, item.path).split(path.sep);
      if (rel[0] === 'synced') item.source = { type: 'account-sync' };
    }
  }
  addMarkdownItems(inv, path.join(dir, 'commands'), 'command', base);
  addMarkdownItems(inv, path.join(dir, 'agents'), 'subagent', base);
  addWorkflows(inv, path.join(dir, 'workflows'), base);
  addInstructionFile(inv, path.join(dir, 'CLAUDE.md'), base);
  addRulesUnder(inv, path.join(dir, 'rules'), base);

  collectClaudePlugins(inv, env, settings.filter(Boolean));
}

/**
 * A project folder, as Claude Code sees it. `stateEntry` is the project's record in
 * ~/.claude.json, if any. With `rootFilesOnly` the folder's own `.claude` directory is left
 * alone: that is for the home folder, whose `.claude` is the user-level configuration.
 */
export function collectClaudeProject(inv, env, root, stateEntry, opts = {}) {
  const dot = path.join(root, '.claude');
  const inDot = !opts.rootFilesOnly;
  const shared = inDot ? addClaudeSettings(inv, path.join(dot, 'settings.json'), 'project', root) : null;
  const local = inDot ? addClaudeSettings(inv, path.join(dot, 'settings.local.json'), 'local', root) : null;

  // Project servers from .mcp.json run only once approved. Record what the user has approved.
  const mcpFile = path.join(root, '.mcp.json');
  const mcp = readJson(mcpFile, inv.issues);
  inv.look('Project MCP servers (.mcp.json)', mcpFile, mcp !== undefined);
  if (isObject(mcp)) {
    const approvedAll = [shared, local].some((s) => s && s.enableAllProjectMcpServers === true);
    const approved = new Set();
    const rejected = new Set();
    for (const s of [shared, local, stateEntry?.entry]) {
      if (!s) continue;
      for (const n of Array.isArray(s.enabledMcpjsonServers) ? s.enabledMcpjsonServers : []) approved.add(n);
      for (const n of Array.isArray(s.disabledMcpjsonServers) ? s.disabledMcpjsonServers : []) rejected.add(n);
    }
    const servers = isObject(mcp.mcpServers) ? mcp.mcpServers : mcp;
    for (const [name, def] of Object.entries(servers)) {
      const enabled = rejected.has(name) ? false : approvedAll || approved.has(name) ? true : undefined;
      addMcpServers(inv, { agent: AGENT, scope: 'project', project: root, file: mcpFile, pointer: 'mcpServers', servers: { [name]: def }, enabled, flags: ['from-repo'] });
    }
  }
  if (stateEntry && isObject(stateEntry.entry.mcpServers)) {
    addMcpServers(inv, {
      agent: AGENT,
      scope: 'local',
      project: root,
      file: stateEntry.file,
      pointer: `projects[${JSON.stringify(stateEntry.key)}].mcpServers`,
      servers: stateEntry.entry.mcpServers,
    });
  }

  const base = { agent: AGENT, scope: 'project', project: root, flags: ['from-repo'] };
  addInstructionFile(inv, path.join(root, 'CLAUDE.md'), base);
  addInstructionFile(inv, path.join(root, 'CLAUDE.local.md'), { ...base, scope: 'local', flags: [] });
  if (!inDot) return;
  addSkillsUnder(inv, path.join(dot, 'skills'), base);
  addMarkdownItems(inv, path.join(dot, 'commands'), 'command', base);
  addMarkdownItems(inv, path.join(dot, 'agents'), 'subagent', base);
  addWorkflows(inv, path.join(dot, 'workflows'), base);
  addInstructionFile(inv, path.join(dot, 'CLAUDE.md'), base, '.claude/CLAUDE.md');
  addRulesUnder(inv, path.join(dot, 'rules'), base);

  // Login files that belong in the home folder and are sometimes committed with a project by mistake.
  for (const rel of ['.claude/.credentials.json', '.codex/auth.json']) {
    const p = path.join(root, ...rel.split('/'));
    if (isFile(p)) inv.add({ agent: rel.startsWith('.codex') ? 'codex' : AGENT, kind: 'credential-file', scope: 'project', project: root, name: rel, path: p, flags: [] });
  }
}

// ---------------------------------------------------------------------------------
// Plugins

function splitPluginKey(key) {
  const at = key.lastIndexOf('@');
  return at > 0 ? [key.slice(0, at), key.slice(at + 1)] : [key, ''];
}

function asList(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function insidePlugin(root, rel) {
  if (typeof rel !== 'string') return null;
  const p = path.resolve(root, rel);
  const back = path.relative(root, p);
  return back.startsWith('..') || path.isAbsolute(back) ? null : p; // a manifest may not point outside its plugin
}

function collectClaudePlugins(inv, env, userSettings) {
  const root = env.claudePluginsDir;
  const installedFile = path.join(root, 'installed_plugins.json');
  const installed = readJson(installedFile, inv.issues);
  inv.look('Claude Code installed plugins', installedFile, installed !== undefined);

  const marketsFile = path.join(root, 'known_marketplaces.json');
  const markets = readJson(marketsFile, inv.issues);
  const declared = new Map();
  for (const s of userSettings) {
    if (isObject(s.extraKnownMarketplaces)) for (const [n, d] of Object.entries(s.extraKnownMarketplaces)) declared.set(n, d);
  }
  const autoUpdates = (name, m) => {
    const d = declared.get(name);
    if (isObject(d) && typeof d.autoUpdate === 'boolean') return d.autoUpdate;
    if (isObject(m) && typeof m.autoUpdate === 'boolean') return m.autoUpdate;
    // Documented default: on for Anthropic's official marketplaces, off for others.
    const repo = isObject(m) && isObject(m.source) ? m.source.repo : undefined;
    return typeof repo === 'string' && repo.toLowerCase().startsWith('anthropics/');
  };
  if (isObject(markets)) {
    for (const [name, m] of Object.entries(markets)) {
      if (!isObject(m)) continue;
      const auto = autoUpdates(name, m);
      inv.add({
        agent: AGENT,
        kind: 'marketplace',
        scope: 'user',
        name,
        path: typeof m.installLocation === 'string' ? m.installLocation : marketsFile,
        source: { ...marketplaceSource(m.source), updatedAt: m.lastUpdated },
        pin: isObject(m.source) && typeof m.source.ref === 'string' && /^[0-9a-f]{7,40}$/i.test(m.source.ref) ? 'commit' : auto ? 'none' : 'manual',
        flags: auto ? ['auto-update'] : [],
      });
    }
  }

  const plugins = isObject(installed) && isObject(installed.plugins) ? installed.plugins : {};
  for (const [key, installs] of Object.entries(plugins)) {
    const [, marketName] = splitPluginKey(key);
    const market = isObject(markets) ? markets[marketName] : undefined;
    for (const inst of asList(installs)) {
      if (!isObject(inst) || typeof inst.installPath !== 'string') continue;
      addPlugin(inv, env, key, inst, market, userSettings, autoUpdates(marketName, market));
    }
  }
}

function pluginEnabled(key, inst, userSettings, inv) {
  // Later entries take precedence: user, then the project's shared and local settings.
  const maps = userSettings.map((s) => s.enabledPlugins);
  if (typeof inst.projectPath === 'string') {
    for (const f of ['settings.json', 'settings.local.json']) {
      const s = readJson(path.join(inst.projectPath, '.claude', f), inv.issues);
      if (isObject(s)) maps.push(s.enabledPlugins);
    }
  }
  let enabled;
  for (const m of maps) if (isObject(m) && typeof m[key] === 'boolean') enabled = m[key];
  return enabled;
}

function addPlugin(inv, env, key, inst, market, userSettings, autoUpdate) {
  const dir = inst.installPath;
  const present = isDir(dir);
  const enabled = pluginEnabled(key, inst, userSettings, inv);
  const scope = typeof inst.scope === 'string' ? inst.scope : 'user';
  const tree = present ? describeTree(dir, inv.issues) : null;
  const manifestFile = path.join(dir, '.claude-plugin', 'plugin.json');
  const manifest = present ? readJson(manifestFile, inv.issues) : undefined;
  const commit = typeof inst.gitCommitSha === 'string' ? inst.gitCommitSha : undefined;

  const flags = [];
  if (tree) flags.push(...tree.flags);
  if (autoUpdate) flags.push('auto-update');
  if (enabled === false) flags.push('disabled');

  const plugin = inv.add({
    agent: AGENT,
    kind: 'plugin',
    scope,
    project: typeof inst.projectPath === 'string' ? inst.projectPath : undefined,
    name: key,
    path: dir,
    enabled,
    sha256: tree?.sha256,
    files: tree?.files,
    bytes: tree?.bytes,
    partial: tree?.partial,
    source: {
      ...marketplaceSource(isObject(market) ? market.source : undefined),
      commit,
      version: typeof inst.version === 'string' ? inst.version : undefined,
      installedAt: inst.installedAt,
      updatedAt: inst.lastUpdated,
    },
    // The installed copy is a fixed commit, but an auto-updating marketplace replaces it without asking.
    pin: autoUpdate ? 'none' : commit ? 'commit' : 'none',
    flags,
    details: {
      missing: present ? undefined : true,
      description: isObject(manifest) && typeof manifest.description === 'string' ? truncate(manifest.description, 160) : undefined,
      author: isObject(manifest) ? (isObject(manifest.author) ? manifest.author.name : manifest.author) : undefined,
    },
    _entries: tree?.entries,
  });
  if (!present) return plugin;

  const base = { agent: AGENT, scope: 'plugin', via: key, enabled, flags: enabled === false ? ['disabled'] : [] };
  const man = isObject(manifest) ? manifest : {};
  const dirsFor = (field, fallback) => {
    const out = [path.join(dir, fallback)];
    for (const rel of asList(man[field])) {
      const p = insidePlugin(dir, rel);
      if (p && !out.includes(p)) out.push(p);
    }
    return out;
  };

  for (const d of dirsFor('skills', 'skills')) addSkillsUnder(inv, d, base);
  for (const d of dirsFor('commands', 'commands')) addMarkdownItems(inv, d, 'command', base);
  for (const d of dirsFor('agents', 'agents')) addMarkdownItems(inv, d, 'subagent', base);
  addWorkflows(inv, path.join(dir, 'workflows'), base);

  // Hooks: hooks/hooks.json, plus anything the manifest names or inlines.
  const hookSources = [path.join(dir, 'hooks', 'hooks.json')];
  for (const h of asList(man.hooks)) {
    if (typeof h === 'string') {
      const p = insidePlugin(dir, h);
      if (p && !hookSources.includes(p)) hookSources.push(p);
    } else if (isObject(h)) {
      addClaudeHooks(inv, isObject(h.hooks) ? h.hooks : h, { ...base, path: manifestFile }, 'hooks');
    }
  }
  for (const f of hookSources) {
    const j = readJson(f, inv.issues);
    if (isObject(j)) addClaudeHooks(inv, isObject(j.hooks) ? j.hooks : j, { ...base, path: f }, 'hooks');
  }

  // MCP servers: .mcp.json, plus anything the manifest names or inlines.
  const addServersFrom = (file) => {
    const j = readJson(file, inv.issues);
    if (isObject(j)) addMcpServers(inv, { ...base, file, pointer: 'mcpServers', servers: isObject(j.mcpServers) ? j.mcpServers : j });
  };
  addServersFrom(path.join(dir, '.mcp.json'));
  for (const m of asList(man.mcpServers)) {
    if (typeof m === 'string') {
      const p = insidePlugin(dir, m);
      if (p && p !== path.join(dir, '.mcp.json')) addServersFrom(p);
    } else if (isObject(m)) {
      addMcpServers(inv, { ...base, file: manifestFile, pointer: 'mcpServers', servers: m });
    }
  }

  // Language servers and monitors are long-running programs the plugin starts.
  const addCommands = (file, kind, pick) => {
    const j = readJson(file, inv.issues);
    if (j === undefined) return;
    for (const [name, def] of pick(j)) {
      if (!isObject(def) || typeof def.command !== 'string') continue;
      inv.add({ ...base, kind, name, path: file, runs: truncate(redact(commandOf(def)), 300), flags: ['runs-code', ...base.flags] });
    }
  };
  const namedEntries = (j) => {
    const list = isObject(j) && Array.isArray(j.monitors) ? j.monitors : j;
    if (Array.isArray(list)) return list.map((d, i) => [isObject(d) && typeof d.name === 'string' ? d.name : `#${i + 1}`, d]);
    return isObject(list) ? Object.entries(list) : [];
  };
  addCommands(path.join(dir, '.lsp.json'), 'lsp-server', (j) => (isObject(j) ? Object.entries(isObject(j.lspServers) ? j.lspServers : j) : []));
  if (isObject(man.lspServers)) {
    for (const [name, def] of Object.entries(man.lspServers)) {
      if (isObject(def) && typeof def.command === 'string') inv.add({ ...base, kind: 'lsp-server', name, path: manifestFile, runs: truncate(redact(commandOf(def)), 300), flags: ['runs-code', ...base.flags] });
    }
  }
  addCommands(path.join(dir, 'monitors', 'monitors.json'), 'monitor', namedEntries);

  // Programs in bin/ are put on the PATH of the agent's shell.
  for (const e of listDir(path.join(dir, 'bin'), inv.issues)) {
    if (!e.isFile()) continue;
    const p = path.join(dir, 'bin', e.name);
    inv.add({ ...base, kind: 'plugin-bin', name: e.name, path: p, sha256: sha256File(p) ?? undefined, flags: ['runs-code', ...base.flags] });
  }
  return plugin;
}
