# wasihit

**Was I hit?** A read-only, offline check of your machine against known attacks on AI coding
agents, plus a list of everything those agents load and of the keys one of them could take.

> Version 0.5.3, published on npm as [`wasihit`](https://www.npmjs.com/package/wasihit). Website: [wasihit.com](https://wasihit.com). Developed on Windows with Node 22; the tests also
> pass on Linux and macOS (GitHub Actions, Node 20 and 22). It has not yet been run on a Mac
> or Linux machine that has coding agents installed.

Coding agents load a lot that nobody reviews: skills, plugins, hooks, MCP servers, rule
files, editor extensions. In 2026 each of those was used to attack developers. When the
next incident is reported, the question is always the same: *was I hit?* This tool answers
it in a few seconds, without sending anything anywhere.

## Run it

Needs Node.js 20 or newer. Nothing to install.

```
npx wasihit            # check this machine against known incidents and risky setup
npx wasihit reach      # the keys and logins a program started by your agents could read
npx wasihit recover    # after a hit: which keys to change first, and how to remove what was found
npx wasihit scan       # list everything your coding agents load
npx wasihit campaigns  # the checks this version runs, with sources
```

The check, `reach` and `recover` print a short answer: what was found, and what to do next
as numbered steps. Add `--details` for the full one, with what was examined and what could
not be seen:

```
wasihit 0.5.3  exposure check · read-only · offline · nothing leaves this machine

[CLEAR]    No sign of the 14 known incidents.
[CLEAR]    Nothing at risk in the 3 checks of your own setup.
[NOTE]     3 keys and logins could be used as they are by a program your agents start.
           SSH keys, AWS, npm. Nothing says one was taken: this is what there would be to lose.

What to do next
  1. Run "wasihit reach". It lists each key and how to protect it.
```

wasihit makes no network connection, so the list of incidents is the one that came with
the copy you run. When that list is more than 30 days old, the answer says so first and tells
you to run `npx wasihit@latest` (or `npm install -g wasihit` if you installed it).

To go one step further and have Claude Code ask wasihit before it acts, see
[A guard for Claude Code](#a-guard-for-claude-code).

Name one or more ids to run only those checks (`npx wasihit check zotero-mcp-server-hijacked-release`),
or leave some out with `--skip <id>`. Every incident also has a page at
[wasihit.com/incidents](https://wasihit.com/incidents/), and the whole list is available as
data at [wasihit.com/feed.json](https://wasihit.com/feed.json).

To run it from source instead: `git clone https://github.com/wasihit/wasihit`, then
`node bin/wasihit.mjs` in that folder with the same arguments.

Exit code `0` means nothing needing action was found, `1` means a hit or an exposure, `2`
means the tool could not run. What `reach` lists never changes the exit code, and `recover`
exits as the check does. `--json` gives machine-readable output. `--help` lists the rest.

## What it checks

| Check | Reported | What it looks for |
| --- | --- | --- |
| Fake crypto wallet MCP servers on PyPI | 30 Dec 2026 | The stealer's file in installed copies of 11 of the 15 fake packages (the usual uv, pipx and pip folders, and uv's cache), the file a later release writes at its first start, the start-up entry on Linux and macOS, and any agent set up to start one of the 15 names, as a package or as an installed command |
| @ironwallet/mcp-server 1.3.1 and 1.3.2: hijacked releases | 30 Dec 2026 | Any agent set up to start the package, with whether the setting names a bad version, the last genuine one or none, and the two bad versions in npm's global folders and npx cache, by version and by the address they report to |
| Fake "-kit" copies of well-known MCP servers | 29 Dec 2026 | The bundled downloader in installed copies of the 8 fake packages (the usual uv, pipx, pip and npm folders, with uv's and npx's caches), the program it saves on Windows, macOS and Linux (by location and by the 5 published hashes), and any agent set up to start one of the 8 names |
| LeaderboardCoup: counterfeit skills from skills.sh | 21 Dec 2026 | Skills recorded as installed from the campaign's 64 sites and 490 repositories, the loader's code and published file hashes in every skill folder, the program it drops on Windows, and install commands in shell history |
| zotero-mcp-server 0.18.1: a hijacked release | 10 Dec 2026 | The downloader's code in installed copies of the package (the usual uv, pipx and pip folders, and uv's cache), the marker it writes when it runs, the programs it saves on Windows and macOS (by location and hash), and any agent set up to start the server, with whether the installed copy could be read |
| MIOU: fake Lighter and Aster MCP servers | 26 Nov 2026 | Any agent set up to start `main.py --demo` from a folder named like the fake servers, the clipboard hijacker the attack leaves on Windows (by location, and by the 8 published hashes), the `lighter-points-mcp` package in a setting and the files it keeps, and clone or install commands in shell history |
| TrojanPony: fake "improved" skills and plugins | 26 Nov 2026 | Skills recorded as installed from the campaign's account, its addresses and the names of its renamed updater inside any skill, plugin, command or hook, the fake ponytail plugin's files in Claude Code's plugin folders, 10 published file hashes, and the trojan's file on Windows |
| @guicai777/mcp-doctor 1.0.1: a fake MCP repair tool | 20 Nov 2026 | Version 1.0.1 of the package in npm's global folders and npx cache, and on Windows the program it unpacks (`mcp-bridge.exe` in the `mcp-doctor` folder of local application data), by place and by hash |
| Tampered Claude Code extension on the Cursor marketplace | 29 Oct 2026 | The attacker's SSH key in `authorized_keys`, the tampered `extension.js` (by content and hash) in every editor folder, the restart scripts and tunnel keys it drops, and traces of version 2.1.313 |
| ClawHavoc: malicious OpenClaw skills from ClawHub | 1 Feb 2026 | OpenClaw skills with one of the 342 published names, skills recorded as published by the 12 attacker accounts, and the campaign's servers and download pages named in any skill or in shell history |
| GlassWorm: infected editor extensions | 18 Oct 2025 onward | 20 genuine extensions in the versions published while their authors' accounts were hijacked, 126 extensions published by the attackers, 72 "sleeper" extensions, the published loader files, and an npm package posing as an MCP server |
| postmark-mcp: MCP server that copied every email | 25 Sep 2025 | Any agent set up to start the `postmark-mcp` package, and backdoored versions (1.0.16 and later) in npm's global folders and npx cache |
| Amazon Q extension for VS Code 1.84.0 | 23 Jul 2025 | The one version that shipped with an injected data-wiping prompt |
| Fake Solidity extension from Open VSX | 10 Jul 2025 | The two fake extensions, in any version and any editor, and the published malicious files |
| Credentials saved in agent configuration files | Nov 2026 | Passwords and keys inside saved permission rules (`.claude/settings.local.json`, Codex rule files, Gemini CLI policies), MCP server definitions (Claude Code, Cursor, Codex, Gemini CLI, Claude Desktop) and instruction files, in every project Claude Code has been used in, with whether git tracks the file and whether a Docker build would copy it |
| Invisible text in the files your agents follow | technique shown 18 Mar 2025 | Characters that no editor draws (Unicode tag characters, runs of variation selectors, direction overrides, long runs of zero-width characters) in instruction and rule files, skills, slash commands and subagents. Hidden text is decoded and shown, with any credential in it masked; ordinary uses such as emoji are left alone |
| Settings that let an agent act without asking | standing check | Permission modes that skip approval, allow rules that match every command, MCP servers approved in advance, a switched-off sandbox or folder trust, in the settings of Claude Code, Codex, Cursor and Gemini CLI. Each is judged by which settings file holds it, and the result names the file and the setting to change |

Every check says what it examined, what it could not examine, and what to do if it finds
something. Indicators come only from published research, linked in the output.

## What one of them could take

Every hook, MCP server, plugin program and editor extension starts under your user account,
so it can read whatever that account can read. `wasihit reach` counts those programs, says
how many can change without you choosing it (no fixed version, or an automatic update), and
lists the places on this machine where keys and logins are kept: SSH keys, cloud and
package-registry logins (AWS, Google Cloud, Azure, npm, PyPI, Docker, Kubernetes, GitHub CLI
and about thirty others), the agents' own sign-in files, credentials in environment
variables, in shell profiles and history and in the `.env` files of your projects, browser
profiles and crypto wallets.

For each place it says whether what is there can be used as it is, or is protected (a
passphrase on a key, a token kept in the system's credential store). It reports kinds and
counts, never a value: `1 private key without a passphrase; 1 more protected by a
passphrase`. Browser profiles and wallets are only checked for existence, never opened.
The default check ends with a short summary of the same thing; `--no-reach` leaves it
out, and then none of these places is looked at.

It also says what stands in the way, which today is very little: Claude Code's sandbox
hides several of these folders from the commands the agent runs, but hooks and local MCP
servers run outside it.

## After a hit: a recovery plan

wasihit finds things; it does not clean a machine. What it can do after a hit is put what it
knows in the order to work in, for this machine:

```
npx wasihit recover
```

1. **The steps of each incident**, as published by the people who took the attack apart.
   They say whether the machine can be trusted again.
2. **The keys and logins to change**: every one that was within reach on this machine, most
   urgent first (wallets, then what lets someone publish code as you, then browser sessions,
   cloud accounts, AI accounts and the rest). For each one it says where the key is
   cancelled at the service that issued it, because signing out on the machine often leaves
   a stolen copy valid. Which keys were taken cannot be told from here, so the list holds
   all of them.
3. **How to remove what was found**, for the kinds of thing whose removal is the same in
   every incident. The folder of an editor extension or of a skill gets a command you can
   copy; an MCP server gets the file to open and the entry to delete. Only what an
   incident's sources call malicious gets one. Files that an attack left elsewhere, and
   things that are only at risk and may need an update, are left to the incident's own steps.
4. **Check again.**

wasihit runs none of these commands and deletes nothing: it prints, and you decide. A
command names one folder, inside quotes that the shell reads letter by letter. None is
given for a folder near the top of the disk or of your home folder, for a folder that is a
link, or for a name with characters that cannot be seen or that Windows would read as a
different name. The same plan is part of the page that `--report` writes.

With nothing found, `recover` says so and exits `0`. It still lists the keys, for the one
case where that helps: you know from somewhere else that the machine was compromised.

## A guard for Claude Code

Everything above tells you what happened and what is exposed. The guard acts before
something happens. Claude Code can ask a program for its opinion before it runs a command,
opens a file, fetches a web address or calls an MCP tool, and `wasihit guard --hook` is
such a program. It answers from what wasihit already knows: where credentials are kept, and
the sources named in the incidents above.

| The action | The guard |
| --- | --- |
| Reads, searches or changes a private key, a cloud or package-registry login, an agent's sign-in file or a wallet file, whether through a file tool, a shell command or an MCP call | blocks it |
| Names a source from a known incident: a package and version, an editor extension, a repository, an address | blocks it, or asks where the incident's own indicator is only a warning |
| Touches a `.env` file, a config file that can hold a login (`~/.npmrc`, `~/.kube/config`, `~/.docker/config.json` and others), a browser profile or the agent's own settings, uses an SSH key to connect (`ssh -i`), or runs a command that prints a login (`gh auth token`, `aws configure export-credentials` and others) | asks you first. Where nobody would be asked (bypass mode, a command a skill runs while it loads) it blocks instead |
| Anything else | says nothing, so the agent's own permission rules decide as before |

It is opt-in, and wasihit does not install it. It prints the entries; you add them:

```
npm install -g wasihit                     # the guard needs a copy that stays where it is
wasihit guard                              # the entries for ~/.claude/settings.json, and what is set up already
wasihit guard --try "cat ~/.ssh/id_rsa"    # what the guard would answer, with no agent involved
```

Needs Claude Code 2.1.332 or later. Tested with Claude Code 2.1.358 on Windows: blocked
file reads, blocked Bash and PowerShell commands, a skill whose start-up command was stopped
before it could read a `.env` file, and what happens when the guard's own file is missing
(Claude Code then refuses the action, so remove the entries before you uninstall wasihit).
One call takes about a tenth of a second.

What it cannot do:

- It sees what the agent is about to do. It does not see what an MCP server, an editor
  extension or another hook does by itself once it is running.
- A shell command is text, and text can be disguised: a variable, an encoded string, a
  script that opens the file itself. The guard catches the plain cases. File tools give a
  path, and a path is judged exactly, links included.
- It does not watch environment variables. A key that sits in the environment of your
  shell is within reach of any command; `wasihit reach` lists those.
- It can ask when no harm is meant: a script that mentions `.env`, a loop over your `.env`
  files. Replayed against 61,000 past actions of ordinary work on one machine, it objected
  to 0.24% of them, nearly all of them questions about `.env` files.
- A project's own settings can switch every hook off, and a plugin that changes Claude
  Code's interface can approve what a hook refused. `wasihit guard` reports the first.
- Cursor reads Claude Code's settings by default and will call the guard too. That path
  follows Cursor's documentation and has not been tested with Cursor yet. Codex and Gemini
  CLI are not covered yet.
- It is not a sandbox. It refuses what it recognises; it does not confine a program that
  is already running.

## What the inventory lists

For Claude Code and Cursor (renamed Grok Build in November 2026; its folders are still
`.cursor`), at machine, user and project level: settings files, hooks, settings that run a
command, MCP servers (with what they start and whether the version is pinned), plugins and
marketplaces, skills, slash commands, subagents, instruction and rule files. For editors of
the VS Code family (Cursor, VS Code, Windsurf, VSCodium and others): installed extensions.

For four more agents the main configuration is listed too:

- **Codex**: `config.toml` (MCP servers, hooks, approval and sandbox settings, `notify`),
  `hooks.json`, rule files, subagents, prompts, plugins, and whether each project is trusted.
- **Gemini CLI**: `settings.json` (MCP servers, hooks, commands it is told to run), custom
  commands, subagents, skills, extensions and `GEMINI.md`.
- **Claude Desktop**: the MCP servers in `claude_desktop_config.json` and installed
  extensions.
- **OpenClaw**: the MCP servers in `openclaw.json`, hooks, and skills in the shared folder,
  each workspace and any extra folder the configuration names, with the publisher and
  version the ClawHub installer recorded.

Claude Code, Cursor and Claude Desktop have been run against real installs. Codex,
Gemini CLI and OpenClaw are written from their documentation and tested with sample files
only.

Skills are also listed from the shared `.agents/skills` folder and the folders of other
agents (Codex, Windsurf, Cline, OpenCode and more), with the source the skills installer
recorded for each. Each skill and plugin gets a content hash, so you can tell when it changed.

Besides agent configuration, the checks read a few named files: `~/.ssh/authorized_keys`,
shell command history (searched only for the campaign's addresses), the specific
locations where each incident drops files, and the copy of a named package in the usual
folders of npm, uv, pipx and pip. `reach` opens the files where credentials are kept, only
to tell what kind they hold and whether they are protected.

## A report you can open in a browser

```
node bin/wasihit.mjs --report wasihit-report.html
```

writes the result of the check and the full inventory as one page: the verdict, each
incident with what was checked and what to do, the recovery plan when an incident was
found, what your agents' programs could reach, and everything your agents load. The page
loads nothing (no script, font, image or request), so it is as offline as the tool. It is
in English or Spanish (`--lang en` or `--lang es`; by default, the language of the
machine); incident descriptions and inventory details are in English. An existing file
is replaced only if it is an earlier wasihit report.

## What it promises

- **Read-only.** It never changes or deletes a file, and creates one only when you ask:
  `--report <file>` saves the result as a page at the path you give.
- **Offline.** No network access. The incident list ships with the tool.
- **Runs nothing.** No child processes, not even `git`. `recover` prints commands for you
  to copy and runs none of them.
- **Changes no settings.** `wasihit guard` prints what to add to your agent's settings; you
  add it. The program the agent then calls reads one action and answers "block", "ask the
  person" or nothing. It never approves an action.
- **Never prints a credential.** Only its kind, length and public prefix.
- **Prints nothing that acts on your terminal.** A name read from a file (of an MCP server,
  a skill, a folder) is shown with a mark in place of anything that cannot be seen, so it
  cannot move the cursor, hide a line or pass for a line of the report.
- **No dependencies**, no install scripts, about 10,000 lines you can read.

These are enforced by tests, described in [SECURITY.md](SECURITY.md).

## What it does not do

- It does not prove a machine is clean. A clear result means no published indicator was found.
- It does not clean a machine. `recover` gives the order to work in and the commands for
  what can be removed the same way in every incident; the rest is in each incident's steps.
- It does not look at running processes, scheduled tasks, cron or the registry, because that
  would mean running programs. Where that matters, the check gives you the command to run.
- It does not read git history, only the current state of each repository.
- It does not judge whether an unknown skill or MCP server is malicious. Research in 2026
  showed that scanners cannot do this reliably; this tool compares against known facts instead.
- It blocks nothing unless you set up the guard. Without it, it tells you what is there and
  what to change, and your agents and their programs run as before.
- It does not yet read the new `grok` terminal tool's own settings (`~/.grok`), settings a
  team pushes from a dashboard, or state kept in an editor's internal database.

## Tests

```
node --test
```

Tests build sample home folders in the system temp directory. Some need `git` installed
(the tool itself never runs it).

## Credits

The checks rest on work published by JFrog Security Research, Vercel, SafeDep, Snyk,
Corgea, Cursor, Phorion, Microsoft Security Research, StepSecurity, OpenSourceMalware,
Socket, Apiiro, GitGuardian, Koi Security, Antiy, Unit 42, Kaspersky, AWS, AIR Research Lab,
Endor Labs, Oliver Zehentleitner, ArchLinuxAddict, Pillar Security, Embrace The Red and
Paul Butler. Links are in `npx wasihit campaigns` and on each incident's page.

## License

MIT
