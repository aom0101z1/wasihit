// MCP servers: the programs and remote services an agent can call as tools.
// The same `mcpServers` shape is used by Claude Code (.mcp.json, ~/.claude.json),
// Cursor (.cursor/mcp.json) and plugin bundles, so one reader serves all of them.

import path from 'node:path';
import { isObject } from '../util/jsonc.mjs';
import { findSecrets, findSecretsInNamedValue, redact, redactUrl } from '../util/secrets.mjs';

/** Split a command line into words, honouring simple quoting. */
export function splitCommand(line) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (const m of String(line).matchAll(re)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function toolName(arg) {
  return path
    .basename(String(arg).replace(/\\/g, '/'))
    .replace(/\.(?:exe|cmd|bat|ps1|sh)$/i, '')
    .toLowerCase();
}

/** Peel off wrappers that only start another program: `cmd /c`, `sh -c`, `env X=1`, `wsl`. */
function unwrap(argv) {
  let a = argv.slice();
  for (let guard = 0; guard < 4 && a.length > 1; guard++) {
    const t = toolName(a[0]);
    if (t === 'cmd' && /^\/[ck]$/i.test(a[1] ?? '')) a = a.slice(2);
    else if (['sh', 'bash', 'zsh', 'dash'].includes(t) && /^-[a-z]*c$/.test(a[1] ?? '')) a = splitCommand(a.slice(2).join(' '));
    else if (['powershell', 'pwsh'].includes(t) && /^-(?:c|command)$/i.test(a[1] ?? '')) a = splitCommand(a.slice(2).join(' '));
    else if (t === 'env') {
      a = a.slice(1);
      while (a.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(a[0])) a = a.slice(1);
    } else if (t === 'wsl') a = a.slice(a[1] === '-e' || a[1] === '--exec' || a[1] === '--' ? 2 : 1);
    else break;
  }
  return a;
}

/** First argument that is not an option, skipping the values of options that take one. */
function firstPositional(args, optionsWithValue) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return args[i + 1] ?? null;
    if (a.startsWith('-')) {
      if (!a.includes('=') && optionsWithValue.has(a)) i += 1;
      continue;
    }
    return a;
  }
  return null;
}

function optionValue(args, names) {
  for (let i = 0; i < args.length; i++) {
    for (const n of names) {
      if (args[i] === n) return args[i + 1] ?? null;
      if (args[i].startsWith(`${n}=`)) return args[i].slice(n.length + 1);
    }
  }
  return null;
}

const LOCAL_PATH = /^(?:\.{0,2}[\\/]|~[\\/]|[A-Za-z]:[\\/]|file:)/;

export function parseNpmSpec(spec) {
  if (LOCAL_PATH.test(spec)) return { name: spec, version: null, pin: 'local' };
  if (/^(?:git\+|git:|github:|gitlab:|bitbucket:|https?:)/.test(spec) || /^[\w.-]+\/[\w.-]+(?:#.*)?$/.test(spec)) {
    const [name, ref] = spec.split('#');
    return { name, version: ref ?? null, pin: ref && /^[0-9a-f]{7,40}$/i.test(ref) ? 'commit' : 'none' };
  }
  const at = spec.lastIndexOf('@');
  const name = at > 0 ? spec.slice(0, at) : spec;
  const version = at > 0 ? spec.slice(at + 1) : null;
  return { name, version, pin: version && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version) ? 'version' : 'none' };
}

export function parsePythonSpec(spec) {
  if (LOCAL_PATH.test(spec)) return { name: spec, version: null, pin: 'local' };
  if (/^git\+/.test(spec)) {
    const m = /@([0-9a-f]{7,40})(?:#.*)?$/i.exec(spec);
    return { name: spec.replace(/@[0-9a-f]{7,40}(?:#.*)?$/i, ''), version: m ? m[1] : null, pin: m ? 'commit' : 'none' };
  }
  const m = /^([A-Za-z0-9._-]+(?:\[[^\]]*\])?)(?:==|@)([^\s,;]+)$/.exec(spec);
  if (m) return { name: m[1], version: m[2], pin: /^\d+(?:\.\d+)*(?:(?:a|b|rc)\d+)?(?:\.post\d+)?$/i.test(m[2]) ? 'version' : 'none' };
  return { name: spec.replace(/[<>=!~].*$/, ''), version: null, pin: 'none' };
}

export function parseImage(spec) {
  const digest = /@sha256:[0-9a-f]{64}$/i.test(spec);
  const bare = spec.replace(/@sha256:[0-9a-f]+$/i, '');
  const colon = bare.indexOf(':', bare.lastIndexOf('/') + 1);
  const tag = colon === -1 ? null : bare.slice(colon + 1);
  return {
    name: colon === -1 ? bare : bare.slice(0, colon),
    version: digest ? 'sha256 digest' : tag,
    pin: digest ? 'digest' : tag && tag !== 'latest' ? 'tag' : 'none',
  };
}

const NPX_VALUE_OPTS = new Set(['-p', '--package', '-c', '--call', '--registry', '--cache', '--userconfig', '-w', '--workspace', '--node-options', '--node-arg', '-n']);
const UV_VALUE_OPTS = new Set(['--from', '--with', '--with-editable', '--with-requirements', '-p', '--python', '-i', '--index', '--index-url', '--default-index', '--extra-index-url', '--directory', '--project', '--cache-dir', '-c', '--constraint', '--env-file', '--refresh-package', '-P', '--upgrade-package']);
const DOCKER_VALUE_OPTS = new Set([
  '-e', '--env', '--env-file', '-v', '--volume', '--mount', '-p', '--publish', '--name', '--network', '--net', '-w', '--workdir', '-u', '--user',
  '--entrypoint', '-l', '--label', '--add-host', '--platform', '--pull', '-m', '--memory', '--cpus', '--hostname', '-h', '--cap-add', '--cap-drop',
  '--security-opt', '--tmpfs', '--device', '--dns', '--runtime', '--restart', '--ulimit', '--shm-size', '--gpus', '--ipc', '--pid', '--log-driver', '--log-opt',
]);
const INTERPRETERS = new Set(['node', 'nodejs', 'deno', 'bun', 'python', 'python3', 'py', 'ruby', 'php', 'java', 'dotnet', 'tsx', 'ts-node']);

/**
 * What a stdio server's command line actually starts, and how firmly its content is fixed.
 * @returns {{tool:string, package:string|null, version:string|null, pin:string}}
 */
export function analyzeLauncher(argvIn) {
  const argv = unwrap(argvIn.filter((x) => typeof x === 'string' && x !== ''));
  if (argv.length === 0) return { tool: '', package: null, version: null, pin: 'local' };
  let tool = toolName(argv[0]);
  let rest = argv.slice(1);

  // Normalise the many spellings of "download and run a package".
  if ((tool === 'npm' && ['exec', 'x'].includes(rest[0])) || (['pnpm', 'yarn'].includes(tool) && rest[0] === 'dlx') || (tool === 'bun' && rest[0] === 'x')) {
    tool = 'npx';
    rest = rest.slice(1);
  } else if (['bunx', 'pnpx'].includes(tool)) tool = 'npx';
  else if (tool === 'uv' && rest[0] === 'tool' && rest[1] === 'run') {
    tool = 'uvx';
    rest = rest.slice(2);
  } else if (tool === 'pipx' && rest[0] === 'run') {
    tool = 'uvx';
    rest = rest.slice(1);
  } else if (tool === 'uv' && rest[0] === 'run') {
    const withPkg = optionValue(rest, ['--with']);
    if (withPkg) return { tool: 'uv run', ...renamed(parsePythonSpec(withPkg)) };
    return { tool: 'uv run', package: firstPositional(rest.slice(1), UV_VALUE_OPTS), version: null, pin: 'local' };
  }

  if (tool === 'npx') {
    const spec = optionValue(rest, ['-p', '--package']) ?? firstPositional(rest, NPX_VALUE_OPTS);
    return spec ? { tool: 'npx', ...renamed(parseNpmSpec(spec)) } : { tool: 'npx', package: null, version: null, pin: 'none' };
  }
  if (tool === 'uvx') {
    const spec = optionValue(rest, ['--from']) ?? firstPositional(rest, UV_VALUE_OPTS);
    return spec ? { tool: 'uvx', ...renamed(parsePythonSpec(spec)) } : { tool: 'uvx', package: null, version: null, pin: 'none' };
  }
  if (['docker', 'podman', 'nerdctl'].includes(tool) && rest[0] === 'run') {
    const image = firstPositional(rest.slice(1), DOCKER_VALUE_OPTS);
    return image ? { tool, ...renamed(parseImage(image)) } : { tool, package: null, version: null, pin: 'none' };
  }
  if (INTERPRETERS.has(tool)) {
    return { tool, package: firstPositional(rest, new Set(['-m', '-c', '-e', '--require', '-r', '--import', '--loader'])), version: null, pin: 'local' };
  }
  return { tool, package: null, version: null, pin: 'local' };
}

function renamed(spec) {
  return { package: spec.name, version: spec.version, pin: spec.pin };
}

/**
 * Add every server in an `mcpServers` map to the inventory.
 * @param {import('./model.mjs').Inventory} inv
 * @param {{agent:string, scope:string, file:string, pointer:string, servers:any, project?:string, via?:string, enabled?:boolean, flags?:string[]}} o
 */
export function addMcpServers(inv, o) {
  if (!isObject(o.servers)) return;
  for (const [name, def] of Object.entries(o.servers)) {
    if (!isObject(def)) continue;
    const flags = [...(o.flags ?? [])];
    const url = typeof def.url === 'string' ? def.url : typeof def.serverUrl === 'string' ? def.serverUrl : null;
    const hasCommand = typeof def.command === 'string' && def.command !== '';
    const transport = typeof def.type === 'string' ? def.type.toLowerCase() : hasCommand ? 'stdio' : url ? 'http' : 'unknown';
    const envNames = isObject(def.env) ? Object.keys(def.env) : [];
    const headerNames = isObject(def.headers) ? Object.keys(def.headers) : [];

    let runs = '';
    let pin = 'local';
    let launcher = null;
    let secret = false;

    if (hasCommand) {
      const args = Array.isArray(def.args) ? def.args.filter((a) => typeof a === 'string') : [];
      const argv = args.length === 0 && /\s/.test(def.command) ? splitCommand(def.command) : [def.command, ...args];
      const line = argv.join(' ');
      runs = redact(line);
      secret = findSecrets(line).length > 0;
      launcher = analyzeLauncher(argv);
      pin = launcher.pin;
      flags.push('runs-code');
    } else if (url) {
      runs = redactUrl(url);
      secret = findSecrets(url).length > 0;
      pin = 'remote';
    }
    if (isObject(def.env)) for (const [k, v] of Object.entries(def.env)) if (findSecretsInNamedValue(k, v).length) secret = true;
    if (isObject(def.headers)) for (const [k, v] of Object.entries(def.headers)) if (findSecretsInNamedValue(k, v).length) secret = true;
    if (typeof def.headersHelper === 'string' && def.headersHelper) flags.push('runs-code');
    if (secret) flags.push('inline-secret');
    if (o.enabled === false) flags.push('disabled');

    inv.add({
      agent: o.agent,
      kind: 'mcp-server',
      scope: o.scope,
      name,
      path: o.file,
      pointer: `${o.pointer}.${name}`,
      project: o.project,
      via: o.via,
      enabled: o.enabled,
      runs,
      pin,
      flags,
      details: {
        transport,
        launcher,
        envNames,
        headerNames,
        headersHelper: typeof def.headersHelper === 'string' ? redact(def.headersHelper) : undefined,
      },
    });
  }
}
