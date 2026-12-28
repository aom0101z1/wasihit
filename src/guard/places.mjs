// Guard, part 1: which places on this machine an agent's action may not touch.
//
// The list is the catalogue "reach" already reads (src/reach/stores.mjs), so there is one
// source of truth for where credentials are kept: reach says what is there, the guard
// says "not through an agent".
//
// Everything here works on text. A path is turned into a key (forward slashes, lower case
// where the file system ignores case) and keys are compared. Nothing is opened, so the
// same code gives the same answer on every platform, which is what lets the tests cover
// Windows paths on a Linux machine.

import { BROWSER_ROOTS, ENV_FILE, ENV_TEMPLATE, STORES, WALLET_PLACES } from '../reach/stores.mjs';

/**
 * Stores that are ordinary configuration which can also hold a login. For these the guard
 * asks the person; every other store in the catalogue is blocked outright.
 */
export const MIXED_STORES = new Set(['kubernetes', 'docker', 'npm', 'yarn', 'maven', 'gradle', 'nuget', 'mycnf']);

/**
 * Files inside a guarded folder that are not secret.
 * 'open': no objection. 'config': reading is fine, a change asks first.
 */
const INSIDE = {
  ssh: (rel) => (/\.pub$/.test(rel) || /^known_hosts(\.old)?$/.test(rel) ? 'open' : /^(config|authorized_keys2?)$/.test(rel) || rel.startsWith('config.d/') ? 'config' : null),
  aws: (rel) => (rel === 'config' ? 'config' : null),
};

/** A path as a key: forward slashes, no doubled or trailing slash, lower case when `ci`. */
export function pathKey(p, ci) {
  let k = String(p).replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (k.length > 1 && k.endsWith('/') && !/^[A-Za-z]:\/$/.test(k)) k = k.slice(0, -1);
  return ci ? k.toLowerCase() : k;
}

/**
 * The few facts about a machine the guard needs. Each folder is kept twice: as a key, to
 * compare with, and under `raw` as it is spelled on disk, to print.
 * @param {{platform:string, home:string, appData?:string|null, localAppData?:string|null, xdgConfig?:string|null,
 *          claudeDir?:string|null, codexHome?:string|null, geminiHome?:string|null}} folders
 */
export function makeGuardEnv(folders) {
  const ci = folders.platform === 'win32' || folders.platform === 'darwin';
  const win = folders.platform === 'win32';
  const raw = {};
  const g = { platform: folders.platform, ci, raw };
  for (const name of ['home', 'appData', 'localAppData', 'xdgConfig', 'claudeDir', 'codexHome', 'geminiHome']) {
    // %APPDATA% and %LOCALAPPDATA% mean something on Windows only.
    const value = (name === 'appData' || name === 'localAppData') && !win ? null : folders[name];
    raw[name] = value ? pathKey(value, false) : null;
    g[name] = value ? pathKey(value, ci) : null;
  }
  return g;
}

/** @param {ReturnType<import('../env.mjs').createEnv>} env */
export function guardEnv(env) {
  return makeGuardEnv(env);
}

/**
 * The same machine with every folder under its real name. A home folder can itself be
 * reached through a link (/home/alice -> /data/home/alice, /var -> /private/var on a Mac)
 * or be written in Windows' short form (C:\Users\RUNNER~1). A path that was followed to
 * where it really leads has to be compared with these names, not with the ones given.
 * @param {ReturnType<typeof makeGuardEnv>} g
 * @param {(p:string)=>string|null} real  where a path really leads, or null
 * @returns {ReturnType<typeof makeGuardEnv>}  `g` itself when nothing differs
 */
export function canonicalEnv(g, real) {
  const folders = { platform: g.platform };
  let differs = false;
  for (const name of ['home', 'appData', 'localAppData', 'xdgConfig', 'claudeDir', 'codexHome', 'geminiHome']) {
    const given = g.raw[name];
    const led = given ? real(given) : null;
    folders[name] = led ?? given;
    if (led && pathKey(led, g.ci) !== g[name]) differs = true;
  }
  return differs ? makeGuardEnv(folders) : g;
}

/**
 * A catalogue path (`~/.ssh`, `%APPDATA%/GitHub CLI/hosts.yml`) as it would be on this
 * machine, with the case the catalogue gives it. Empty when it does not apply here.
 */
export function expandPlace(p, g) {
  const out = [];
  const add = (x) => {
    if (x) out.push(pathKey(x, false));
  };
  const { raw } = g;
  if (p === '~' || p.startsWith('~/')) {
    if (raw.home) add(raw.home + p.slice(1));
    // Tools that follow the XDG convention move with XDG_CONFIG_HOME.
    if (p.startsWith('~/.config/') && g.xdgConfig && g.xdgConfig !== `${g.home}/.config`) add(`${raw.xdgConfig}/${p.slice('~/.config/'.length)}`);
  } else if (/^%APPDATA%\//i.test(p)) {
    if (raw.appData) add(raw.appData + p.slice('%APPDATA%'.length));
  } else if (/^%LOCALAPPDATA%\//i.test(p)) {
    if (raw.localAppData) add(raw.localAppData + p.slice('%LOCALAPPDATA%'.length));
  } else if (!p.includes('%')) add(p);
  return out;
}

/**
 * @typedef {{id:string, name:string, kind:'store'|'agent'|'wallet'|'browser', tier:'deny'|'ask', dir:boolean, key:string,
 *            path:string, shown:string, tail:string|null, inside?:(rel:string)=>('open'|'config'|null)}} Place
 *            `key` is for comparing, `path` is the location on disk, `shown` is how it is named to a person.
 */

/**
 * Every guarded place, as keys on this machine. A place is listed whether or not it exists
 * today: the guard has to hold for the tool that gets installed next month.
 * @returns {Place[]}
 */
export function guardedPlaces(g) {
  const places = [];
  const seen = new Set();
  const add = (id, name, kind, tier, dir, catalogued, inside) => {
    for (const p of catalogued) {
      for (const expanded of expandPlace(p, g)) {
        const key = pathKey(expanded, g.ci);
        if (seen.has(key)) continue;
        seen.add(key);
        // A place in a dot-folder of the home folder can be named by its tail alone
        // (`cd ~; cat .ssh/id_rsa`), so the tail is looked for in commands as well.
        const rel = g.home && key.startsWith(`${g.home}/`) ? key.slice(g.home.length + 1) : null;
        const inHome = rel !== null ? `~/${expanded.slice(g.home.length + 1)}` : expanded;
        places.push({ id, name, kind, tier, dir, key, path: expanded, shown: /^[~%]/.test(p) && !p.startsWith('~/.config/') ? p : inHome, tail: rel && rel.startsWith('.') ? rel : null, inside });
      }
    }
  };
  for (const s of STORES) add(s.id, s.name, 'store', MIXED_STORES.has(s.id) ? 'ask' : 'deny', Boolean(s.dir), s.paths, INSIDE[s.id]);
  // The agents' own sign-ins. Their folders are known to the environment, not to the catalogue.
  if (g.raw.claudeDir) add('claude-signin', 'Claude Code sign-in', 'agent', 'deny', false, [`${g.raw.claudeDir}/.credentials.json`]);
  if (g.raw.codexHome) add('codex-signin', 'Codex sign-in', 'agent', 'deny', false, [`${g.raw.codexHome}/auth.json`]);
  if (g.raw.geminiHome) add('gemini-signin', 'Gemini CLI sign-in', 'agent', 'deny', false, [`${g.raw.geminiHome}/oauth_creds.json`]);
  add('wallet', 'crypto wallet files', 'wallet', 'deny', true, WALLET_PLACES);
  // A browser profile holds saved passwords, session cookies and wallet extensions. Some
  // development work points a tool at a profile on purpose, so the person decides.
  add('browser', 'browser profiles', 'browser', 'ask', true, BROWSER_ROOTS);
  return places;
}

/** Is this file name a project's file of keys (.env, .env.local), and not a template? */
export function isEnvFile(name) {
  return ENV_FILE.test(name) && !ENV_TEMPLATE.test(name);
}

/**
 * The settings files that decide what an agent may do, the guard included.
 * Returns a short description, or null.
 */
export function agentSettingsFile(key, g) {
  if (/(^|\/)\.claude\/settings(\.local)?\.json$/.test(key)) return 'Claude Code settings';
  if (g.claudeDir && (key === `${g.claudeDir}/settings.json` || key === `${g.claudeDir}/settings.local.json`)) return 'Claude Code settings';
  if (/(^|\/)\.cursor\/hooks\.json$/.test(key)) return 'Cursor hooks';
  return null;
}

/**
 * A path from an agent's action as a key. Pure text: `~`, relative paths, `.` and `..`,
 * and on Windows the other ways the same file can be written (`/c/…`, `/mnt/c/…`,
 * `\\?\C:\…`, a trailing dot or space, an alternate data stream).
 * With `keepCase` the result keeps the letters as written, for showing to a person.
 * @returns {string|null} null when the path is empty or cannot be made absolute.
 */
export function actionPathKey(p, g, cwd, keepCase = false) {
  if (typeof p !== 'string') return null;
  let s = p.trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/');
  if (s === '') return null;
  const win = g.platform === 'win32';
  if (win) {
    s = s.replace(/^\/\/[?.]\/(?:UNC\/)?/i, (m) => (/unc/i.test(m) ? '//' : ''));
    s = s.replace(/^\/(?:mnt\/|cygdrive\/)?([A-Za-z])(?=\/|$)/, '$1:');
  }
  if (s === '~' || s.startsWith('~/')) {
    if (!g.home) return null;
    s = g.home + s.slice(1);
  }
  const absolute = win ? /^[A-Za-z]:\//.test(s) || s.startsWith('//') : s.startsWith('/');
  if (!absolute) {
    const base = cwd ? pathKey(cwd, false) : null;
    if (win && s.startsWith('/')) {
      // `\name` on Windows starts at the root of the drive the agent is working on.
      const drive = base ? /^[A-Za-z]:/.exec(base) : null;
      if (!drive) return null;
      s = drive[0] + s;
    } else {
      // `C:name` is relative to a folder nobody told the guard about.
      if (!base || (win && /^[A-Za-z]:/.test(s))) return null;
      s = `${base}/${s}`;
    }
  }
  const m = /^([A-Za-z]:|\/\/[^/]+\/[^/]+)?(\/.*)?$/.exec(s);
  const root = win && m && m[1] ? m[1] : '';
  const rest = root ? (m[2] ?? '/') : s;
  const parts = [];
  for (let seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
      continue;
    }
    if (win) {
      // Windows opens `id_rsa.`, `id_rsa ` and `id_rsa::$DATA` as `id_rsa`.
      seg = seg.replace(/:.*$/, '').replace(/[. ]+$/, '');
      if (seg === '') continue;
    }
    parts.push(seg);
  }
  const plain = pathKey(`${root}/${parts.join('/')}`, false);
  return keepCase ? plain : pathKey(plain, g.ci);
}

/**
 * What the guard thinks of one file, by its key.
 * @param {string} key
 * @param {Place[]} places
 * @param {object} g
 * @returns {{tier:'deny'|'ask', place?:Place, rule:'credential-place'|'env-file'|'agent-settings', what:string, key:string, writeOnly?:boolean}|null}
 */
export function judgePath(key, places, g) {
  let strong = null; // holds for reading and changing alike
  let soft = null; // holds for changing only
  for (const place of places) {
    let rel = null;
    if (key === place.key) rel = '';
    else if (place.dir && key.startsWith(`${place.key}/`)) rel = key.slice(place.key.length + 1);
    if (rel === null) continue;
    const inside = rel !== '' && place.inside ? place.inside(rel) : null;
    if (inside === 'open') continue;
    if (inside === 'config') soft ??= { tier: 'ask', place, rule: 'credential-place', what: place.name, key, writeOnly: true };
    else if (!strong || (strong.tier === 'ask' && place.tier === 'deny')) strong = { tier: place.tier, place, rule: 'credential-place', what: place.name, key };
  }
  if (strong) return strong;
  const name = key.slice(key.lastIndexOf('/') + 1);
  if (isEnvFile(name)) return { tier: 'ask', rule: 'env-file', what: "a project's file of keys", key };
  const settings = agentSettingsFile(key, g);
  if (settings) return { tier: 'ask', rule: 'agent-settings', what: settings, key, writeOnly: true };
  return soft;
}

/** How a path is shown to a person: the home folder as `~`, the rest as it was written. */
export function displayPath(p, g) {
  const key = pathKey(p, g.ci);
  if (g.home && (key === g.home || key.startsWith(`${g.home}/`))) return `~${pathKey(p, false).slice(g.home.length)}`;
  return pathKey(p, false);
}
