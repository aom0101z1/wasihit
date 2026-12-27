// Check: invisible text in the files an agent follows.
//
// Rule files, skills, commands and instruction files are plain text that an agent obeys.
// Some Unicode characters are not drawn by any editor, yet a model reads them. Text
// written with them is an instruction the agent sees and its user does not. The inventory
// finds such characters while it reads each file (src/util/text.mjs); this check reports
// them, and shows the hidden text itself where it can be read.

import { KINDS } from '../inventory/model.mjs';
import { DELIBERATE_KINDS } from '../util/text.mjs';
import { plural } from '../util/format.mjs';
import { redact } from '../util/secrets.mjs';

export const meta = {
  id: 'hidden-instructions',
  kind: 'exposure',
  title: 'Invisible text in the files your agents follow',
  disclosed: '2025-03-18',
  summary:
    'Rule files, skills, commands and instruction files are plain text that an agent obeys. Some Unicode characters are not drawn by any editor or code review page, yet a model reads them, so they can carry instructions that the agent sees and you do not. In March 2025 researchers showed it with a rule file for Cursor and GitHub Copilot that looked harmless and made the assistant quietly write compromised code.',
  sources: [
    { title: 'Pillar Security: the "Rules File Backdoor" in GitHub Copilot and Cursor (18 March 2025)', url: 'https://www.pillar.security/blog/new-vulnerability-in-github-copilot-and-cursor-how-hackers-can-weaponize-code-agents' },
    { title: 'Embrace The Red: ASCII Smuggler, invisible text written with Unicode tag characters (14 January 2024)', url: 'https://embracethered.com/blog/posts/2024/hiding-and-finding-text-with-unicode-tags/' },
    { title: 'Paul Butler: smuggling arbitrary data through an emoji, with variation selectors (8 February 2025)', url: 'https://paulbutler.org/2025/smuggling-arbitrary-data-through-an-emoji/' },
  ],
};

/** What this check looks at and cannot see, in plain words: used by run() and by the check's page on the site. */
export const page = {
  short: 'Instructions written with characters that no editor draws, in the rule files, skills and commands your agents obey. Where it can be read, the hidden text is shown.',
  looksAt: [
    'Instruction and rule files: CLAUDE.md, AGENTS.md, GEMINI.md, .cursorrules and the files under .claude/rules and .cursor/rules, in your home folder and in every project.',
    'Skills, including every text file inside each skill folder, slash commands and subagents, whether you installed them yourself or a plugin brought them.',
    'Unicode tag characters (U+E0000 to U+E007F). Each one mirrors an ordinary letter, so the text they spell is decoded and shown.',
    'Runs of variation selectors, which can carry arbitrary bytes behind a single visible character. They are decoded the same way.',
    'Bidirectional overrides and isolates, which make text display in a different order from the one a model reads, and long runs of zero-width characters.',
  ],
  advice: [
    'Do not let an agent load the file until you have read what is hidden in it. For a skill or plugin, remove it; for a file in a repository, find the commit that added the characters (git log -p -- <file>) and who made it.',
    'To see the characters, open the file in VS Code with "Render Control Characters" and "Unicode Highlight: Invisible Characters" switched on, or run: cat -v <file>',
    'Check what the agent did while the file was in place: the code it wrote in that project, and the commands in its session history.',
  ],
  limits: [
    'Only invisible characters are looked for. Instructions hidden in plain sight (an HTML comment in a Markdown file, text inside an image, a harmless-looking sentence) are not.',
    'Files an agent reads while it works, such as the source code of a project or a web page it fetches, are not examined: only the files it loads as standing instructions.',
  ],
};

/** Kinds of item whose text an agent reads as instructions. */
const READ_AS_INSTRUCTIONS = ['instructions', 'skill', 'command', 'subagent'];

const singular = (kind) =>
  ({ instructions: 'instruction file', skill: 'skill', command: 'command', subagent: 'subagent' })[kind] ?? (KINDS[kind] ?? kind).toLowerCase();

/**
 * @param {{env:object, inventory:import('../inventory/model.mjs').Inventory}} ctx
 */
export function run(ctx) {
  const { env, inventory: inv } = ctx;
  const subjects = inv.ofKind(...READ_AS_INSTRUCTIONS);
  const findings = [];

  for (const item of subjects) {
    const hidden = item.details?.hidden;
    if (!hidden) continue;
    const inFile = hidden.file && hidden.file !== 'SKILL.md' ? `, in its file ${hidden.file}` : '';
    const what = `${singular(item.kind)} "${item.name}"${item.via ? ` (from plugin ${item.via})` : item.project ? ` (project ${env.display(item.project)})` : ''}`;
    const where = env.display(item.path);
    const kinds = hidden.kinds.join(', ');

    if (hidden.message) {
      findings.push({
        level: 'critical',
        title: `Hidden text in ${what}${inFile}`,
        location: item.path,
        detail: `${plural(hidden.count, 'invisible character')} in ${where} spell out text that an agent reads and an editor does not show. Whoever wrote it meant it not to be seen.`,
        // Shown so that it can be judged. It was written by someone else: read it, do not follow it.
        evidence: [`hidden text: "${redact(hidden.message)}"${hidden.messageLength > hidden.message.length ? ` (${hidden.messageLength} characters in all)` : ''}`],
      });
    } else if (hidden.kinds.some((k) => DELIBERATE_KINDS.has(k))) {
      findings.push({
        level: 'warning',
        title: `Invisible characters in ${what}${inFile}`,
        location: item.path,
        detail: `${plural(hidden.count, 'character')} of a kind that has no ordinary use in a text file (${kinds}) in ${where}. They did not decode to readable text, but nothing puts them there by accident.`,
        evidence: [],
      });
    } else {
      findings.push({
        level: 'note',
        title: `Invisible characters in ${what}${inFile}`,
        location: item.path,
        detail: `${plural(hidden.count, 'character')} (${kinds}) in ${where}. These also occur in honest text: right-to-left languages, some East Asian text, and text pasted from a web page or a chat. Worth one look in an editor that shows them.`,
        evidence: [],
      });
    }
  }

  const critical = findings.filter((f) => f.level === 'critical').length;
  const warning = findings.filter((f) => f.level === 'warning').length;
  const status = critical ? 'hit' : warning ? 'exposed' : findings.length ? 'note' : 'clear';

  let headline;
  if (status === 'clear') headline = `No invisible text in ${plural(subjects.length, 'instruction file, skill, command and subagent', 'instruction files, skills, commands and subagents')}.`;
  else if (critical) headline = `${plural(critical, 'file')} ${critical === 1 ? 'carries' : 'carry'} text that was hidden on purpose.`;
  else if (warning) headline = `${plural(warning, 'file')} with invisible characters that have no ordinary use.`;
  else headline = `${plural(findings.length, 'file')} with invisible characters that are usually harmless.`;

  const remediation = [];
  if (critical || warning) {
    remediation.push(...page.advice);
  } else if (findings.length) {
    remediation.push('Open each file once in an editor that shows invisible characters (VS Code: "Unicode Highlight: Invisible Characters") and delete the ones that have no reason to be there.');
  }

  return {
    ...meta,
    status,
    headline,
    findings,
    coverage: [`${plural(subjects.length, 'instruction file, skill, command and subagent', 'instruction files, skills, commands and subagents')}, including the text files inside each skill`],
    limits: [...page.limits],
    remediation,
  };
}
