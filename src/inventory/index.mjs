// Builds the inventory: reads every location where a coding agent keeps something it
// loads, on this machine and in the chosen project folders.

import path from 'node:path';
import { isDir } from '../util/fs.mjs';
import { Inventory } from './model.mjs';
import { collectClaudeProject, collectClaudeUser, readClaudeState } from './claude-code.mjs';
import { collectCursorMcpRecords, collectCursorProject, collectCursorUser } from './cursor.mjs';
import { collectEditorExtensions } from './editors.mjs';
import { collectCodexProject, collectCodexUser } from './codex.mjs';
import { collectGeminiProject, collectGeminiUser } from './gemini.mjs';
import { collectClaudeDesktop } from './claude-desktop.mjs';
import { collectOpenclawUser } from './openclaw.mjs';
import { attachSkillSources, collectSharedProject, collectSharedUser, collectTempSkills } from './skills-cli.mjs';

/**
 * @param {object} env  from createEnv()
 * @param {object} [opts]
 * @param {string|false} [opts.project]   Project folder to include; false for none. Default: the current folder.
 * @param {boolean} [opts.allProjects]    Also include every folder Claude Code has been used in.
 */
export function buildInventory(env, opts = {}) {
  const inv = new Inventory();
  const state = readClaudeState(inv, env);
  const idOf = (p) => (env.caseInsensitiveFs ? path.resolve(p).toLowerCase() : path.resolve(p));
  const homeId = idOf(env.home);

  // Which project folders to look at.
  const wanted = new Map();
  const want = (root, from) => {
    const id = idOf(root);
    if (!wanted.has(id)) wanted.set(id, { root: path.resolve(root), from });
  };
  if (opts.project !== false) want(opts.project ?? env.cwd, 'current folder');
  if (opts.allProjects) for (const p of state.projects.values()) want(p.root, 'Claude Code history');

  collectClaudeUser(inv, env, state);
  collectCursorUser(inv, env);
  // Before the shared folders, so that skills in ~/.openclaw/skills are listed under OpenClaw.
  collectOpenclawUser(inv, env);
  collectSharedUser(inv, env);
  collectCodexUser(inv, env);
  collectGeminiUser(inv, env);
  collectClaudeDesktop(inv, env);
  collectTempSkills(inv, env);
  collectEditorExtensions(inv, env);

  for (const [id, p] of wanted) {
    const exists = isDir(p.root);
    inv.projects.push({ root: p.root, exists, from: p.from });
    if (!exists) continue;
    // The home folder is not a project: its .claude and .cursor folders are the user-level
    // configuration, already collected above. Only files that sit directly in it are new.
    collectClaudeProject(inv, env, p.root, state.projects.get(id), { rootFilesOnly: id === homeId });
    if (id !== homeId) collectCursorProject(inv, env, p.root);
    if (id !== homeId) collectCodexProject(inv, env, p.root);
    if (id !== homeId) collectGeminiProject(inv, env, p.root);
    collectSharedProject(inv, env, p.root, { rootFilesOnly: id === homeId });
  }

  attachSkillSources(inv, env);
  if (inv.cursorFound) collectCursorMcpRecords(inv, env);

  inv.agents = [
    { id: 'claude-code', name: 'Claude Code', found: isDir(env.claudeDir) },
    // Renamed "Grok Build" on 30 November 2026; its folders on disk are still called Cursor.
    { id: 'cursor', name: 'Cursor/Grok Build', found: Boolean(inv.cursorFound) || (inv.editors ?? []).some((e) => e.id === 'cursor' && e.found) },
    { id: 'codex', name: 'Codex', found: Boolean(inv.codexFound) },
    { id: 'gemini-cli', name: 'Gemini CLI', found: Boolean(inv.geminiFound) },
    { id: 'claude-desktop', name: 'Claude Desktop', found: Boolean(inv.claudeDesktopFound) },
    { id: 'openclaw', name: 'OpenClaw', found: Boolean(inv.openclawFound) },
  ];
  return { inventory: inv, state };
}

/** A copy of an item that is safe to print: internal working fields removed. */
export function publicItem(item) {
  const out = {};
  for (const [k, v] of Object.entries(item)) {
    if (k.startsWith('_') || v === undefined) continue;
    out[k] = v;
  }
  if (out.details) {
    out.details = Object.fromEntries(Object.entries(out.details).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0)));
    if (Object.keys(out.details).length === 0) delete out.details;
  }
  return out;
}
