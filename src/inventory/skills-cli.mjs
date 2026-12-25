// Skills installed with the `skills` command-line tool (the installer behind skills.sh)
// and other files shared between agents.
//
// The installer keeps a canonical copy of each skill under `.agents/skills/` and links or
// copies it into each agent's own folder. It also writes lock files that record where each
// skill came from. Those records are the only place the origin of an installed skill is
// written down, so they are read here and attached to the matching skills in the inventory.

import path from 'node:path';
import { isDir, listDir, realpath } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { addInstructionFile, addSkillsUnder } from './components.mjs';

// From the skills installer's own table of agents (version 1.12.2) and the folders named in the LeaderboardCoup advisories.
const OTHER_USER_SKILL_DIRS = ['.config/agents/skills', '.codex/skills', '.windsurf/skills', '.cline/skills', '.opencode/skills', '.gemini/config/skills', '.openclaw/skills', '.continue/skills', '.trae/skills', '.kiro/skills'];
const OTHER_PROJECT_DOT_DIRS = ['.codex', '.windsurf', '.cline', '.opencode', '.continue', '.trae', '.kiro'];

/** Normalise one lock entry, whatever version of the lock file wrote it. */
function sourceFromLock(entry, lockFile) {
  if (!isObject(entry)) return null;
  const raw = typeof entry.source === 'string' ? entry.source : '';
  const url = typeof entry.sourceUrl === 'string' ? entry.sourceUrl : /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : undefined;
  let repo;
  const gh = /github\.com[/:]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(url ?? raw);
  if (gh) repo = `${gh[1]}/${gh[2]}`;
  else if (/^[\w.-]+\/[\w.-]+$/.test(raw)) repo = raw; // "owner/repo" shorthand
  // For a skill installed from a website the installer records the bare host name as the source.
  let host = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?([^/:?#]+)/i.exec(url ?? '')?.[1];
  if (!repo && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(raw)) host = raw;
  return {
    type: 'skills-cli',
    how: typeof entry.sourceType === 'string' ? entry.sourceType : undefined,
    repo,
    host: host ? host.toLowerCase().replace(/^www\./, '') : undefined,
    originalName: typeof entry.skillName === 'string' ? entry.skillName : undefined,
    url: url ? url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1') : undefined,
    ref: typeof entry.ref === 'string' ? entry.ref : undefined,
    path: typeof entry.skillPath === 'string' ? entry.skillPath : undefined,
    recordedHash: typeof entry.skillFolderHash === 'string' ? entry.skillFolderHash : typeof entry.computedHash === 'string' ? entry.computedHash : undefined,
    installedAt: entry.installedAt,
    updatedAt: entry.updatedAt,
    lockFile,
  };
}

function readLock(inv, file, label) {
  const json = readJson(file, inv.issues);
  inv.look(label, file, json !== undefined);
  const out = new Map();
  if (isObject(json) && isObject(json.skills)) {
    for (const [name, entry] of Object.entries(json.skills)) {
      const src = sourceFromLock(entry, file);
      if (!src) continue;
      out.set(name.toLowerCase(), src);
      inv.skillRecords.push({ name, source: src });
    }
  }
  return out;
}

/** Skills in the shared ~/.agents/skills folder. */
export function collectSharedUser(inv, env) {
  const dir = path.join(env.home, '.agents', 'skills');
  inv.look('Shared skills folder', dir, isDir(dir));
  addSkillsUnder(inv, dir, { agent: 'shared', scope: 'user' });
  // Folders other agents read skills from. Listed so that a counterfeit skill is found wherever it was installed.
  for (const rel of OTHER_USER_SKILL_DIRS) {
    const d = path.join(env.home, ...rel.split('/'));
    if (isDir(d)) {
      inv.look('Skills folder of another agent', d, true);
      addSkillsUnder(inv, d, { agent: 'shared', scope: 'user' });
    }
  }
}

/**
 * Skills fetched with "skills use" are unpacked into a temporary folder that the installer
 * leaves behind, with no other record. They are listed so the checks can compare them.
 */
export function collectTempSkills(inv, env) {
  const temp = env.expand('%TEMP%');
  if (!temp) return;
  for (const e of listDir(temp, null)) {
    if (e.isDirectory() && e.name.startsWith('skills-use-')) addSkillsUnder(inv, path.join(temp, e.name), { agent: 'shared', scope: 'user', flags: ['temporary-copy'] });
  }
}

/**
 * Shared files in a project: .agents/skills and AGENTS.md. With `rootFilesOnly` (the home
 * folder) only AGENTS.md is read, because ~/.agents is the user-level folder read above.
 */
export function collectSharedProject(inv, env, root, opts = {}) {
  const base = { agent: 'shared', scope: 'project', project: root, flags: ['from-repo'] };
  addInstructionFile(inv, path.join(root, 'AGENTS.md'), base);
  if (opts.rootFilesOnly) return;
  addSkillsUnder(inv, path.join(root, '.agents', 'skills'), base);
  for (const dot of OTHER_PROJECT_DOT_DIRS) addSkillsUnder(inv, path.join(root, dot, 'skills'), base);
  addInstructionFile(inv, path.join(root, '.claude', 'AGENTS.md'), base, '.claude/AGENTS.md');
}

/**
 * Attach the recorded origin to each skill, matching by the folder the skill really lives
 * in (after following links) and its folder name.
 */
export function attachSkillSources(inv, env) {
  const globalLock = readLock(inv, path.join(env.home, '.agents', '.skill-lock.json'), 'Skill installer record (all projects)');
  if (env.xdgStateHome) {
    for (const [k, v] of readLock(inv, path.join(env.xdgStateHome, 'skills', '.skill-lock.json'), 'Skill installer record (all projects)')) if (!globalLock.has(k)) globalLock.set(k, v);
  }
  const projectLocks = new Map();
  for (const p of inv.projects) {
    if (!p.exists) continue;
    const lock = readLock(inv, path.join(p.root, 'skills-lock.json'), 'Skill installer record (project)');
    if (lock.size) projectLocks.set(p.root, lock);
  }
  if (globalLock.size === 0 && projectLocks.size === 0) return;

  const sharedGlobal = realpath(path.join(env.home, '.agents', 'skills'));
  for (const item of inv.ofKind('skill')) {
    if (item.source || item.scope === 'plugin' || item.scope === 'managed') continue;
    const folder = (item.details?.folder ?? path.basename(item.path)).toLowerCase();
    const candidates = [folder, String(item.name).toLowerCase()];
    let src = null;
    if (item.project && projectLocks.has(item.project)) {
      const lock = projectLocks.get(item.project);
      src = candidates.map((c) => lock.get(c)).find(Boolean) ?? null;
    }
    if (!src && globalLock.size) {
      // A global record applies to user-level skills, and to anything that is a link into the shared folder.
      const real = realpath(item.path);
      const inShared = Boolean(sharedGlobal && real && real.toLowerCase().startsWith(sharedGlobal.toLowerCase()));
      if (item.scope === 'user' || inShared) src = candidates.map((c) => globalLock.get(c)).find(Boolean) ?? null;
    }
    if (src) item.source = src;
  }
}
