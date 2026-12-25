# Security

## What this tool promises

- **It only reads.** No file is created, changed or deleted, on any path.
- **It stays on your machine.** No network access of any kind. The incident list ships inside the package.
- **It runs nothing.** No child process, not even `git`: git state is read from `.git/index` and the ignore files.
- **It never prints a credential.** A finding shows the kind, the length and, where the format has one, the public prefix (`ghp_`, `sk-ant-`).
- **It has no dependencies** and no install scripts.

These are enforced by `tests/guarantees.test.mjs`, which fails if the source imports anything
beyond six built-in modules, calls a file function that is not on a read-only list, or gains
a way to start a program or reach the network. `tests/cli.test.mjs` runs every command
against a sample home folder and checks that no file changed and no credential was printed.

## What a result means

A clear result means none of the published indicators were found in the places this tool can
read. It is not proof that a machine is clean. Each check lists what it could not examine.

## Reporting a problem

If you find a way to make this tool write, connect, execute, print a credential, or report
"clear" on a machine that shows a published indicator, please report it privately to the
maintainers before publishing details. A contact address will be added here when the
project has a public home.
