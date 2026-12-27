# wasihit

**Was I hit?** A read-only, offline check of your machine against known attacks on AI coding
agents, plus a list of everything those agents load.

> Version 0.1.1, published on npm as [`wasihit`](https://www.npmjs.com/package/wasihit). Website: [wasihit.com](https://wasihit.com). Developed on Windows with Node 22; the tests also
> pass on Linux and macOS (GitHub Actions, Node 20 and 22). It has not yet been run on a Mac
> or Linux machine that has coding agents installed.

Coding agents load a lot that nobody reviews: skills, plugins, hooks, MCP servers, rule
files, editor extensions. In 2026 each of those was used to attack developers. When the
next incident is reported, the question is always the same: *was I hit?* This tool answers
it in a few seconds, without sending anything anywhere.

## Run it

Needs Node.js 20 or newer. Nothing to install.

```
npx wasihit            # check this machine against known incidents
npx wasihit scan       # list everything your coding agents load
npx wasihit campaigns  # the incidents this version knows, with sources
```

To run it from source instead: `git clone https://github.com/wasihit/wasihit`, then
`node bin/wasihit.mjs` in that folder with the same arguments.

Exit code `0` means nothing needing action was found, `1` means a hit or an exposure, `2`
means the tool could not run. `--json` gives machine-readable output. `--help` lists the rest.

## What it checks

| Check | Reported | What it looks for |
| --- | --- | --- |
| LeaderboardCoup: counterfeit skills from skills.sh | 21 Dec 2026 | Skills recorded as installed from the campaign's 64 sites and 490 repositories, the loader's code and published file hashes in every skill folder, the program it drops on Windows, and install commands in shell history |
| Tampered Claude Code extension on the Cursor marketplace | 29 Oct 2026 | The attacker's SSH key in `authorized_keys`, the tampered `extension.js` (by content and hash) in every editor folder, the restart scripts and tunnel keys it drops, and traces of version 2.1.313 |
| ClawHavoc: malicious OpenClaw skills from ClawHub | 1 Feb 2026 | OpenClaw skills with one of the 342 published names, skills recorded as published by the 12 attacker accounts, and the campaign's servers and download pages named in any skill or in shell history |
| GlassWorm: infected editor extensions | 18 Oct 2025 onward | 20 genuine extensions in the versions published while their authors' accounts were hijacked, 126 extensions published by the attackers, 72 "sleeper" extensions, the published loader files, and an npm package posing as an MCP server |
| postmark-mcp: MCP server that copied every email | 25 Sep 2025 | Any agent set up to start the `postmark-mcp` package, and backdoored versions (1.0.16 and later) in npm's global folders and npx cache |
| Amazon Q extension for VS Code 1.84.0 | 23 Jul 2025 | The one version that shipped with an injected data-wiping prompt |
| Fake Solidity extension from Open VSX | 10 Jul 2025 | The two fake extensions, in any version and any editor, and the published malicious files |
| Credentials saved in agent configuration files | Nov 2026 | Passwords and keys inside saved permission rules (`.claude/settings.local.json`, Codex rule files, Gemini CLI policies), MCP server definitions (Claude Code, Cursor, Codex, Gemini CLI, Claude Desktop) and instruction files, in every project Claude Code has been used in, with whether git tracks the file and whether a Docker build would copy it |

Every check says what it examined, what it could not examine, and what to do if it finds
something. Indicators come only from published research, linked in the output.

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
shell command history (searched only for the campaign's addresses), and the specific
locations where each incident drops files.

## A report you can open in a browser

```
node bin/wasihit.mjs --report wasihit-report.html
```

writes the result of the check and the full inventory as one page: the verdict, each
incident with what was checked and what to do, and everything your agents load. The page
loads nothing (no script, font, image or request), so it is as offline as the tool. It is
in English or Spanish (`--lang en` or `--lang es`; by default, the language of the
machine); incident descriptions and inventory details are in English. An existing file
is replaced only if it is an earlier wasihit report.

## What it promises

- **Read-only.** It never changes or deletes a file, and creates one only when you ask:
  `--report <file>` saves the result as a page at the path you give.
- **Offline.** No network access. The incident list ships with the tool.
- **Runs nothing.** No child processes, not even `git`.
- **Never prints a credential.** Only its kind, length and public prefix.
- **No dependencies**, no install scripts, about 5,800 lines you can read.

These are enforced by tests, described in [SECURITY.md](SECURITY.md).

## What it does not do

- It does not prove a machine is clean. A clear result means no published indicator was found.
- It does not look at running processes, scheduled tasks, cron or the registry, because that
  would mean running programs. Where that matters, the check gives you the command to run.
- It does not read git history, only the current state of each repository.
- It does not judge whether an unknown skill or MCP server is malicious. Research in 2026
  showed that scanners cannot do this reliably; this tool compares against known facts instead.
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
Socket, Apiiro and GitGuardian. Links are in
`node bin/wasihit.mjs campaigns`.

## License

MIT
