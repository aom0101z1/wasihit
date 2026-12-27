// What Google's Gemini CLI loads. Locations and key names are from its documentation and
// settings schema as of December 2026:
//
//   ~/.gemini (under $GEMINI_CLI_HOME if set)   settings.json, GEMINI.md, commands/**/*.toml,
//                                               agents/*.md, skills/, extensions/<name>/
//   <project>/.gemini                           settings.json, commands/, agents/, skills/
//   <project>/GEMINI.md
//   machine-wide                                /etc/gemini-cli, %ProgramData%\gemini-cli,
//                                               /Library/Application Support/GeminiCli
//
// Only the current, nested setting names are read (tools.discoveryCommand, not the flat
// names of early versions, which current builds ignore). Not read: whether each project
// folder is trusted (the documentation disagrees with itself on the default, so a
// project's items are listed without saying if they load), policy files, a context file
// renamed with context.fileName, and anything passed on the command line such as --yolo.
//
// Tested against sample files only: no Gemini CLI install was available on the machine
// this was written on.

import path from 'node:path';
import { isDir, isFile, listDir, readText } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { parseToml } from '../util/toml.mjs';
import { sha256File } from '../util/hash.mjs';
import { redact } from '../util/secrets.mjs';
import { truncate } from '../util/format.mjs';
import { hiddenCharacters } from '../util/text.mjs';
import { addMcpServers } from './mcp.mjs';
import { addClaudeHooks, addInstructionFile, addMarkdownItems, addSkillsUnder, describeTree } from './components.mjs';

const AGENT = 'gemini-cli';

function addGeminiMcp(inv, servers, base, file) {
  if (!isObject(servers)) return;
  for (const [name, def] of Object.entries(servers)) {
    if (!isObject(def)) continue;
    // httpUrl is the streamable-HTTP address, url the older SSE one.
    const server = { command: def.command, args: def.args, env: def.env, url: typeof def.httpUrl === 'string' ? def.httpUrl : def.url, headers: def.headers };
    const flags = [...(base.flags ?? [])];
    if (def.trust === true) flags.push('trusted-server');
    addMcpServers(inv, { ...base, flags, file, pointer: 'mcpServers', servers: { [name]: server } });
  }
}

function addSettings(inv, file, base, label) {
  const json = readJson(file, inv.issues);
  inv.look(label, file, json !== undefined);
  if (!isObject(json)) return;
  const tools = isObject(json.tools) ? json.tools : {};
  const security = isObject(json.security) ? json.security : {};

  const flags = [...(base.flags ?? [])];
  if (isObject(security.folderTrust) && security.folderTrust.enabled === false) flags.push('folder-trust-off');
  inv.add({
    ...base,
    kind: 'settings-file',
    name: path.basename(file),
    path: file,
    sha256: sha256File(file) ?? undefined,
    flags,
    details: {
      allowRules: Array.isArray(tools.allowed) ? tools.allowed.length : undefined,
      approvalMode: isObject(json.general) && typeof json.general.defaultApprovalMode === 'string' ? json.general.defaultApprovalMode : undefined,
    },
  });

  addGeminiMcp(inv, json.mcpServers, base, file);
  if (isObject(json.hooks)) {
    const off = isObject(json.hooksConfig) && json.hooksConfig.enabled === false;
    addClaudeHooks(inv, json.hooks, { ...base, path: file, ...(off ? { enabled: false } : {}) }, 'hooks');
  }
  const addCommandSetting = (name, value) => {
    if (typeof value === 'string' && value.trim()) inv.add({ ...base, kind: 'exec-setting', name, path: file, pointer: name, runs: truncate(redact(value), 300), flags: [...(base.flags ?? []), 'runs-code'] });
  };
  addCommandSetting('tools.discoveryCommand', tools.discoveryCommand);
  addCommandSetting('tools.callCommand', tools.callCommand);
  if (isObject(json.mcp)) addCommandSetting('mcp.serverCommand', json.mcp.serverCommand);
}

/** Custom commands are TOML files; a `!{…}` block in the prompt runs a shell command when the command is used. */
function addCommands(inv, dir, base) {
  const visit = (d, rel, depth) => {
    for (const e of listDir(d, inv.issues)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 5) visit(p, rel ? `${rel}:${e.name}` : e.name, depth + 1);
      } else if (e.name.endsWith('.toml') && isFile(p)) {
        const text = readText(p, inv.issues) ?? '';
        const { data } = parseToml(text);
        const prompt = typeof data.prompt === 'string' ? data.prompt : '';
        const flags = [...(base.flags ?? [])];
        if (prompt.includes('!{')) flags.push('runs-code');
        const hidden = hiddenCharacters(text);
        if (hidden) flags.push('hidden-characters');
        const stem = e.name.replace(/\.toml$/, '');
        inv.add({ ...base, kind: 'command', name: rel ? `${rel}:${stem}` : stem, path: p, sha256: sha256File(p) ?? undefined, bytes: text.length, flags, details: { description: typeof data.description === 'string' ? truncate(data.description, 160) : undefined, hidden: hidden ?? undefined } });
      }
    }
  };
  if (isDir(dir)) visit(dir, '', 0);
}

function addExtensions(inv, root) {
  inv.look('Gemini CLI extensions', root, isDir(root));
  for (const e of listDir(root, inv.issues)) {
    const dir = path.join(root, e.name);
    const manifestFile = path.join(dir, 'gemini-extension.json');
    if (!isFile(manifestFile)) continue;
    const man = readJson(manifestFile, inv.issues);
    const m = isObject(man) ? man : {};
    const name = typeof m.name === 'string' && m.name ? m.name : e.name;
    const tree = describeTree(dir, inv.issues);
    inv.add({
      agent: AGENT,
      kind: 'plugin',
      scope: 'user',
      name,
      path: dir,
      sha256: tree.sha256,
      files: tree.files,
      bytes: tree.bytes,
      partial: tree.partial,
      source: { type: 'extension', version: typeof m.version === 'string' ? m.version : undefined },
      flags: tree.flags,
      details: { description: typeof m.description === 'string' ? truncate(m.description, 160) : undefined },
      _entries: tree.entries,
    });
    const base = { agent: AGENT, scope: 'plugin', via: name };
    addGeminiMcp(inv, m.mcpServers, base, manifestFile);
    const hooksFile = path.join(dir, 'hooks', 'hooks.json');
    const hooks = readJson(hooksFile, inv.issues);
    if (isObject(hooks)) addClaudeHooks(inv, isObject(hooks.hooks) ? hooks.hooks : hooks, { ...base, path: hooksFile }, 'hooks');
    addCommands(inv, path.join(dir, 'commands'), base);
    addSkillsUnder(inv, path.join(dir, 'skills'), base);
    addMarkdownItems(inv, path.join(dir, 'agents'), 'subagent', base);
    const context = Array.isArray(m.contextFileName) ? m.contextFileName : [typeof m.contextFileName === 'string' ? m.contextFileName : 'GEMINI.md'];
    for (const c of context) if (typeof c === 'string' && !/[\\/]|\.\./.test(c)) addInstructionFile(inv, path.join(dir, c), base);
  }
}

export function collectGeminiUser(inv, env) {
  const dir = env.geminiHome;
  inv.geminiFound = inv.look('Gemini CLI folder', dir, isDir(dir));

  if (env.managedGeminiDir && isFile(path.join(env.managedGeminiDir, 'settings.json'))) {
    addSettings(inv, path.join(env.managedGeminiDir, 'settings.json'), { agent: AGENT, scope: 'managed' }, 'Gemini CLI machine-wide settings');
  }
  if (!inv.geminiFound) return;

  const base = { agent: AGENT, scope: 'user' };
  addSettings(inv, path.join(dir, 'settings.json'), base, 'Gemini CLI user settings');
  addInstructionFile(inv, path.join(dir, 'GEMINI.md'), base);
  addCommands(inv, path.join(dir, 'commands'), base);
  addMarkdownItems(inv, path.join(dir, 'agents'), 'subagent', base);
  addSkillsUnder(inv, path.join(dir, 'skills'), base);
  addExtensions(inv, path.join(dir, 'extensions'));
}

export function collectGeminiProject(inv, env, root) {
  const dot = path.join(root, '.gemini');
  const base = { agent: AGENT, scope: 'project', project: root, flags: ['from-repo'] };
  addInstructionFile(inv, path.join(root, 'GEMINI.md'), base);
  if (!isDir(dot)) return;
  if (isFile(path.join(dot, 'settings.json'))) addSettings(inv, path.join(dot, 'settings.json'), base, 'Gemini CLI project settings');
  addCommands(inv, path.join(dot, 'commands'), base);
  addMarkdownItems(inv, path.join(dot, 'agents'), 'subagent', base);
  addSkillsUnder(inv, path.join(dot, 'skills'), base);
}
