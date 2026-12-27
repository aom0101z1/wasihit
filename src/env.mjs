// Where the tool is running: platform, home directory and the per-platform locations
// of agent configuration. Collectors read these values and never touch process.env or
// os.* themselves, so a test (or `--home`, for a mounted disk image) can point the whole
// tool at a different directory tree.

import os from 'node:os';
import path from 'node:path';
import { findSecretsInNamedValue } from './util/secrets.mjs';

/**
 * @param {object} [o]
 * @param {string} [o.home]        Use this directory as the home directory. Process
 *                                 environment variables are then ignored, because they
 *                                 describe the real machine, not the tree being examined.
 * @param {string} [o.systemRoot]  Only with `home`: a directory that stands in for the
 *                                 system drive, so machine-wide config can be examined too.
 * @param {string} [o.platform]    'win32' | 'darwin' | 'linux'
 * @param {Record<string,string|undefined>} [o.env]
 * @param {string} [o.cwd]
 */
export function createEnv(o = {}) {
  const platform = o.platform ?? process.platform;
  const sandboxed = o.home !== undefined;
  const vars = sandboxed ? {} : (o.env ?? process.env);
  const home = path.resolve(o.home ?? os.homedir());
  const cwd = path.resolve(o.cwd ?? process.cwd());

  // Machine-wide directories. In a sandbox they exist only if a systemRoot was given.
  const sys = (realPath, ...sandboxSegments) => {
    if (!sandboxed) return realPath;
    return o.systemRoot ? path.join(path.resolve(o.systemRoot), ...sandboxSegments) : null;
  };

  let appData;
  let localAppData;
  let managedClaudeDir;
  let managedCursorDir;
  let managedCodexDir;
  let managedGeminiDir;
  if (platform === 'win32') {
    appData = vars.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    localAppData = vars.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    const programFiles = vars.ProgramFiles ?? 'C:\\Program Files';
    const programData = vars.ProgramData ?? 'C:\\ProgramData';
    managedClaudeDir = sys(path.join(programFiles, 'ClaudeCode'), 'Program Files', 'ClaudeCode');
    managedCursorDir = sys(path.join(programData, 'Cursor'), 'ProgramData', 'Cursor');
    managedCodexDir = sys(path.join(programData, 'OpenAI', 'Codex'), 'ProgramData', 'OpenAI', 'Codex');
    managedGeminiDir = sys(path.join(programData, 'gemini-cli'), 'ProgramData', 'gemini-cli');
  } else if (platform === 'darwin') {
    appData = path.join(home, 'Library', 'Application Support');
    localAppData = appData;
    managedClaudeDir = sys('/Library/Application Support/ClaudeCode', 'Library', 'Application Support', 'ClaudeCode');
    managedCursorDir = sys('/Library/Application Support/Cursor', 'Library', 'Application Support', 'Cursor');
    managedCodexDir = sys('/etc/codex', 'etc', 'codex');
    managedGeminiDir = sys('/Library/Application Support/GeminiCli', 'Library', 'Application Support', 'GeminiCli');
  } else {
    appData = vars.XDG_CONFIG_HOME ?? path.join(home, '.config');
    localAppData = appData;
    managedClaudeDir = sys('/etc/claude-code', 'etc', 'claude-code');
    managedCursorDir = sys('/etc/cursor', 'etc', 'cursor');
    managedCodexDir = sys('/etc/codex', 'etc', 'codex');
    managedGeminiDir = sys('/etc/gemini-cli', 'etc', 'gemini-cli');
  }

  const xdgConfig = vars.XDG_CONFIG_HOME ?? path.join(home, '.config');

  // Claude Code keeps personal config in ~/.claude unless CLAUDE_CONFIG_DIR moves it.
  const claudeDirMoved = Boolean(vars.CLAUDE_CONFIG_DIR);
  const claudeDir = claudeDirMoved ? path.resolve(vars.CLAUDE_CONFIG_DIR) : path.join(home, '.claude');
  // ~/.claude.json holds MCP servers and the list of projects. The docs disagree on whether
  // CLAUDE_CONFIG_DIR moves it, so both places are examined.
  const claudeJsonCandidates = claudeDirMoved
    ? [path.join(claudeDir, '.claude.json'), path.join(home, '.claude.json')]
    : [path.join(home, '.claude.json')];
  const claudePluginsDir = vars.CLAUDE_CODE_PLUGIN_CACHE_DIR
    ? path.resolve(vars.CLAUDE_CODE_PLUGIN_CACHE_DIR)
    : path.join(claudeDir, 'plugins');

  return {
    platform,
    sandboxed,
    home,
    cwd,
    appData,
    localAppData,
    xdgConfig,
    claudeDir,
    claudeJsonCandidates,
    claudePluginsDir,
    managedClaudeDir,
    managedCursorDir,
    managedCodexDir,
    managedGeminiDir,
    // Codex keeps its files in ~/.codex unless CODEX_HOME moves them.
    codexHome: vars.CODEX_HOME ? path.resolve(vars.CODEX_HOME) : path.join(home, '.codex'),
    // GEMINI_CLI_HOME names the folder that holds .gemini, not .gemini itself.
    geminiHome: path.join(vars.GEMINI_CLI_HOME ? path.resolve(vars.GEMINI_CLI_HOME) : home, '.gemini'),
    // OpenClaw keeps its files in ~/.openclaw; OPENCLAW_HOME moves the home folder it starts from,
    // OPENCLAW_STATE_DIR and OPENCLAW_CONFIG_PATH name the folder and the file directly.
    openclawDir: vars.OPENCLAW_STATE_DIR ? path.resolve(vars.OPENCLAW_STATE_DIR) : path.join(vars.OPENCLAW_HOME ? path.resolve(vars.OPENCLAW_HOME) : home, '.openclaw'),
    openclawConfig: vars.OPENCLAW_CONFIG_PATH ? path.resolve(vars.OPENCLAW_CONFIG_PATH) : path.join(vars.OPENCLAW_STATE_DIR ? path.resolve(vars.OPENCLAW_STATE_DIR) : path.join(vars.OPENCLAW_HOME ? path.resolve(vars.OPENCLAW_HOME) : home, '.openclaw'), 'openclaw.json'),
    caseInsensitiveFs: platform === 'win32' || platform === 'darwin',
    /**
     * Names, never values, of the environment variables that hold a credential in the
     * session the tool was started from. Empty when another home folder is examined.
     */
    secretEnvNames: Object.entries(vars)
      .filter(([name, value]) => typeof value === 'string' && findSecretsInNamedValue(name, value).length > 0)
      .map(([name]) => name)
      .sort(),
    /**
     * Expand the placeholders used in feed indicators: `~`, %APPDATA%, %LOCALAPPDATA%,
     * %USERPROFILE%, %TEMP%. Returns null when a placeholder has no value on this platform.
     */
    /** Where the skills installer keeps its record when XDG_STATE_HOME is set. */
    xdgStateHome: vars.XDG_STATE_HOME ? path.resolve(vars.XDG_STATE_HOME) : null,
    expand(p) {
      let out = p;
      if (out === '~' || out.startsWith('~/') || out.startsWith('~\\')) out = path.join(home, out.slice(2));
      const table = {
        APPDATA: platform === 'win32' ? appData : null,
        LOCALAPPDATA: platform === 'win32' ? localAppData : null,
        USERPROFILE: home,
        PROGRAMDATA: platform === 'win32' ? (sandboxed ? null : (vars.ProgramData ?? 'C:\\ProgramData')) : null,
        HOME: home,
        TEMP: platform === 'win32' ? path.join(localAppData, 'Temp') : sandboxed ? null : os.tmpdir(),
      };
      let missing = false;
      out = out.replace(/%([A-Za-z_]+)%/g, (whole, name) => {
        const v = table[name.toUpperCase()];
        if (v === undefined) return whole;
        if (v === null) {
          missing = true;
          return whole;
        }
        return v;
      });
      if (missing) return null;
      out = path.resolve(out);
      // When another home folder is being examined, a location outside it belongs to the real machine and is left alone.
      if (sandboxed && !out.toLowerCase().startsWith(home.toLowerCase() + path.sep)) return null;
      return out;
    },
    /** Replace the home folder with `~` wherever it appears inside a longer piece of text, such as a command line. */
    displayText(text) {
      if (typeof text !== 'string' || text === '') return text;
      const variants = new Set([home, home.split(path.sep).join('/'), home.split(path.sep).join('\\\\')]);
      let out = text;
      for (const v of variants) {
        const re = new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), this.caseInsensitiveFs ? 'gi' : 'g');
        out = out.replace(re, '~');
      }
      return out;
    },
    /** Show a path the way a person would write it, without their user name in it. */
    display(p) {
      if (!p) return p;
      const norm = path.normalize(p);
      const h = path.normalize(home);
      const same = this.caseInsensitiveFs ? norm.toLowerCase().startsWith(h.toLowerCase()) : norm.startsWith(h);
      if (same && (norm.length === h.length || norm[h.length] === path.sep)) return '~' + norm.slice(h.length);
      return norm;
    },
  };
}
