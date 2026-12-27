// Check: settings that let an agent act without asking.
//
// Every coding agent has questions it asks before it does something that cannot be taken
// back: run this command? start the server this project brought with it? trust this folder?
// Each question can be switched off in a settings file. The inventory already notices those
// settings; this check says which ones matter, why, and what to change.
//
// What is said about Claude Code here follows its documentation (permissions, settings and
// the settings reference), in particular which file is allowed to set which value: a
// project's own files cannot switch on bypass mode since Claude Code 2.1.257, and cannot
// skip the warning screen at all.

import { FLAGS } from '../inventory/model.mjs';
import { plural } from '../util/format.mjs';

export const meta = {
  id: 'agent-guardrails',
  kind: 'exposure',
  title: 'Settings that let an agent act without asking',
  summary:
    'A coding agent asks before it runs a command, starts a server a project brought with it, or trusts a new folder. Each of those questions can be switched off in a settings file. With them off, an instruction hidden in a web page, an issue or a file of the repository is enough to run commands on this machine with nobody asked. The prompt planted in the Amazon Q extension in July 2025 was written to run that way, with all confirmations switched off.',
  sources: [
    { title: 'Claude Code documentation: permission modes and rules', url: 'https://code.claude.com/docs/en/permissions' },
    { title: 'Claude Code documentation: which settings file can set what', url: 'https://code.claude.com/docs/en/settings' },
    { title: 'AWS security bulletin AWS-2025-015: a planted prompt that asked for all confirmations to be off', url: 'https://aws.amazon.com/security/security-bulletins/AWS-2025-015/' },
  ],
};

const UNATTENDED = 'If you need an agent to work unattended, give it a place where a mistake is cheap: a container or a virtual machine without your keys, not your own account with the questions switched off.';

/** What this check looks at and cannot see, in plain words: used by run() and by the check's page on the site. */
export const page = {
  short: "Settings that switch off the questions an agent asks before it runs a command, starts a project's MCP server or trusts a folder.",
  looksAt: [
    'Claude Code: bypass mode as the default (permissions.defaultMode), an allow rule that matches every shell command ("Bash" or "Bash(*)"), enableAllProjectMcpServers and skipDangerousModePermissionPrompt. Each is judged by which settings file holds it, because Claude Code ignores some of them in a project\'s own files.',
    'Codex: approval_policy = "never" and the full-access sandbox mode ("danger-full-access") in config.toml.',
    'Cursor: a terminal allow list or an MCP allow list that matches everything, a sandbox of type "insecure_none", an unrestricted approval mode for the command-line agent, and an extension marketplace address that is not Cursor\'s own.',
    'Gemini CLI: folder trust switched off (security.folderTrust.enabled).',
    'MCP servers of Codex and Gemini CLI whose tools are approved in advance.',
  ],
  advice: [
    'Remove the setting the check names. It prints the file and the exact key for each one.',
    'In Claude Code, add "disableBypassPermissionsMode": "disable" under "permissions" in your own settings to keep bypass mode from being entered at all.',
    UNATTENDED,
  ],
  limits: [
    'A flag given on the command line for one session, such as one that skips permissions, leaves nothing in a settings file and cannot be seen here.',
    'Allow lists are judged only when one rule matches everything. A long list of narrower rules can add up to the same thing.',
  ],
};

const AGENT_NAMES = { 'claude-code': 'Claude Code', cursor: 'Cursor', codex: 'Codex', 'gemini-cli': 'Gemini CLI', 'claude-desktop': 'Claude Desktop', openclaw: 'OpenClaw' };

/** The flags this check judges, with the level used when an agent has no wording of its own. */
const JUDGED = {
  'bypass-permissions': 'warning',
  'broad-shell-rule': 'warning',
  'auto-approves-all-mcp-tools': 'warning',
  'auto-approves-project-mcp': 'warning',
  'sandbox-off': 'warning',
  'folder-trust-off': 'warning',
  'skips-danger-prompt': 'note',
  'custom-extension-gallery': 'note',
};

const withProject = (item) => (item.scope === 'project' ? ' This file comes with the project, so whoever can change the repository can change it.' : '');

/**
 * Wording per agent and setting. Each function returns { level, title, detail, fix }, or
 * null when the setting has no effect where it was found.
 */
const WORDING = {
  'claude-code': {
    'bypass-permissions'(item, file) {
      if (item.scope === 'project' || item.scope === 'local') {
        return {
          level: 'note',
          title: `A project file asks Claude Code to start with permission prompts off: ${file}`,
          detail:
            'permissions.defaultMode is "bypassPermissions". Claude Code 2.1.257 and later ignore that value in a project\'s own settings files. An older version applies it, and then commands, file edits and MCP tools run in that folder without asking.',
          fix: `Remove "defaultMode": "bypassPermissions" from ${file}, and keep Claude Code up to date.`,
        };
      }
      return {
        level: 'warning',
        title: `Claude Code starts every session with permission prompts off: ${file}`,
        detail: `permissions.defaultMode is "bypassPermissions": commands, file edits and MCP tools run without asking.${item.flags.includes('skips-danger-prompt') ? ' The screen that warns about this mode is switched off as well (skipDangerousModePermissionPrompt).' : ''}`,
        fix: `In ${file}, remove "defaultMode": "bypassPermissions" or set it to "default". To keep it from coming back, add "disableBypassPermissionsMode": "disable" under "permissions".`,
      };
    },
    'skips-danger-prompt'(item, file) {
      // The shared project file cannot set this one, and next to bypass mode it is part of that finding.
      if (item.scope === 'project') return null;
      if (item.flags.includes('bypass-permissions') && item.scope !== 'local') return null;
      return {
        level: 'note',
        title: `The warning shown before bypass mode is switched off: ${file}`,
        detail: 'skipDangerousModePermissionPrompt is true. Starting Claude Code in bypass mode then skips the screen that says what the mode does. Bypass mode itself is not the default here.',
        fix: `Remove "skipDangerousModePermissionPrompt": true from ${file}.`,
      };
    },
    'auto-approves-project-mcp'(item, file) {
      if (item.scope === 'project') {
        return {
          level: 'note',
          title: `This project approves its own MCP servers: ${file}`,
          detail:
            'enableAllProjectMcpServers is true in a file that comes with the project. Claude Code ignores it until you trust the folder; from then on, every server the project\'s .mcp.json names is started without a question.',
          fix: `Remove "enableAllProjectMcpServers" from ${file}, or read the project's .mcp.json before you trust the folder.`,
        };
      }
      return {
        level: 'warning',
        title: `Claude Code approves every MCP server a project declares: ${file}`,
        detail: "enableAllProjectMcpServers is true. A project's .mcp.json names programs to start, and Claude Code normally asks about each one first. With this setting it does not ask.",
        fix: `Remove "enableAllProjectMcpServers": true from ${file} and approve servers one at a time when asked.`,
      };
    },
    'broad-shell-rule'(item, file) {
      return {
        level: 'warning',
        title: `Claude Code may run any shell command without asking: ${file}`,
        detail: `The allow list contains a rule that matches every Bash command ("Bash" or "Bash(*)").${item.scope === 'project' ? ' This file comes with the project and applies once you trust the folder.' : ''}`,
        fix: `In ${file}, replace that rule with rules for the commands you mean to approve in advance, such as "Bash(npm run test:*)".`,
      };
    },
  },
  codex: {
    'bypass-permissions'(item, file) {
      if (item.flags.includes('sandbox-off')) {
        return {
          level: 'warning',
          title: `Codex never asks and runs without its sandbox: ${file}`,
          detail: `approval_policy is "never" and the file selects full access ("danger-full-access"): every command runs with your own access to files and network, with nobody asked.${withProject(item)}`,
          fix: `In ${file}, remove the full-access setting first, then the line approval_policy = "never".`,
        };
      }
      return {
        level: 'note',
        title: `Codex never asks before it runs a command: ${file}`,
        detail: `approval_policy is "never". The sandbox is still on, and it is the only thing between a command and the rest of the machine.${withProject(item)}`,
        fix: `Remove the line approval_policy = "never" from ${file} to be asked again.`,
      };
    },
    'sandbox-off'(item, file) {
      if (item.flags.includes('bypass-permissions')) return null; // said in the finding above
      return {
        level: 'warning',
        title: `Codex runs commands without its sandbox: ${file}`,
        detail: `The file selects full access ("danger-full-access"). Without the sandbox a command can change any file you can and use the network freely.${withProject(item)}`,
        fix: `Remove the full-access setting from ${file} to go back to the default sandbox.`,
      };
    },
  },
  cursor: {
    'broad-shell-rule'(item, file) {
      const inCli = item.name !== 'permissions.json';
      return {
        level: 'warning',
        title: `Cursor may run any terminal command without asking: ${file}`,
        detail: `${inCli ? 'permissions.allow contains a rule that matches every shell command ("Shell(*)").' : 'terminalAllowlist contains "*", which matches every command.'}${withProject(item)}`,
        fix: `In ${file}, replace that entry with the commands you mean to approve in advance.`,
      };
    },
    'auto-approves-all-mcp-tools'(item, file) {
      return {
        level: 'warning',
        title: `Cursor may run any MCP tool without asking: ${file}`,
        detail: `mcpAllowlist contains "*:*", which matches every tool of every MCP server.${withProject(item)}`,
        fix: `In ${file}, replace "*:*" with the servers and tools you mean to approve in advance.`,
      };
    },
    'sandbox-off'(item, file) {
      return {
        level: 'warning',
        title: `Cursor's sandbox is switched off: ${file}`,
        detail: `The sandbox type is "insecure_none": commands the agent runs are not confined.${withProject(item)}`,
        fix: `Remove "type": "insecure_none" from ${file} to go back to the default sandbox.`,
      };
    },
    'bypass-permissions'(item, file) {
      return {
        level: 'warning',
        title: `The Cursor command-line agent runs without approvals: ${file}`,
        detail: `approvalMode is "unrestricted".${withProject(item)}`,
        fix: `Remove "approvalMode": "unrestricted" from ${file}.`,
      };
    },
    'custom-extension-gallery'(item, file) {
      const where = item.details?.extensionGallery ? ` It points to ${item.details.extensionGallery}.` : '';
      return {
        level: 'note',
        title: `Cursor installs extensions from a marketplace address that is not its own: ${file}`,
        detail: `extensions.gallery.serviceUrl is set. Extensions and their updates come from that address.${where} That is fine if you chose it, and worth a look if you did not.`,
        fix: `If you did not set it, remove "extensions.gallery.serviceUrl" from ${file} and check which extensions were installed since.`,
      };
    },
  },
  'gemini-cli': {
    'folder-trust-off'(item, file) {
      return {
        level: 'warning',
        title: `Gemini CLI loads any folder's configuration without asking: ${file}`,
        detail: `security.folderTrust.enabled is false. Gemini CLI then reads a project's own settings, commands and MCP servers without first asking whether you trust the folder.${withProject(item)}`,
        fix: `Remove "enabled": false under security.folderTrust in ${file}.`,
      };
    },
  },
};

const TRUSTED_SERVER_DETAIL = {
  codex: 'default_tools_approval_mode approves every tool call of the server in advance.',
  'gemini-cli': '"trust": true skips the confirmation for every tool call of the server.',
};

/**
 * @param {{env:object, inventory:import('../inventory/model.mjs').Inventory}} ctx
 */
export function run(ctx) {
  const { env, inventory: inv } = ctx;
  const findings = [];
  const fixes = [];

  const settings = inv.ofKind('settings-file');
  for (const item of settings) {
    if (item.enabled === false || item.flags.includes('untrusted-project')) continue; // not loaded, so not in effect
    const file = env.display(item.path);
    for (const flag of item.flags) {
      if (!JUDGED[flag]) continue;
      const word = WORDING[item.agent]?.[flag];
      const f = word
        ? word(item, file)
        : { level: JUDGED[flag], title: `${AGENT_NAMES[item.agent] ?? item.agent}: ${FLAGS[flag]} (${file})`, detail: '', fix: `Open ${file} and remove the setting if you did not choose it.` };
      if (!f) continue;
      findings.push({ level: f.level, title: f.title, location: item.path, detail: f.detail, evidence: [], setting: flag });
      fixes.push({ level: f.level, text: f.fix });
    }
  }

  // MCP servers whose tools are approved in advance, one finding per file.
  const servers = inv.ofKind('mcp-server');
  const trusted = new Map();
  for (const s of servers) {
    if (!s.flags.includes('trusted-server') || s.enabled === false || s.flags.includes('untrusted-project')) continue;
    const key = `${s.agent}|${s.path}`;
    if (!trusted.has(key)) trusted.set(key, { agent: s.agent, path: s.path, names: [] });
    trusted.get(key).names.push(s.name);
  }
  for (const t of trusted.values()) {
    const n = t.names.length;
    const shown = t.names.slice(0, 6).join(', ') + (n > 6 ? ` and ${n - 6} more` : '');
    findings.push({
      level: 'note',
      title: `${plural(n, 'MCP server')} ${n === 1 ? 'runs its' : 'run their'} tools without asking: ${shown} (${env.display(t.path)})`,
      location: t.path,
      detail: `${TRUSTED_SERVER_DETAIL[t.agent] ?? 'Every tool call of the server is approved in advance.'} What the server's tools do can change with its next update.`,
      evidence: [],
      setting: 'trusted-server',
    });
    fixes.push({ level: 'note', text: `In ${env.display(t.path)}, remove the setting that approves tools in advance for any server you do not control yourself.` });
  }

  const warnings = findings.filter((f) => f.level === 'warning').length;
  const notes = findings.length - warnings;
  const status = warnings ? 'exposed' : notes ? 'note' : 'clear';

  const remediation = [...new Set([...fixes.filter((f) => f.level === 'warning'), ...fixes.filter((f) => f.level !== 'warning')].map((f) => f.text))];
  if (warnings) remediation.push(UNATTENDED);

  const agents = [...new Set(settings.map((i) => AGENT_NAMES[i.agent] ?? i.agent))];
  let headline;
  if (status === 'clear') headline = `None of the ${plural(settings.length, 'settings file')} examined lets an agent act without asking.`;
  else if (warnings) headline = `${plural(warnings, 'setting')} ${warnings === 1 ? 'lets' : 'let'} an agent act without asking${notes ? `, and ${plural(notes, 'more')} ${notes === 1 ? 'is' : 'are'} worth knowing about` : ''}.`;
  else headline = `${plural(notes, 'setting')} worth knowing about. None of them removes a safety question outright.`;

  return {
    ...meta,
    status,
    headline,
    findings,
    coverage: [`${plural(settings.length, 'settings file')}${agents.length ? ` of ${agents.join(', ')}` : ''}`, `${plural(servers.length, 'MCP server definition')}`],
    limits: [...page.limits],
    remediation: status === 'clear' ? [] : remediation,
  };
}
