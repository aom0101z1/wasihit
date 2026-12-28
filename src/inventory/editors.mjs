// Extensions installed in editors of the VS Code family. An extension runs with the
// user's full permissions as soon as the editor loads it, and several coding agents
// (Claude Code among them) ship as extensions, so they belong in the inventory.
//
// All these editors share one on-disk format: a folder per extension named
// `publisher.name-version[-platform]`, an `extensions.json` list kept by the editor,
// and an `.obsolete` file naming folders that are waiting to be deleted.

import path from 'node:path';
import { isDir, isFile, listDir } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { sha256File } from '../util/hash.mjs';

/** Home-relative extension folders. A wrong guess costs nothing: a missing folder is skipped. */
export const EDITORS = [
  { id: 'cursor', name: 'Cursor', dirs: ['.cursor/extensions', '.cursor-server/extensions'] },
  { id: 'vscode', name: 'VS Code', dirs: ['.vscode/extensions', '.vscode-server/extensions'] },
  { id: 'vscode-insiders', name: 'VS Code Insiders', dirs: ['.vscode-insiders/extensions', '.vscode-server-insiders/extensions'] },
  { id: 'windsurf', name: 'Windsurf', dirs: ['.windsurf/extensions', '.windsurf-server/extensions'] },
  { id: 'vscodium', name: 'VSCodium', dirs: ['.vscode-oss/extensions'] },
  { id: 'antigravity', name: 'Antigravity', dirs: ['.antigravity/extensions'] },
  { id: 'kiro', name: 'Kiro', dirs: ['.kiro/extensions'] },
  { id: 'trae', name: 'Trae', dirs: ['.trae/extensions'] },
];

/** Split `publisher.name-1.2.3-win32-x64` into its id and version. */
export function parseExtensionFolder(folder) {
  const m = /^(.+?)-(\d+\.\d+\.\d+(?:[-+.][0-9A-Za-z.]+?)?)(?:-(win32|darwin|linux|alpine|web)-[a-z0-9]+)?$/.exec(folder);
  return m ? { id: m[1].toLowerCase(), version: m[2] } : null;
}

/**
 * @param {import('./model.mjs').Inventory} inv
 * Adds one item per extension folder, and records every trace of an extension (folder,
 * list entry, pending-removal entry) in `inv.extensionTraces` so a check can tell that a
 * given build was installed even after its folder is gone.
 */
export function collectEditorExtensions(inv, env) {
  inv.extensionTraces ??= [];
  inv.editors ??= [];
  for (const editor of EDITORS) {
    let found = false;
    for (const rel of editor.dirs) {
      const dir = path.join(env.home, ...rel.split('/'));
      const present = isDir(dir);
      inv.look(`${editor.name} extensions`, dir, present);
      if (!present) continue;
      found = true;
      readExtensionDir(inv, editor, dir);
    }
    inv.editors.push({ id: editor.id, name: editor.name, found });
  }
}

function readExtensionDir(inv, editor, dir) {
  const listFile = path.join(dir, 'extensions.json');
  const list = readJson(listFile, inv.issues);
  const registered = new Map(); // folder name -> list entry
  if (Array.isArray(list)) {
    for (const e of list) {
      if (!isObject(e)) continue;
      const id = isObject(e.identifier) && typeof e.identifier.id === 'string' ? e.identifier.id.toLowerCase() : null;
      const version = typeof e.version === 'string' ? e.version : null;
      const folder = typeof e.relativeLocation === 'string' ? e.relativeLocation : null;
      if (folder) registered.set(folder.toLowerCase(), e);
      if (id && version) inv.extensionTraces.push({ editor: editor.id, id, version, where: 'installed list', path: listFile, installedAt: timestamp(e.metadata) });
    }
  }

  const obsoleteFile = path.join(dir, '.obsolete');
  const obsolete = readJson(obsoleteFile, null);
  const pendingRemoval = new Set();
  if (isObject(obsolete)) {
    for (const [folder, flag] of Object.entries(obsolete)) {
      if (!flag) continue;
      pendingRemoval.add(folder.toLowerCase());
      const parsed = parseExtensionFolder(folder);
      if (parsed) inv.extensionTraces.push({ editor: editor.id, ...parsed, where: 'removal list', path: obsoleteFile });
    }
  }

  for (const e of listDir(dir, inv.issues)) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue; // dot-folders are the editor's staging area
    const folder = path.join(dir, e.name);
    const pkgFile = path.join(folder, 'package.json');
    const pkg = readJson(pkgFile, inv.issues);
    const parsed = parseExtensionFolder(e.name);
    const id = isObject(pkg) && typeof pkg.publisher === 'string' && typeof pkg.name === 'string' ? `${pkg.publisher}.${pkg.name}`.toLowerCase() : parsed?.id;
    const version = isObject(pkg) && typeof pkg.version === 'string' ? pkg.version : parsed?.version;
    if (!id) continue;

    const entry = registered.get(e.name.toLowerCase());
    const meta = entry && isObject(entry.metadata) ? entry.metadata : {};
    const flags = [];
    if (!entry) flags.push('not-registered');
    if (pendingRemoval.has(e.name.toLowerCase())) flags.push('pending-removal');

    const main = isObject(pkg) && typeof pkg.main === 'string' ? resolveMain(folder, pkg.main) : null;
    // A folder is known by what its package.json calls it, by its own name and by the entry
    // of the installed list that points at it. They agree in an honest install. Where they
    // do not, the folder counts under each name, so that a check which finds one of them
    // says "the folder is here" and never "the folder is gone".
    const names = new Map([[`${id}|${version ?? ''}`, { id, version: version ?? '' }]]);
    if (parsed) names.set(`${parsed.id}|${parsed.version}`, parsed);
    const listedId = entry && isObject(entry.identifier) && typeof entry.identifier.id === 'string' ? entry.identifier.id.toLowerCase() : null;
    if (listedId && typeof entry.version === 'string') names.set(`${listedId}|${entry.version}`, { id: listedId, version: entry.version });
    for (const n of names.values()) inv.extensionTraces.push({ editor: editor.id, id: n.id, version: n.version, where: 'folder', path: folder, installedAt: timestamp(meta) });
    inv.add({
      agent: editor.id,
      kind: 'extension',
      scope: 'user',
      name: id,
      path: folder,
      sha256: isFile(pkgFile) ? (sha256File(pkgFile) ?? undefined) : undefined,
      source: {
        type: typeof meta.source === 'string' ? meta.source : 'unknown',
        version,
        publisher: typeof meta.publisherDisplayName === 'string' ? meta.publisherDisplayName : undefined,
        installedAt: timestamp(meta),
        preRelease: meta.isPreReleaseVersion === true || undefined,
      },
      // An editor keeps extensions up to date by itself unless the user pinned the version.
      pin: meta.pinned === true ? 'version' : 'none',
      flags,
      details: {
        folder: e.name,
        displayName: isObject(pkg) && typeof pkg.displayName === 'string' ? pkg.displayName : undefined,
        main: main ? path.relative(folder, main).split(path.sep).join('/') : undefined,
        mainSha256: main ? (sha256File(main) ?? undefined) : undefined,
        platform: typeof meta.targetPlatform === 'string' && meta.targetPlatform !== 'undefined' ? meta.targetPlatform : undefined,
      },
    });
  }
}

function resolveMain(folder, main) {
  const base = path.resolve(folder, main);
  const back = path.relative(folder, base);
  if (back.startsWith('..') || path.isAbsolute(back)) return null;
  for (const p of [base, `${base}.js`, `${base}.cjs`, path.join(base, 'index.js')]) if (isFile(p)) return p;
  return null;
}

function timestamp(meta) {
  if (!isObject(meta) || typeof meta.installedTimestamp !== 'number') return undefined;
  const d = new Date(meta.installedTimestamp);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
