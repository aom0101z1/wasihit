// What OpenAI's Codex command-line agent loads. Locations and key names are from its
// documentation as of December 2026 (config reference, hooks, rules, plugins, AGENTS.md):
//
//   ~/.codex (or $CODEX_HOME)   config.toml, hooks.json, rules/*.rules, agents/*.toml,
//                               prompts/*.md, AGENTS.override.md, AGENTS.md, plugins/cache
//   <project>/.codex            config.toml, hooks.json, rules/, agents/
//   machine-wide                /etc/codex, %ProgramData%\OpenAI\Codex
//
// A project's .codex folder is honoured only when the user's config marks the project as
// trusted ([projects."<path>"] trust_level = "trusted"); otherwise its items are listed
// as not loaded. Skills in ~/.agents/skills and AGENTS.md in a project are shared between
// agents and are read in skills-cli.mjs. Not read: settings delivered by device management,
// per-profile config files, and the requirements file an administrator can set.
//
// Tested against sample files only: no Codex install was available on the machine this
// was written on.

import path from 'node:path';
import { isDir, isFile, listDir, readText } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { parseToml } from '../util/toml.mjs';
import { sha256File } from '../util/hash.mjs';
import { redact } from '../util/secrets.mjs';
import { truncate } from '../util/format.mjs';
import { addMcpServers } from './mcp.mjs';
import { addClaudeHooks, addInstructionFile, addMarkdownItems, addSkillsUnder, describeTree } from './components.mjs';

const AGENT = 'codex';

function readToml(inv, file) {
  const text = readText(file, inv.issues);
  if (text === null) return undefined;
  const { data, skipped } = parseToml(text);
  if (skipped) inv.issues.push({ path: file, problem: `${skipped} line${skipped === 1 ? '' : 's'} could not be read as TOML` });
  return data;
}

/** Codex's field names, as the shared MCP reader expects them. */
function addCodexMcp(inv, servers, base, file, pointer) {
  if (!isObject(servers)) return;
  for (const [name, def] of Object.entries(servers)) {
    if (!isObject(def)) continue;
    const server = { command: def.command, args: def.args, env: def.env, url: def.url, headers: def.http_headers, headersHelper: def.http_headers_helper };
    const flags = [...(base.flags ?? [])];
    if (def.default_tools_approval_mode === 'approve' || def.default_tools_approval_mode === 'auto') flags.push('trusted-server');
    addMcpServers(inv, { ...base, flags, file, pointer, servers: { [name]: server }, enabled: def.enabled === false ? false : undefined });
  }
}

/** hooks.json holds { "hooks": { Event: [ { matcher, hooks: [ { type, command } ] } ] } }, the shape Claude Code uses. */
function addHooksFile(inv, file, base, label) {
  const json = readJson(file, inv.issues);
  inv.look(label, file, json !== undefined);
  if (isObject(json)) addClaudeHooks(inv, isObject(json.hooks) ? json.hooks : json, { ...base, path: file }, 'hooks');
}

/** @returns {object|undefined} the parsed file */
function addConfig(inv, file, base, label) {
  const cfg = readToml(inv, file);
  inv.look(label, file, cfg !== undefined);
  if (!isObject(cfg)) return undefined;

  const flags = [...(base.flags ?? [])];
  if (cfg.approval_policy === 'never') flags.push('bypass-permissions');
  if (cfg.sandbox_mode === 'danger-full-access' || cfg.default_permissions === ':danger-full-access') flags.push('sandbox-off');
  inv.add({
    ...base,
    kind: 'settings-file',
    name: path.basename(file),
    path: file,
    sha256: sha256File(file) ?? undefined,
    flags,
    details: {
      approvalPolicy: typeof cfg.approval_policy === 'string' ? cfg.approval_policy : undefined,
      sandboxMode: typeof cfg.sandbox_mode === 'string' ? cfg.sandbox_mode : undefined,
      sandboxNetworkAccess: isObject(cfg.sandbox_workspace_write) && cfg.sandbox_workspace_write.network_access === true ? true : undefined,
    },
  });

  addCodexMcp(inv, cfg.mcp_servers, base, file, 'mcp_servers');
  if (isObject(cfg.hooks)) {
    const off = isObject(cfg.features) && cfg.features.hooks === false;
    addClaudeHooks(inv, cfg.hooks, { ...base, path: file, ...(off ? { enabled: false } : {}) }, 'hooks');
  }

  // Settings that name a program for Codex to start.
  const addCommandSetting = (name, argv) => {
    const line = (Array.isArray(argv) ? argv : [argv]).filter((s) => typeof s === 'string').join(' ');
    if (line) inv.add({ ...base, kind: 'exec-setting', name, path: file, pointer: name, runs: truncate(redact(line), 300), flags: [...(base.flags ?? []), 'runs-code'] });
  };
  addCommandSetting('notify', cfg.notify);
  if (isObject(cfg.otel)) addCommandSetting('otel.headers_helper', cfg.otel.headers_helper);
  if (isObject(cfg.model_providers)) {
    for (const [id, p] of Object.entries(cfg.model_providers)) {
      if (isObject(p) && isObject(p.auth) && typeof p.auth.command === 'string') addCommandSetting(`model_providers.${id}.auth.command`, [p.auth.command, ...(Array.isArray(p.auth.args) ? p.auth.args : [])]);
    }
  }
  return cfg;
}

/** Rule files decide which commands run without a prompt, and outside the sandbox. */
function addRules(inv, dir, base) {
  for (const e of listDir(dir, inv.issues)) {
    const p = path.join(dir, e.name);
    if (!e.name.endsWith('.rules') || !isFile(p)) continue;
    const text = readText(p, inv.issues) ?? '';
    const allows = (text.match(/decision\s*=\s*["']allow["']/g) ?? []).length;
    inv.add({ ...base, kind: 'settings-file', name: `rules/${e.name}`, path: p, sha256: sha256File(p) ?? undefined, flags: [...(base.flags ?? [])], details: { allowRules: allows } });
  }
}

/** Subagents are one TOML file each. */
function addAgents(inv, dir, base) {
  for (const e of listDir(dir, inv.issues)) {
    const p = path.join(dir, e.name);
    if (!e.name.endsWith('.toml') || !isFile(p)) continue;
    const cfg = readToml(inv, p) ?? {};
    inv.add({
      ...base,
      kind: 'subagent',
      name: typeof cfg.name === 'string' && cfg.name ? cfg.name : e.name.replace(/\.toml$/, ''),
      path: p,
      sha256: sha256File(p) ?? undefined,
      flags: [...(base.flags ?? [])],
      details: { description: typeof cfg.description === 'string' ? truncate(cfg.description, 160) : undefined, model: typeof cfg.model === 'string' ? cfg.model : undefined },
    });
    addCodexMcp(inv, cfg.mcp_servers, base, p, 'mcp_servers');
  }
}

/** plugins/cache/<marketplace>/<plugin>/<version>/ with plugin.json at its root, or in .codex-plugin/ for older ones. */
function addPlugins(inv, cache) {
  inv.look('Codex plugins', cache, isDir(cache));
  for (const market of listDir(cache, inv.issues)) {
    if (!market.isDirectory()) continue;
    for (const plugin of listDir(path.join(cache, market.name), inv.issues)) {
      if (!plugin.isDirectory()) continue;
      for (const version of listDir(path.join(cache, market.name, plugin.name), inv.issues)) {
        const dir = path.join(cache, market.name, plugin.name, version.name);
        const manifestFile = [path.join(dir, 'plugin.json'), path.join(dir, '.codex-plugin', 'plugin.json')].find((f) => isFile(f));
        if (!version.isDirectory() || !manifestFile) continue;
        const man = readJson(manifestFile, inv.issues);
        const m = isObject(man) ? man : {};
        const key = `${typeof m.name === 'string' && m.name ? m.name : plugin.name}@${market.name}`;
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
          source: { type: 'marketplace', version: typeof m.version === 'string' ? m.version : version.name },
          flags: tree.flags,
          details: { description: typeof m.description === 'string' ? truncate(m.description, 160) : undefined },
          _entries: tree.entries,
        });
        const base = { agent: AGENT, scope: 'plugin', via: key };
        addSkillsUnder(inv, path.join(dir, 'skills'), base);
        addMarkdownItems(inv, path.join(dir, 'commands'), 'command', base);
        if (isFile(path.join(dir, 'hooks', 'hooks.json'))) addHooksFile(inv, path.join(dir, 'hooks', 'hooks.json'), base, 'Codex plugin hooks');
        for (const f of ['mcp.json', '.mcp.json']) {
          const json = readJson(path.join(dir, f), inv.issues);
          if (isObject(json)) addMcpServers(inv, { ...base, file: path.join(dir, f), pointer: 'mcpServers', servers: isObject(json.mcpServers) ? json.mcpServers : json });
        }
      }
    }
  }
}

export function collectCodexUser(inv, env) {
  const dir = env.codexHome;
  inv.codexFound = inv.look('Codex folder', dir, isDir(dir));
  inv.codexTrusted = [];

  if (env.managedCodexDir) {
    const managed = { agent: AGENT, scope: 'managed' };
    if (isFile(path.join(env.managedCodexDir, 'config.toml'))) addConfig(inv, path.join(env.managedCodexDir, 'config.toml'), managed, 'Codex machine-wide settings');
    if (isFile(path.join(env.managedCodexDir, 'hooks.json'))) addHooksFile(inv, path.join(env.managedCodexDir, 'hooks.json'), managed, 'Codex machine-wide hooks');
  }
  if (!inv.codexFound) return;

  const base = { agent: AGENT, scope: 'user' };
  const cfg = addConfig(inv, path.join(dir, 'config.toml'), base, 'Codex user settings');
  if (cfg && isObject(cfg.projects)) {
    for (const [p, v] of Object.entries(cfg.projects)) if (isObject(v) && v.trust_level === 'trusted') inv.codexTrusted.push(p);
  }
  addHooksFile(inv, path.join(dir, 'hooks.json'), base, 'Codex user hooks');
  addRules(inv, path.join(dir, 'rules'), base);
  addAgents(inv, path.join(dir, 'agents'), base);
  addMarkdownItems(inv, path.join(dir, 'prompts'), 'command', base);
  // The override file replaces AGENTS.md when both exist; both are listed.
  addInstructionFile(inv, path.join(dir, 'AGENTS.override.md'), base);
  addInstructionFile(inv, path.join(dir, 'AGENTS.md'), base);
  addPlugins(inv, path.join(dir, 'plugins', 'cache'));
}

export function collectCodexProject(inv, env, root) {
  const dot = path.join(root, '.codex');
  const same = (a, b) => {
    const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
    return env.caseInsensitiveFs ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
  };
  const trusted = (inv.codexTrusted ?? []).some((p) => same(p, root));
  const base = { agent: AGENT, scope: 'project', project: root, flags: trusted ? ['from-repo'] : ['from-repo', 'untrusted-project'] };
  const before = inv.items.length;

  addInstructionFile(inv, path.join(root, 'AGENTS.override.md'), { agent: AGENT, scope: 'project', project: root, flags: ['from-repo'] });
  if (!isDir(dot)) return;
  if (isFile(path.join(dot, 'config.toml'))) addConfig(inv, path.join(dot, 'config.toml'), base, 'Codex project settings');
  if (isFile(path.join(dot, 'hooks.json'))) addHooksFile(inv, path.join(dot, 'hooks.json'), base, 'Codex project hooks');
  addRules(inv, path.join(dot, 'rules'), base);
  addAgents(inv, path.join(dot, 'agents'), base);

  // Codex skips all of this for a project it has not been told to trust.
  if (!trusted) for (const item of inv.items.slice(before)) if (item.flags.includes('untrusted-project')) item.enabled = false;
}
