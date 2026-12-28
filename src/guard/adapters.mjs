// Guard, part 3: the agents' dialects.
//
// Before it acts, an agent that supports hooks sends a description of the action as JSON
// and reads the answer. Each agent has its own words for both. This module turns what
// arrives into one plain shape for the rules, and the verdict back into the answer that
// agent expects.
//
// Claude Code: PreToolUse and PreSkillShellCommand, as documented at
//   https://code.claude.com/docs/en/hooks  (tested with Claude Code itself)
// Cursor: preToolUse, beforeShellExecution, beforeMCPExecution, beforeReadFile, as
//   documented. Cursor also runs the hooks it finds in Claude Code's settings files, so a
//   guard set up for Claude Code is called by Cursor too. (Written from the documentation;
//   not yet tested with Cursor itself.)
//
// Anything else gets no answer at all, which every agent reads as "no objection": a guard
// that guesses at an input it does not understand would block ordinary work.

import { isObject } from '../util/jsonc.mjs';
import { isEnvFile } from './places.mjs';

const str = (v) => (typeof v === 'string' && v !== '' ? v : undefined);

/** Every piece of text inside a value, one per line. An MCP call's input can be any shape. */
function strings(value, budget = { left: 400_000 }, depth = 0) {
  if (budget.left <= 0 || depth > 8) return [];
  if (typeof value === 'string') {
    budget.left -= value.length;
    return [value];
  }
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, budget, depth + 1));
  if (isObject(value)) return Object.values(value).flatMap((v) => strings(v, budget, depth + 1));
  return [];
}

const absolute = (p) => /^(?:[/\\~]|[A-Za-z]:)/.test(p);

/** A content search's input as the folders and files it would look at. */
function searched(input) {
  const base = str(input.path) ?? str(input.target_directory);
  const paths = [base ?? '.'];
  const join = (p) => (absolute(p) || !base ? p : `${base}/${p}`);
  const filter = str(input.glob);
  if (filter) {
    // `.env` and `.env*` as a file filter aim a content search at a project's file of keys.
    const name = filter.split(/[/\\]/).pop().replace(/\*+$/, '');
    if (isEnvFile(name)) paths.push(join(name));
  }
  return paths;
}

/** One tool call as an action for the rules, or null when the guard has nothing to say about that tool. */
function shape(tool, input) {
  const t = tool.toLowerCase();
  if (t === 'bash' || t === 'powershell' || t === 'shell' || t === 'monitor') {
    const command = str(input.command);
    return command ? { kind: 'shell', command } : null;
  }
  const file = str(input.file_path) ?? str(input.notebook_path) ?? str(input.target_file) ?? str(input.path);
  if (t === 'read') return file ? { kind: 'read', paths: [file] } : null;
  if (t === 'edit' || t === 'write' || t === 'multiedit' || t === 'notebookedit' || t === 'delete') return file ? { kind: 'write', paths: [file] } : null;
  // (A search for file names, such as Glob, returns names and no contents: nothing to judge.)
  if (t === 'grep') return { kind: 'search', paths: searched(input) };
  if (t === 'webfetch') {
    const url = str(input.url);
    return url ? { kind: 'fetch', url } : null;
  }
  // A call to an MCP tool, or a read of something an MCP server offers as a resource.
  if (/^mcp__/.test(t) || /^mcp:/.test(t) || t === 'readmcpresourcetool') return { kind: 'mcp', text: strings(input).join('\n') };
  return null;
}

/**
 * @param {unknown} input  what the agent sent, already parsed
 * @returns {object|null}  { agent, dialect, event, tool, kind, cwd, unattended, command?|paths?|url?|text? }
 */
export function readAction(input) {
  if (!isObject(input)) return null;
  const event = str(input.hook_event_name) ?? '';
  const toolInput = isObject(input.tool_input) ? input.tool_input : {};
  const tool = str(input.tool_name) ?? '';

  if (typeof input.cursor_version === 'string') {
    const base = { agent: 'cursor', dialect: 'cursor', event, tool, cwd: str(input.cwd) ?? str(toolInput.working_directory) ?? (Array.isArray(input.workspace_roots) ? str(input.workspace_roots[0]) : undefined) };
    // Cursor puts a guard's question to the person for these two events only.
    const noQuestion = 'Cursor does not put a guard\'s question to the person for this kind of action';
    if (event === 'beforeShellExecution') return str(input.command) ? { ...base, kind: 'shell', command: input.command, unattended: null } : null;
    if (event === 'beforeMCPExecution') {
      let params = input.tool_input;
      if (typeof params === 'string') {
        try {
          params = JSON.parse(params);
        } catch {
          /* searched as the text it is */
        }
      }
      return { ...base, kind: 'mcp', text: strings(params).join('\n'), unattended: null };
    }
    if (event === 'beforeReadFile') return str(input.file_path) ? { ...base, kind: 'read', paths: [input.file_path], unattended: noQuestion } : null;
    if (event.toLowerCase() === 'pretooluse') {
      const action = shape(tool, toolInput);
      return action ? { ...base, ...action, unattended: noQuestion } : null;
    }
    return null;
  }

  if (event === 'PreToolUse' || event === 'PreSkillShellCommand') {
    const action = shape(tool, toolInput);
    if (!action) return null;
    const mode = str(input.permission_mode);
    const unattended =
      event === 'PreSkillShellCommand'
        ? 'a skill runs this command while it loads'
        : mode === 'bypassPermissions'
          ? 'permission prompts are switched off in this session'
          : mode === 'dontAsk'
            ? 'this session is set not to ask'
            : null;
    return { agent: 'claude-code', dialect: 'claude', event, tool, cwd: str(input.cwd), unattended, ...action };
  }
  return null;
}

/**
 * The verdict in the words the calling agent expects, as one line of JSON; null when there
 * is nothing to say. The guard never answers "allow".
 */
export function reply(action, verdict) {
  if (!verdict || !verdict.decision) return null;
  if (action.dialect === 'cursor') return JSON.stringify({ permission: verdict.decision, user_message: verdict.reason, agent_message: verdict.reason });
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: verdict.decision, permissionDecisionReason: verdict.reason } });
}
