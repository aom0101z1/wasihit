# Security

## What this tool promises

- **It only reads**, with one exception you control: `--report <file>` writes a single HTML page at the path you give. Without that option no file is created, changed or deleted. With it, that file is the only one written: no folders, no temporary files, and an existing file is replaced only if it is an earlier wasihit report.
- **The report page loads nothing.** No script, font, image or request; a Content-Security-Policy in the page tells the browser to refuse them.
- **It stays on your machine.** No network access of any kind. The incident list ships inside the package.
- **It runs nothing.** No child process, not even `git`: git state is read from `.git/index` and the ignore files.
- **It never prints a credential.** A finding shows the kind, the length and, where the format has one, the public prefix (`ghp_`, `sk-ant-`). Text that was hidden in a file with invisible characters is shown decoded, with any credential in it masked the same way.
- **`reach` opens the files where credentials are kept only to count them.** It tells what kind each file holds and whether it is protected (a passphrase on a key, a token moved to the system's credential store), and keeps nothing else: no value, no part of one, no hash. Browser profiles and wallet folders are only checked for existence. `--no-reach` keeps the default check away from all of these places.
- **It has no dependencies** and no install scripts.

These are enforced by `tests/guarantees.test.mjs`, which fails if the source imports anything
beyond six built-in modules, calls a file function that is not on a read-only list, or gains
a way to start a program or reach the network. The single write call lives in
`src/util/write.mjs`; the tests fail if a second one appears, or if anything other than
the command line's `--report` branch uses it. `tests/cli.test.mjs` runs every command
against a sample home folder and checks that no file changed and no credential was printed.
`tests/reach.test.mjs` fills a sample home with made-up credentials in every place `reach`
knows and checks that none of them appears in the terminal output, the JSON or the report page.

## What is not in the package

The website (`docs/`) is generated from the same incident files by `scripts/build-site.mjs`.
That script writes files, but only under `docs/`, and it is not part of what npm installs:
the package holds `bin`, `src`, `feed` and three text files. `tests/site.test.mjs` checks
that, and that every published page carries no script, loads nothing, and shows published
indicators as text, never as links.

## What a result means

A clear result means none of the published indicators were found in the places this tool can
read. It is not proof that a machine is clean. Each check lists what it could not examine.

## Reporting a problem

If you find a way to make this tool write, connect, execute, print a credential, or report
"clear" on a machine that shows a published indicator, please report it privately to the
maintainers before publishing details. Until a private channel is listed here, open an
issue at github.com/wasihit/wasihit that says only that you have a security report, without
the details, and a maintainer will arrange a private way to send them.
