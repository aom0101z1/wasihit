// What the Claude desktop app loads: the MCP servers in its configuration file and its
// installed extensions (.mcpb bundles, earlier called .dxt).
//
//   Windows   %APPDATA%\Claude                         (and, for the Store package, the
//             same folder under %LOCALAPPDATA%\Packages\Claude_…\LocalCache\Roaming)
//   macOS     ~/Library/Application Support/Claude
//   Linux     ~/.config/Claude
//
//   claude_desktop_config.json     { "mcpServers": { name: { command, args, env } } }
//   Claude Extensions/<id>/        manifest.json with server.mcp_config { command, args, env }
//
// The configuration file's place and shape are documented. The extensions folder is not:
// its name comes from the app's own "open extensions folder" button, and it has not been
// seen with an extension in it by this tool's authors. Not read: connectors added from
// the app's settings screen (they live in the account, not on disk), settings an
// administrator sets through the registry or device management, and the values a user
// typed into an extension's settings.

import path from 'node:path';
import { isDir, isFile, listDir } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { truncate } from '../util/format.mjs';
import { addMcpServers } from './mcp.mjs';
import { describeTree } from './components.mjs';

const AGENT = 'claude-desktop';

function dataDirs(env) {
  const dirs = [path.join(env.appData, 'Claude')];
  if (env.platform === 'win32') {
    const packages = path.join(env.localAppData, 'Packages');
    for (const e of listDir(packages)) {
      if (e.isDirectory() && /^Claude_/i.test(e.name)) dirs.push(path.join(packages, e.name, 'LocalCache', 'Roaming', 'Claude'));
    }
  }
  return dirs;
}

function addExtensions(inv, root) {
  inv.look('Claude Desktop extensions', root, isDir(root));
  for (const e of listDir(root, inv.issues)) {
    const dir = path.join(root, e.name);
    const manifestFile = path.join(dir, 'manifest.json');
    if (!e.isDirectory() || !isFile(manifestFile)) continue;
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
      source: { type: 'extension', version: typeof m.version === 'string' ? m.version : undefined, publisher: isObject(m.author) && typeof m.author.name === 'string' ? m.author.name : undefined },
      flags: tree.flags,
      details: { description: typeof m.description === 'string' ? truncate(m.description, 160) : undefined, folder: e.name },
      _entries: tree.entries,
    });
    const server = isObject(m.server) && isObject(m.server.mcp_config) ? m.server.mcp_config : null;
    if (server) addMcpServers(inv, { agent: AGENT, scope: 'plugin', via: name, file: manifestFile, pointer: 'server.mcp_config', servers: { [name]: server } });
  }
}

export function collectClaudeDesktop(inv, env) {
  let found = false;
  for (const dir of dataDirs(env)) {
    const present = isDir(dir);
    inv.look('Claude Desktop folder', dir, present);
    if (!present) continue;
    found = true;
    const file = path.join(dir, 'claude_desktop_config.json');
    const json = readJson(file, inv.issues);
    inv.look('Claude Desktop configuration', file, json !== undefined);
    if (isObject(json)) addMcpServers(inv, { agent: AGENT, scope: 'user', file, pointer: 'mcpServers', servers: json.mcpServers });
    addExtensions(inv, path.join(dir, 'Claude Extensions'));
  }
  inv.claudeDesktopFound = found;
}
