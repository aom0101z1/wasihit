// The inventory: one flat list of everything a coding agent (or the editor it runs in)
// loads, with enough detail to answer "what is this, where did it come from, and what
// can it run?".

/**
 * @typedef {object} Item
 * @property {string} agent     'claude-code' | 'cursor' | 'codex' | 'gemini-cli' | 'claude-desktop' | 'vscode' | another editor id | 'shared'
 * @property {string} kind      see KINDS
 * @property {string} scope     'managed' | 'user' | 'project' | 'local' | 'plugin'
 * @property {string} name
 * @property {string} path      The file or directory that holds it (for a hook or MCP server: the file that declares it)
 * @property {string} [pointer] Where inside that file, for things declared in JSON
 * @property {string} [project] Project folder, for project-scoped items
 * @property {string} [via]     The plugin that contributed it
 * @property {string} [sha256]  Hash of the file, or of the whole directory tree
 * @property {number} [files]
 * @property {number} [bytes]
 * @property {boolean} [partial] The hash does not cover everything (too large, or unreadable files)
 * @property {string} [runs]    The command line or URL it executes or contacts, with credentials hidden
 * @property {object} [source]  Where it came from: { type, repo?, url?, commit?, version?, installedAt?, updatedAt? … }
 * @property {string} [pin]     How firmly its content is fixed: see PINS
 * @property {boolean} [enabled]
 * @property {string[]} flags   see FLAGS
 * @property {object} [details]
 */

export const KINDS = {
  'settings-file': 'Settings files',
  hook: 'Hooks',
  'exec-setting': 'Settings that run a command',
  'mcp-server': 'MCP servers',
  plugin: 'Plugins',
  marketplace: 'Plugin marketplaces',
  skill: 'Skills',
  command: 'Slash commands',
  subagent: 'Subagents',
  workflow: 'Workflow scripts',
  instructions: 'Instruction and rule files',
  extension: 'Editor extensions',
  'lsp-server': 'Language servers',
  monitor: 'Plugin monitors',
  'plugin-bin': 'Plugin executables',
  'credential-file': 'Credential files',
};

/** Order in which kinds are listed. */
export const KIND_ORDER = Object.keys(KINDS);

export const PINS = {
  none: 'not pinned: a newer version can arrive without you choosing it',
  version: 'version pinned: the package version is fixed, but its dependencies are resolved again at every start',
  tag: 'tag pinned: an image tag can be moved to different content',
  commit: 'pinned to a commit',
  manual: 'changes only when you update it',
  digest: 'pinned to a content digest',
  local: 'a program already on this machine',
  remote: 'runs on someone else\'s server: its behaviour can change at any time',
};

export const FLAGS = {
  'runs-code': 'runs a program on your machine',
  'sends-data': 'sends data to a URL',
  'has-scripts': 'contains script or program files',
  'has-binaries': 'contains compiled programs',
  'declares-hooks': 'declares its own hooks',
  'hidden-characters': 'contains invisible characters',
  'inline-secret': 'has a credential written in its configuration',
  'auto-update': 'updates itself automatically',
  'bypass-permissions': 'turns permission prompts off',
  'skips-danger-prompt': 'skips the warning for bypass mode',
  'auto-approves-project-mcp': 'approves every MCP server a project declares',
  'broad-shell-rule': 'allows any shell command without asking',
  'auto-approves-all-mcp-tools': 'runs any MCP tool without asking',
  'sandbox-off': 'turns the sandbox off',
  'custom-extension-gallery': 'extensions come from a non-default marketplace address',
  'links-outside': 'contains a link that points outside its own folder',
  'folder-trust-off': 'loads a project\'s configuration without asking whether the folder is trusted',
  'trusted-server': 'its tools run without asking',
  'untrusted-project': 'in a project this agent has not been told to trust, so it is not loaded',
  'not-in-settings': 'loaded by the editor without an entry in its own MCP settings',
  'not-registered': 'present on disk but not in the editor\'s list of installed extensions',
  'pending-removal': 'marked for removal by the editor',
  disabled: 'installed but turned off',
  'from-repo': 'declared by the project you opened, not by you',
};

export class Inventory {
  constructor() {
    /** @type {Item[]} */
    this.items = [];
    /** Places examined, whether or not anything was there. @type {{label:string, path:string, found:boolean}[]} */
    this.looked = [];
    /** Things that exist but could not be read. @type {{path:string, problem:string}[]} */
    this.issues = [];
    /** Project folders examined. @type {{root:string, exists:boolean, from:string}[]} */
    this.projects = [];
    this.byKey = new Map();
    /** Every install the skills installer recorded, also for skills whose folder is gone. @type {{name:string, source:object}[]} */
    this.skillRecords = [];
  }

  /**
   * Add an item. The same thing reached twice (for example a project folder that is also
   * the home folder) is recorded once: the first description wins.
   * @param {Partial<Item> & {agent:string, kind:string, scope:string, name:string, path:string}} item
   */
  add(item) {
    const key = `${item.kind}|${String(item.path).toLowerCase()}|${item.pointer ?? ''}|${item.name}`;
    const existing = this.byKey.get(key);
    if (existing) return existing;
    const full = { flags: [], ...item };
    full.flags = [...new Set(full.flags)];
    this.items.push(full);
    this.byKey.set(key, full);
    return full;
  }

  look(label, p, found) {
    this.looked.push({ label, path: p, found: Boolean(found) });
    return found;
  }

  ofKind(...kinds) {
    return this.items.filter((i) => kinds.includes(i.kind));
  }
}
