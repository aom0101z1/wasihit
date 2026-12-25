# The incident feed

Each file in `campaigns/` describes one published incident as data. Adding an incident means
adding a file: no code changes, as long as the existing indicator types are enough.

Rules for a campaign file:

- Every indicator must come from published research, and `sources` must link to it (https only).
- Never contact attacker infrastructure or download samples to build a file. Use advisories.
- `meaning` says, in plain words, what finding this indicator tells the user.
- `limits` says what the check cannot see. `remediation` says what to do, most urgent first.
- `level`: `critical` (the attack ran or its payload is present), `warning` (exposed), `note`.

Indicator types (see `src/checks/engine.mjs`): `extension-version`, `path-exists`,
`file-contains`, `path-sha256`, `content-contains`, `file-sha256`, `skill-source`.
Optional fields: `platforms` (limit an indicator to `win32`, `darwin` or `linux`), `covers`
(how the report describes what was examined), `unless` and `showMatch` for `file-contains`.
Paths may use `~`, `%APPDATA%`, `%LOCALAPPDATA%`, `%TEMP%`, `%PROGRAMDATA%` and `*`.

`node --test` validates every file and runs each campaign against sample machines.
