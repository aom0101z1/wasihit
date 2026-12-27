// Check: credentials saved in agent configuration files.
//
// Background (November 2026): approving a command in Claude Code with "Yes, and don't
// ask again" saves the whole command as a permission rule in .claude/settings.local.json,
// including any password or key typed in it. Researchers found tens of thousands of such
// credentials in public repositories and Docker images. The same files, and MCP server
// definitions, also carry credentials by design, which matters as soon as the file is
// committed or copied.
//
// This check finds those credentials on this machine and says, for each file, whether
// git is tracking it. It never prints a credential.
//
// Other agents keep the same kinds of things in their own files, and those are examined
// too: Codex (config.toml, and the rule files where "always allow" answers are saved),
// Gemini CLI (settings.json and its saved policies), Cursor and Claude Desktop (MCP servers).

import path from 'node:path';
import { isFile, listDir, readText } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { parseToml } from '../util/toml.mjs';
import { findSecrets, findSecretsInNamedValue } from '../util/secrets.mjs';
import { compileIgnore, gitStatusOf, ignoredBy } from '../util/git.mjs';
import { plural } from '../util/format.mjs';

export const meta = {
  id: 'agent-config-secrets',
  kind: 'exposure',
  title: 'Credentials saved in agent configuration files',
  disclosed: '2026-11',
  summary:
    'Approving a command with "Yes, and don\'t ask again" makes Claude Code save the whole command, including any password or key in it, in .claude/settings.local.json. If that file is committed or copied into a Docker image, the credential goes with it.',
  sources: [
    { title: 'Apiiro: the original research on "don\'t ask again" rules', url: 'https://apiiro.com/blog/coding-agents-leaking-secrets-github-dont-ask-again' },
    { title: 'GitGuardian, republished by Security Boulevard: counts for GitHub and Docker Hub, and remediation', url: 'https://securityboulevard.com/2026/11/claude-code-settings-local-json-secrets-github-docker-hub/' },
    { title: 'Start With Identity: summary of the Apiiro findings', url: 'https://startwithidentity.com/blog/2026-11-06-claude-code-dont-ask-again-rules-left-1379-secrets-in-public-github-repos/' },
  ],
};

/** What this check looks at and cannot see, in plain words: used by run() and by the check's page on the site. */
export const page = {
  short: 'Passwords and keys that "Yes, and don\'t ask again" saved inside agent settings files, and whether git or a Docker build would carry them along.',
  looksAt: [
    'Saved permission rules: .claude/settings.json and .claude/settings.local.json in your home folder and in every project Claude Code has been used in, Codex rule files and Gemini CLI policies.',
    'MCP server definitions of Claude Code, Cursor, Codex, Gemini CLI and Claude Desktop: the command each one starts, the values it is given and the headers it sends.',
    'Instruction files such as CLAUDE.md and AGENTS.md.',
    'For each file that holds a credential: whether git tracks it, whether an ignore rule covers it, and whether a Docker build would copy it.',
  ],
  advice: [
    'Change (rotate) every credential found in a file that git tracks. Treat it as public: it is in the repository history and in every copy of it.',
    'Stop tracking the file (git rm --cached <file>), add it to the project\'s .gitignore, and commit.',
    'Delete the rules that contain credentials: open the file, or run /permissions in Claude Code.',
    'Add .claude/settings.local.json to each project\'s own .gitignore and .claude/ to .dockerignore.',
  ],
  limits: [
    'Only the current state of each repository is read, not its history. A file removed from the working folder can still be in older commits.',
    'Copies on other machines, in forks and in Docker images cannot be checked from here.',
  ],
};

/** JSON object keys whose children are name → value pairs that often hold credentials. */
const NAMED_MAPS = new Set(['env', 'headers', 'http_headers', 'requestHeaders']);
/** JSON keys that hold permission rules: a credential here was saved by accident, never by design. */
const RULE_LISTS = new Set(['allow', 'deny', 'ask', 'allowedTools', 'soft_deny']);

/**
 * Walk a parsed JSON value and report every credential in a string.
 * @returns {{pointer:string, accidental:boolean, label:string, preview:string, fingerprint:string}[]}
 */
export function secretsInJson(value, pointer = '') {
  const out = [];
  const visit = (v, ptr, parentKey, inRuleList) => {
    if (typeof v === 'string') {
      for (const f of findSecrets(v)) out.push({ pointer: ptr, accidental: inRuleList, label: f.label, preview: f.preview, fingerprint: f.fingerprint });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => visit(x, `${ptr}[${i}]`, parentKey, inRuleList || RULE_LISTS.has(parentKey)));
    } else if (isObject(v)) {
      const named = NAMED_MAPS.has(parentKey);
      for (const [k, child] of Object.entries(v)) {
        const childPtr = ptr ? `${ptr}.${k}` : k;
        if (named && typeof child === 'string') {
          for (const f of findSecretsInNamedValue(k, child)) out.push({ pointer: childPtr, accidental: false, label: f.label, preview: f.preview, fingerprint: f.fingerprint });
        } else {
          visit(child, childPtr, k, inRuleList);
        }
      }
    }
  };
  visit(value, pointer, '', false);
  return out;
}

function secretsInMarkdown(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const f of findSecrets(line)) out.push({ pointer: `line ${i + 1}`, accidental: true, label: f.label, preview: f.preview, fingerprint: f.fingerprint });
  });
  return out;
}

/** Does this project build Docker images, and would a build copy `relPath` into them? */
function dockerExposure(projectRoot, relPath) {
  const names = listDir(projectRoot, null)
    .filter((e) => e.isFile())
    .map((e) => e.name);
  const builds = names.some((n) => /^(?:Dockerfile|Containerfile)(?:\..+)?$/i.test(n) || /^(?:docker-)?compose(?:\..+)?\.ya?ml$/i.test(n));
  if (!builds) return false;
  const text = readText(path.join(projectRoot, '.dockerignore'), null, 1 << 20);
  if (text === null) return true;
  return !ignoredBy([{ label: 'dockerignore', file: '.dockerignore', rules: compileIgnore(text, '') }], relPath).ignored;
}

/**
 * @param {{env:object, inventory:import('../inventory/model.mjs').Inventory, state:object}} ctx
 */
export function run(ctx) {
  const { env, inventory: inv } = ctx;
  const findings = [];
  const limits = [];
  let filesExamined = 0;
  const distinct = new Set();

  /**
   * @param {string} file
   * @param {'json'|'toml'|'markdown'} format  'markdown' reads any text file line by line
   * @param {object} o
   * @param {string} [o.project]         project folder the file belongs to
   * @param {boolean} [o.byDesignOk]     credentials are expected here when the file is private (MCP env, user settings env)
   * @param {(json:any)=>any} [o.select] examine only part of the file
   */
  const seen = new Set();
  const examine = (file, format, o = {}) => {
    const id = env.caseInsensitiveFs ? path.resolve(file).toLowerCase() : path.resolve(file);
    if (seen.has(id) || !isFile(file)) return;
    seen.add(id);
    filesExamined += 1;
    let secrets;
    if (format === 'json') {
      const json = readJson(file, inv.issues);
      if (json === undefined) return;
      secrets = o.select ? o.select(json) : secretsInJson(json);
    } else if (format === 'toml') {
      const text = readText(file, inv.issues);
      if (text === null) return;
      secrets = secretsInJson(parseToml(text).data);
    } else {
      secrets = secretsInMarkdown(readText(file, inv.issues) ?? '');
    }
    if (secrets.length === 0) return;

    const git = gitStatusOf(file, env);
    const tracked = git.inRepo && git.tracked;
    // In a private file, credentials that are there by design are not a finding.
    if (!tracked && o.byDesignOk) secrets = secrets.filter((s) => s.accidental);
    if (secrets.length === 0) return;
    for (const s of secrets) distinct.add(s.fingerprint);

    let level;
    let state;
    if (tracked) {
      level = 'critical';
      state = 'committed to git';
    } else if (git.inRepo && !git.ignored) {
      level = 'warning';
      state = 'not committed, but not ignored either: the next "git add ." would commit it';
    } else if (git.inRepo && git.ignoredBy !== 'project') {
      level = 'note';
      state = `not committed; ignored by a rule on this machine only (${env.display(git.ignoreFile)})`;
    } else if (git.inRepo) {
      level = 'note';
      state = "not committed; ignored by the project's .gitignore";
    } else {
      level = 'note';
      state = 'not inside a git repository';
    }

    const docker = o.project && dockerExposure(o.project, path.relative(o.project, file).split(path.sep).join('/'));
    if (docker && level === 'note') level = 'warning';

    findings.push({
      level,
      title: `${plural(secrets.length, 'credential')} in ${env.display(file)}`,
      location: file,
      detail: [state, docker ? 'this folder builds Docker images and .dockerignore does not exclude the file, so a build would copy it into the image' : null]
        .filter(Boolean)
        .join('; '),
      evidence: secrets.slice(0, 12).map((s) => `${s.pointer}: ${s.label} ${s.preview}`),
      more: secrets.length > 12 ? secrets.length - 12 : 0,
      git: git.inRepo ? { tracked, ignoredBy: git.ignoredBy, repo: git.repoRoot, remotes: git.remotes.map((r) => r.url), indexPartial: git.indexPartial } : null,
      docker,
    });
    if (git.inRepo && git.indexPartial) limits.push(`The git index of ${env.display(git.repoRoot)} uses a format this tool reads only in part, so "not committed" is less certain there.`);
  };

  // --- this user's own Claude Code files
  examine(path.join(env.claudeDir, 'settings.json'), 'json', { byDesignOk: true });
  examine(path.join(env.claudeDir, 'settings.local.json'), 'json', { byDesignOk: true });
  for (const file of env.claudeJsonCandidates) {
    // Only the parts that hold permission rules and MCP servers. The rest of this file is Claude Code's own state.
    examine(file, 'json', {
      byDesignOk: true,
      select: (json) => {
        const out = [];
        if (!isObject(json)) return out;
        if (json.mcpServers !== undefined) out.push(...secretsInJson({ mcpServers: json.mcpServers }));
        if (isObject(json.projects)) {
          for (const [key, entry] of Object.entries(json.projects)) {
            if (!isObject(entry)) continue;
            const ptr = `projects[${JSON.stringify(key)}]`;
            if (entry.allowedTools !== undefined) out.push(...secretsInJson({ allowedTools: entry.allowedTools }, ptr));
            if (entry.mcpServers !== undefined) out.push(...secretsInJson({ mcpServers: entry.mcpServers }, ptr));
          }
        }
        return out;
      },
    });
  }
  examine(path.join(env.home, '.cursor', 'mcp.json'), 'json', { byDesignOk: true });

  // --- this user's files for other agents
  const textFilesIn = (dir, pattern) => listDir(dir, null).filter((e) => e.isFile() && pattern.test(e.name)).map((e) => path.join(dir, e.name));
  examine(path.join(env.codexHome, 'config.toml'), 'toml', { byDesignOk: true });
  for (const f of textFilesIn(path.join(env.codexHome, 'rules'), /\.rules$/)) examine(f, 'markdown');
  examine(path.join(env.geminiHome, 'settings.json'), 'json', { byDesignOk: true });
  for (const f of textFilesIn(path.join(env.geminiHome, 'policies'), /\.toml$/)) examine(f, 'markdown');
  examine(path.join(env.appData, 'Claude', 'claude_desktop_config.json'), 'json', { byDesignOk: true });
  examine(env.openclawConfig, 'json', { byDesignOk: true });

  // --- every project folder
  for (const p of inv.projects) {
    if (!p.exists) continue;
    const at = (...rel) => path.join(p.root, ...rel);
    examine(at('.claude', 'settings.local.json'), 'json', { project: p.root });
    examine(at('.claude', 'settings.json'), 'json', { project: p.root });
    examine(at('.mcp.json'), 'json', { project: p.root });
    examine(at('.cursor', 'mcp.json'), 'json', { project: p.root });
    examine(at('.codex', 'config.toml'), 'toml', { project: p.root });
    for (const f of textFilesIn(at('.codex', 'rules'), /\.rules$/)) examine(f, 'markdown', { project: p.root });
    examine(at('.gemini', 'settings.json'), 'json', { project: p.root });
    for (const md of [at('CLAUDE.md'), at('CLAUDE.local.md'), at('.claude', 'CLAUDE.md'), at('AGENTS.md'), at('GEMINI.md')]) examine(md, 'markdown', { project: p.root });
  }

  // --- login files that were committed with a project
  for (const item of inv.ofKind('credential-file')) {
    const git = gitStatusOf(item.path, env);
    if (git.inRepo && git.tracked) {
      findings.push({
        level: 'critical',
        title: `A login file is committed to git: ${env.display(item.path)}`,
        location: item.path,
        detail: 'This file holds the login for a coding agent. Anyone who can read the repository can use the account.',
        evidence: [],
        git: { tracked: true, repo: git.repoRoot, remotes: git.remotes.map((r) => r.url) },
      });
    }
  }

  const critical = findings.filter((f) => f.level === 'critical').length;
  const warning = findings.filter((f) => f.level === 'warning').length;
  const status = critical ? 'hit' : warning ? 'exposed' : findings.length ? 'note' : 'clear';

  const remediation = [];
  if (findings.length) {
    if (critical) {
      remediation.push('Change (rotate) every credential listed under a committed file first. Treat it as public: it is in the repository history and in every clone, fork and image built from it.');
      remediation.push('Then stop tracking the file: git rm --cached <file>, add it to the project\'s .gitignore, and commit. Removing it from history needs a history rewrite and does not undo copies already made.');
    } else {
      remediation.push('If any of these files was ever committed, pushed or built into an image, change (rotate) the credentials in it.');
    }
    remediation.push('Delete the rules that contain credentials: open the file, or run /permissions in Claude Code (for Codex and Gemini CLI, edit the rule or policy file named above). Approve the command again with the credential in an environment variable ($NAME), so the saved rule holds the name and not the value.');
    remediation.push("Add .claude/settings.local.json to each project's own .gitignore and .claude/ to .dockerignore. Claude Code's default protection is a rule on this machine only; it does not travel with the repository.");
    remediation.push('To see whether a file was committed in the past: git log --all --oneline -- <file>');
  }

  limits.push(...page.limits);

  const summary =
    findings.length === 0
      ? `No credentials found in ${plural(filesExamined, 'agent configuration file')}.`
      : `${plural(distinct.size, 'distinct credential')} in ${plural(findings.length, 'file')}: ${critical} committed to git, ${warning} at risk of being committed or copied, ${findings.length - critical - warning} in private files.`;

  return {
    ...meta,
    status,
    headline: summary,
    findings,
    coverage: [`${plural(filesExamined, 'configuration file')} in ${plural(inv.projects.filter((p) => p.exists).length, 'project folder')} and your home folder`],
    limits: [...new Set(limits)],
    remediation,
  };
}
