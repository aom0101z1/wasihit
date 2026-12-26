// What OpenClaw loads. Locations and key names are from its documentation
// (docs.openclaw.ai) and the clawhub installer's source, as of December 2026:
//
//   ~/.openclaw ($OPENCLAW_STATE_DIR; under $OPENCLAW_HOME if set)
//     openclaw.json ($OPENCLAW_CONFIG_PATH)   JSON5: mcp.servers, skills.load.extraDirs,
//                                             agents.defaults.workspace, agents.entries.*.workspace
//     skills/                                 skills shared by every agent
//     hooks/<name>/HOOK.md                    hooks
//     workspace/, workspace-<agent>/          skills/, .agents/skills/, hooks/, AGENTS.md, SOUL.md, …
//     agents/<agent>/agent/workshop-skills/   skills an agent wrote for itself
//
// The clawhub installer records where a skill came from in <skill>/.clawhub/origin.json
// (.clawdhub in older installs) and in <folder that holds skills/>/.clawhub/lock.json.
//
// Not read: plugins (the documentation does not say where they are installed), bundled
// skills, named profiles (~/.openclaw-<profile>), and files pulled in with $include.
// The folders the tool used under its earlier names (~/.clawdbot, ~/.moltbot) are not
// documented; their skills folders are looked at in case they are still there.
//
// Tested against sample files only: no OpenClaw install was available on the machine
// this was written on.

import path from 'node:path';
import { isDir, isFile, listDir } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { sha256File } from '../util/hash.mjs';
import { addMcpServers } from './mcp.mjs';
import { addInstructionFile, addSkillsUnder, describeTree, findSkillDirs } from './components.mjs';

const AGENT = 'openclaw';
const WORKSPACE_FILES = ['AGENTS.md', 'SOUL.md', 'USER.md', 'IDENTITY.md', 'BOOT.md', 'BOOTSTRAP.md'];
const LEGACY_DIRS = ['.clawdbot', '.moltbot'];

const isoTime = (n) => {
  if (typeof n !== 'number') return undefined;
  const d = new Date(n);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};
const text = (v) => (typeof v === 'string' && v !== '' ? v : undefined);

/** The origin the clawhub installer wrote down, from one record of either of its files. */
function originOf(rec, file, slug) {
  if (!isObject(rec)) return null;
  const repoText = text(rec.sourceRepository);
  const gh = repoText ? /(?:github\.com[/:])?([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i.exec(repoText) : null;
  return {
    type: 'clawhub',
    registry: text(rec.registry),
    slug: text(rec.slug) ?? slug,
    version: text(rec.installedVersion) ?? text(rec.version),
    owner: text(rec.ownerHandle)?.replace(/^@/, ''),
    how: text(rec.sourceKind),
    repo: gh ? `${gh[1]}/${gh[2]}` : undefined,
    url: text(rec.sourceUrl)?.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1'),
    scan: text(rec.clawhubScan),
    installedAt: isoTime(rec.installedAt),
    lockFile: file,
  };
}

/** Add the skills under one skills folder and attach what the installer recorded about each. */
function addSkills(inv, root, base) {
  if (!isDir(root)) return;
  addSkillsUnder(inv, root, base);
  const lock = new Map();
  for (const dot of ['.clawhub', '.clawdhub']) {
    const file = path.join(path.dirname(root), dot, 'lock.json');
    const json = readJson(file, inv.issues);
    if (!isObject(json) || !isObject(json.skills)) continue;
    for (const [slug, rec] of Object.entries(json.skills)) {
      const src = originOf(rec, file, slug);
      if (!src || lock.has(slug.toLowerCase())) continue;
      lock.set(slug.toLowerCase(), src);
      inv.skillRecords.push({ name: slug, source: src });
    }
  }
  const byPath = new Map(inv.ofKind('skill').map((s) => [s.path, s]));
  for (const dir of findSkillDirs(root, null)) {
    const item = byPath.get(dir);
    if (!item || item.source) continue;
    let src = null;
    for (const dot of ['.clawhub', '.clawdhub']) {
      const file = path.join(dir, dot, 'origin.json');
      src ??= originOf(readJson(file, inv.issues), file, path.basename(dir));
    }
    src ??= lock.get(path.basename(dir).toLowerCase()) ?? null;
    if (src) item.source = src;
  }
}

function addHooks(inv, dir, base) {
  for (const e of listDir(dir, null)) {
    const hookDir = path.join(dir, e.name);
    if (!isFile(path.join(hookDir, 'HOOK.md'))) continue;
    const tree = describeTree(hookDir, inv.issues);
    inv.add({ ...base, kind: 'hook', name: e.name, path: hookDir, sha256: tree.sha256, files: tree.files, bytes: tree.bytes, partial: tree.partial, flags: [...new Set([...(base.flags ?? []), ...tree.flags, 'runs-code'])], details: { type: 'openclaw-hook', scripts: tree.scripts }, _entries: tree.entries });
  }
}

function addWorkspace(inv, dir, label) {
  if (!inv.look(label, dir, isDir(dir))) return;
  const base = { agent: AGENT, scope: 'user' };
  addSkills(inv, path.join(dir, 'skills'), base);
  addSkills(inv, path.join(dir, '.agents', 'skills'), base);
  addHooks(inv, path.join(dir, 'hooks'), base);
  for (const f of WORKSPACE_FILES) addInstructionFile(inv, path.join(dir, f), base);
}

/** A folder named in the configuration: `~` is the home folder; a relative path is not followed. */
function configuredDir(env, value) {
  if (typeof value !== 'string' || value === '') return null;
  const p = value === '~' || /^~[\\/]/.test(value) ? path.join(env.home, value.slice(2)) : path.isAbsolute(value) ? path.resolve(value) : null;
  if (!p) return null;
  // When another home folder is being examined, a folder outside it belongs to the real machine.
  if (env.sandboxed && !p.toLowerCase().startsWith(env.home.toLowerCase() + path.sep)) return null;
  return p;
}

export function collectOpenclawUser(inv, env) {
  const dir = env.openclawDir;
  inv.openclawFound = inv.look('OpenClaw folder', dir, isDir(dir));

  // Skills left behind under the tool's earlier names. Listed even when OpenClaw itself is gone.
  for (const legacy of LEGACY_DIRS) {
    const d = path.join(env.home, legacy);
    if (isDir(d)) {
      inv.look('Folder of an earlier OpenClaw name', d, true);
      addSkills(inv, path.join(d, 'skills'), { agent: AGENT, scope: 'user' });
      addWorkspace(inv, path.join(d, 'workspace'), 'Workspace of an earlier OpenClaw name');
    }
  }
  if (!inv.openclawFound) return;

  const base = { agent: AGENT, scope: 'user' };
  const workspaces = new Map();
  const wantWorkspace = (p) => p && workspaces.set(env.caseInsensitiveFs ? p.toLowerCase() : p, p);

  const file = env.openclawConfig;
  const json = readJson(file, inv.issues);
  inv.look('OpenClaw configuration', file, json !== undefined);
  if (isObject(json)) {
    const skills = isObject(json.skills) ? json.skills : {};
    const extraDirs = isObject(skills.load) && Array.isArray(skills.load.extraDirs) ? skills.load.extraDirs : [];
    inv.add({ ...base, kind: 'settings-file', name: path.basename(file), path: file, sha256: sha256File(file) ?? undefined, details: { extraSkillFolders: extraDirs.length || undefined } });

    const servers = isObject(json.mcp) && isObject(json.mcp.servers) ? json.mcp.servers : {};
    for (const [name, def] of Object.entries(servers)) {
      if (!isObject(def)) continue;
      addMcpServers(inv, { ...base, file, pointer: 'mcp.servers', servers: { [name]: def }, ...(def.enabled === false ? { enabled: false } : {}) });
    }
    for (const d of extraDirs) {
      const p = configuredDir(env, d);
      if (p && inv.look('OpenClaw extra skills folder', p, isDir(p))) addSkills(inv, p, base);
    }
    const agents = isObject(json.agents) ? json.agents : {};
    if (isObject(agents.defaults)) wantWorkspace(configuredDir(env, agents.defaults.workspace));
    if (isObject(agents.entries)) for (const a of Object.values(agents.entries)) if (isObject(a)) wantWorkspace(configuredDir(env, a.workspace));
  }

  addSkills(inv, path.join(dir, 'skills'), base);
  addHooks(inv, path.join(dir, 'hooks'), base);

  wantWorkspace(path.join(dir, 'workspace'));
  for (const e of listDir(dir, null)) if (e.isDirectory() && e.name.startsWith('workspace-')) wantWorkspace(path.join(dir, e.name));
  for (const p of workspaces.values()) {
    addWorkspace(inv, p, 'OpenClaw workspace');
    // With several agents, each one without a workspace of its own uses a subfolder of the default one.
    for (const e of listDir(p, null)) if (e.isDirectory() && isDir(path.join(p, e.name, 'skills')) && !['skills', 'hooks', 'memory', 'node_modules'].includes(e.name) && !e.name.startsWith('.')) addWorkspace(inv, path.join(p, e.name), 'OpenClaw agent workspace');
  }
  for (const e of listDir(path.join(dir, 'agents'), null)) {
    if (e.isDirectory()) addSkills(inv, path.join(dir, 'agents', e.name, 'agent', 'workshop-skills'), base);
  }
}
