// Readers for the building blocks that several agents share: skill folders, markdown
// commands and subagents, instruction files, and Claude-style hook maps.

import path from 'node:path';
import { isDir, isFile, listDir, lstat, readText, realpath } from '../util/fs.mjs';
import { hashTree, sha256File } from '../util/hash.mjs';
import { parseFrontmatter } from '../util/frontmatter.mjs';
import { hiddenCharacters } from '../util/text.mjs';
import { isObject } from '../util/jsonc.mjs';
import { redact, redactUrl } from '../util/secrets.mjs';
import { truncate } from '../util/format.mjs';

const SCRIPT_EXT = new Set(['sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'py', 'pyw', 'js', 'mjs', 'cjs', 'ts', 'rb', 'pl', 'php', 'lua', 'vbs', 'wsf', 'hta', 'jse']);
const BINARY_EXT = new Set(['exe', 'dll', 'so', 'dylib', 'bin', 'msi', 'scr', 'com', 'jar', 'wasm', 'node', 'pkg', 'dmg', 'deb', 'rpm']);
const TEXT_EXT = new Set(['md', 'mdc', 'txt', 'json', 'yaml', 'yml', 'toml', ...SCRIPT_EXT]);
const SKIP_WHEN_SEARCHING = new Set(['node_modules', '.git', '.trash']);

function ext(name) {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

/**
 * Hash a directory and describe what is in it.
 * @returns {{sha256:string, files:number, bytes:number, partial:boolean, flags:string[], entries:object[]}}
 */
export function describeTree(dir, issues) {
  const tree = hashTree(dir, { maxFiles: 5000, issues });
  const flags = [];
  const root = realpath(dir) ?? dir;
  let scripts = 0;
  let binaries = 0;
  for (const e of tree.entries) {
    const x = ext(e.rel);
    if (SCRIPT_EXT.has(x)) scripts += 1;
    if (BINARY_EXT.has(x)) binaries += 1;
    if (e.link !== undefined) {
      const target = path.resolve(path.dirname(e.abs), e.link);
      const rel = path.relative(root, target);
      if (rel.startsWith('..') || path.isAbsolute(rel)) flags.push('links-outside');
    }
  }
  if (scripts > 0) flags.push('has-scripts');
  if (binaries > 0) flags.push('has-binaries');
  return { ...tree, flags, scripts, binaries };
}

/** Text files of a tree, largest first skipped: used for hidden-character and indicator searches. */
export function textFilesOf(entries, limit = 200) {
  return entries.filter((e) => e.link === undefined && e.size <= 1024 * 1024 && TEXT_EXT.has(ext(e.rel))).slice(0, limit);
}

/** Directories under `root` that contain a SKILL.md. A skill's own subfolders are not searched for more skills. */
export function findSkillDirs(root, issues, maxDepth = 6) {
  const out = [];
  const visit = (dir, depth) => {
    if (isFile(path.join(dir, 'SKILL.md'))) {
      out.push(dir);
      return;
    }
    if (depth >= maxDepth) return;
    for (const e of listDir(dir, issues)) {
      if (SKIP_WHEN_SEARCHING.has(e.name)) continue;
      if (!e.isDirectory() && !e.isSymbolicLink()) continue;
      const p = path.join(dir, e.name);
      if (isDir(p)) visit(p, depth + 1);
    }
  };
  if (isDir(root)) visit(root, 0);
  return out;
}

/**
 * @param {import('./model.mjs').Inventory} inv
 * @param {string} root  A skills directory (…/skills)
 * @param {object} base  Fields common to every item added: agent, scope, project, via, enabled, source
 */
export function addSkillsUnder(inv, root, base) {
  const dirs = findSkillDirs(root, inv.issues);
  for (const dir of dirs) addSkill(inv, dir, base);
  return dirs.length;
}

export function addSkill(inv, dir, base) {
  const skillFile = path.join(dir, 'SKILL.md');
  const text = readText(skillFile, inv.issues) ?? '';
  const fm = parseFrontmatter(text);
  const tree = describeTree(dir, inv.issues);
  const flags = [...tree.flags, ...(base.flags ?? [])];
  if (fm.nested.hooks !== undefined || fm.data.hooks !== undefined) flags.push('declares-hooks');

  // Invisible characters anywhere in the skill's text files. A file where they spell out
  // readable text is reported in preference to one where they do not.
  let hidden = hiddenCharacters(text);
  if (hidden) hidden.file = 'SKILL.md';
  if (!hidden || !hidden.message) {
    for (const e of textFilesOf(tree.entries, 60)) {
      if (e.rel === 'SKILL.md') continue;
      const t = readText(e.abs, null, 512 * 1024);
      const found = t ? hiddenCharacters(t) : null;
      if (!found || (hidden && !found.message)) continue;
      hidden = { ...found, file: e.rel };
      if (hidden.message) break;
    }
  }
  if (hidden) flags.push('hidden-characters');

  const st = lstat(dir);
  const linked = st && st.isSymbolicLink() ? realpath(dir) : null;
  const name = typeof fm.data.name === 'string' && fm.data.name ? fm.data.name : path.basename(dir);
  return inv.add({
    ...base,
    kind: 'skill',
    name,
    path: dir,
    sha256: tree.sha256,
    files: tree.files,
    bytes: tree.bytes,
    partial: tree.partial,
    flags,
    details: {
      folder: path.basename(dir),
      description: typeof fm.data.description === 'string' ? truncate(fm.data.description, 160) : undefined,
      allowedTools: fm.data['allowed-tools'],
      linkedTo: linked ?? undefined,
      scripts: tree.scripts,
      binaries: tree.binaries,
      hidden: hidden ?? undefined,
    },
    // Kept for indicator matching; removed before output.
    _entries: tree.entries,
  });
}

/** Markdown files that define slash commands or subagents: every *.md under `dir`. */
export function addMarkdownItems(inv, dir, kind, base) {
  if (!isDir(dir)) return 0;
  let n = 0;
  const visit = (d, rel, depth) => {
    for (const e of listDir(d, inv.issues)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 5 && !SKIP_WHEN_SEARCHING.has(e.name)) visit(p, rel ? `${rel}/${e.name}` : e.name, depth + 1);
      } else if (/\.mdc?$/i.test(e.name) && isFile(p)) {
        const text = readText(p, inv.issues) ?? '';
        const fm = parseFrontmatter(text);
        const flags = [...(base.flags ?? [])];
        if (fm.nested.hooks !== undefined || fm.data.hooks !== undefined) flags.push('declares-hooks');
        const hidden = hiddenCharacters(text);
        if (hidden) flags.push('hidden-characters');
        const stem = e.name.replace(/\.mdc?$/i, '');
        inv.add({
          ...base,
          kind,
          name: typeof fm.data.name === 'string' && fm.data.name ? fm.data.name : rel ? `${rel}/${stem}` : stem,
          path: p,
          sha256: sha256File(p) ?? undefined,
          bytes: text.length,
          flags,
          details: {
            description: typeof fm.data.description === 'string' ? truncate(fm.data.description, 160) : undefined,
            allowedTools: fm.data['allowed-tools'] ?? fm.data.tools,
            model: fm.data.model,
            permissionMode: fm.data.permissionMode,
            declaresMcpServers: fm.nested.mcpServers !== undefined || undefined,
            hidden: hidden ?? undefined,
          },
        });
        n += 1;
      }
    }
  };
  visit(dir, '', 0);
  return n;
}

/** A file an agent reads as standing instructions (CLAUDE.md, AGENTS.md, a rule file). */
export function addInstructionFile(inv, file, base, name) {
  if (!isFile(file)) return false;
  const text = readText(file, inv.issues) ?? '';
  const flags = [...(base.flags ?? [])];
  const hidden = hiddenCharacters(text);
  if (hidden) flags.push('hidden-characters');
  const fm = parseFrontmatter(text);
  inv.add({
    ...base,
    kind: 'instructions',
    name: name ?? path.basename(file),
    path: file,
    sha256: sha256File(file) ?? undefined,
    bytes: text.length,
    flags,
    details: {
      hidden: hidden ?? undefined,
      imports: (text.match(/(?:^|\s)@[~./\w][^\s`]*/g) ?? []).length || undefined,
      alwaysApply: fm.data.alwaysApply,
      globs: fm.data.globs ?? fm.data.paths,
    },
  });
  return true;
}

/** Every rule file under a rules directory. */
export function addRulesUnder(inv, dir, base) {
  if (!isDir(dir)) return 0;
  let n = 0;
  const visit = (d, rel, depth) => {
    for (const e of listDir(d, inv.issues)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 5) visit(p, rel ? `${rel}/${e.name}` : e.name, depth + 1);
      } else if (/\.(?:md|mdc)$/i.test(e.name)) {
        if (addInstructionFile(inv, p, base, rel ? `${rel}/${e.name}` : e.name)) n += 1;
      }
    }
  };
  visit(dir, '', 0);
  return n;
}

/**
 * Hooks in the shape Claude Code uses:
 *   { EventName: [ { matcher?, hooks: [ { type, command | url | prompt … } ] } ] }
 * @param {object} base  agent, scope, project, via, enabled, path (the declaring file)
 * @param {string} pointerBase  where the map sits inside that file
 */
export function addClaudeHooks(inv, hooks, base, pointerBase) {
  if (!isObject(hooks)) return 0;
  let n = 0;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    groups.forEach((group, gi) => {
      if (!isObject(group)) return;
      const list = Array.isArray(group.hooks) ? group.hooks : [];
      list.forEach((h, hi) => {
        if (!isObject(h)) return;
        const type = typeof h.type === 'string' ? h.type : 'command';
        const flags = [...(base.flags ?? [])];
        let runs = '';
        if (type === 'command') {
          const args = Array.isArray(h.args) ? h.args.filter((a) => typeof a === 'string') : [];
          runs = redact([h.command, ...args].filter((s) => typeof s === 'string').join(' '));
          flags.push('runs-code');
        } else if (type === 'http') {
          runs = redactUrl(String(h.url ?? ''));
          flags.push('sends-data');
        } else if (type === 'mcp_tool') {
          runs = `MCP tool ${h.server ?? '?'} / ${h.tool ?? '?'}`;
        } else {
          runs = `${type}: ${truncate(redact(String(h.prompt ?? '')), 100)}`;
        }
        const matcher = typeof group.matcher === 'string' && group.matcher !== '' ? group.matcher : null;
        inv.add({
          ...base,
          kind: 'hook',
          name: matcher ? `${event} [${matcher}]` : event,
          pointer: `${pointerBase}.${event}[${gi}].hooks[${hi}]`,
          runs,
          flags,
          details: { event, matcher, type, shell: h.shell, async: h.async, onFailure: h.onFailure },
        });
        n += 1;
      });
    });
  }
  return n;
}
