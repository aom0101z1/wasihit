# The incident feed

Each file in `campaigns/` describes one published incident as data. Adding an incident means
adding a file: no code changes, as long as the existing indicator types are enough.

Rules for a campaign file:

- Every indicator must come from published research, and `sources` must link to it (https only).
- Never contact attacker infrastructure or download samples to build a file. Use advisories.
- A name alone proves little. Use `critical` for a name only when it is distinctive (a
  random suffix, a deliberate misspelling); use `warning` for ordinary names.
- If a report gives no version for an attacker-published extension, say so in `limits`.
- `short` is one sentence (at most 200 characters) saying what happened, for lists and for
  the incident's page on wasihit.com. `summary` is the full account.
- `meaning` says, in plain words, what finding this indicator tells the user.
- `limits` says what the check cannot see. `remediation` says what to do, most urgent first.
- `level`: `critical` (the attack ran or its payload is present), `warning` (exposed), `note`.

Indicator types (see `src/checks/engine.mjs`):

- `extension-version`: named versions of an editor extension (`extensionId` + `versions`, or
  an `extensions` map of id to versions). `extension-installed`: an extension that is
  malicious in every version (`ids`). Both take `editors` to limit the match.
- `skill-name` (`names`, with `agents` to limit it), `skill-source` (`repos`, `owners`,
  `hosts`: what the installer recorded), `content-contains` and `file-sha256` (text and
  hashes inside installed items).
- `mcp-package`: an MCP server started from a named package (`packages`, optional
  `versions`, `unpinnedLevel`). `mcp-command`: an MCP server recognised by the program
  it starts (`commands`: program names; `contains`: parts of the command line), for
  servers that are installed first and started by name. `all` lists parts that must be
  there as well. A server is reported by the first such indicator that matches it, so put
  the stronger rule first. With `unlessRead` (the id of an
  earlier `file-contains` indicator that reads the installed copy) it stays quiet when that
  indicator found a copy to read, and adds `readNote` as a note instead. `package-version`: named versions
  of a package in a folder.
- `path-exists`, `file-contains`, `path-sha256`: files at known locations.

Optional fields: `platforms` (limit an indicator to `win32`, `darwin` or `linux`), `covers`
(how the report describes what was examined), `unless` and `showMatch` for `file-contains`.
Paths may use `~`, `%APPDATA%`, `%LOCALAPPDATA%`, `%TEMP%`, `%PROGRAMDATA%` and `*`.

`node --test` validates every file and runs each campaign against sample machines.

When an incident is added, set "listDate" in `package.json` to that day: it is the date the
program shows when it says how old its list is, and a test fails if it is before the newest
incident.
