# Security

## What this tool promises

- **It only reads**, with one exception you control: `--report <file>` writes a single HTML page at the path you give. Without that option no file is created, changed or deleted. With it, that file is the only one written: no folders, no temporary files, and an existing file is replaced only if it is an earlier wasihit report.
- **The report page loads nothing.** No script, font, image or request; a Content-Security-Policy in the page tells the browser to refuse them.
- **It stays on your machine.** No network access of any kind. The incident list ships inside the package.
- **It runs nothing.** No child process, not even `git`: git state is read from `.git/index` and the ignore files.
- **It never prints a credential.** A finding shows the kind, the length and, where the format has one, the public prefix (`ghp_`, `sk-ant-`). Text that was hidden in a file with invisible characters is shown decoded, with any credential in it masked the same way.
- **`reach` opens the files where credentials are kept only to count them.** It tells what kind each file holds and whether it is protected (a passphrase on a key, a token moved to the system's credential store), and keeps nothing else: no value, no part of one, no hash. Browser profiles and wallet folders are only checked for existence. `--no-reach` keeps the default check away from all of these places.
- **The guard is yours to set up, and it never says yes.** `wasihit guard` prints the entries for your agent's settings and changes nothing. `wasihit guard --hook`, which the agent then calls before it acts, reads one action from standard input and writes one answer: block it, ask the person, or no answer at all. It never approves an action, so it cannot be used to get past the agent's own questions. It reads its own incident list and asks the file system where a named path really leads; it does not open the file the action is about. What it cannot read, it blocks.
- **`recover` prints, and you decide.** It deletes nothing and runs nothing. Each command it prints names one folder, inside quotes that the shell reads letter by letter. None is printed for a folder near the top of the disk or of the home folder, for a folder that is a link, for a path with characters that cannot be seen, or for a name that Windows would read as a different one, and an extension's identifier is put on a command line only if it is made of plain letters. Only what an incident's sources call malicious gets a command.
- **What it prints cannot act on your terminal.** Names read from files are shown with a mark in place of control characters and of the characters that reverse the direction of text. The only escape codes written are the tool's own colours, and a name cannot produce those either.
- **It has no dependencies** and no install scripts.

These are enforced by `tests/guarantees.test.mjs`, which fails if the source imports anything
beyond six built-in modules, calls a file function that is not on a read-only list, or gains
a way to start a program or reach the network. The single write call lives in
`src/util/write.mjs`; the tests fail if a second one appears, or if anything other than
the command line's `--report` branch uses it. `tests/cli.test.mjs` runs every command
against a sample home folder and checks that no file changed and no credential was printed.
`tests/reach.test.mjs` fills a sample home with made-up credentials in every place `reach`
knows and checks that none of them appears in the terminal output, the JSON or the report page.
`tests/guard.test.mjs` runs the guard against a few hundred actions on a made-up Windows
machine and a made-up Linux one, checks that its answer is never an approval, and that the
entries it prints are exactly the ones it describes.
`tests/recover.test.mjs` pastes every kind of printed command into a real shell, for folders
whose names would do harm if a shell read them as anything but names, and checks that
exactly that folder is gone and that a link inside it still leads to an untouched folder.
`tests/cli.test.mjs` gives an MCP server a name made of escape sequences and checks that
none of them reaches the terminal, the JSON text or the report page.

## What is not in the package

The website (`docs/`) is generated from the same incident files by `scripts/build-site.mjs`.
That script writes files, but only under `docs/`, and it is not part of what npm installs:
the package holds `bin`, `src`, `feed` and three text files. `tests/site.test.mjs` checks
that, and that every published page carries no script, loads nothing, and shows published
indicators as text, never as links.

The pages name one picture, `docs/og.png`, for the preview that a chat app or a social site
draws next to a link. No page loads it: the site that draws the preview fetches it. It is a
screenshot of `scripts/share-image.html`, which loads nothing either.

The drawings on the pages are lines written into each page from `scripts/site-icons.mjs`.
A page shows a drawing by its name within that same page, so a drawing loads nothing, and
the tests check that no reference leads anywhere else.

## What a result means

A clear result means none of the published indicators were found in the places this tool can
read. It is not proof that a machine is clean. Each check lists what it could not examine.

## Reporting a problem

If you find a way to make this tool write, connect, execute, print a credential, report
"clear" on a machine that shows a published indicator, make the guard approve an action,
print a command that deletes anything but the folder it names, or send a control sequence
to a terminal, please report it privately to the
maintainers before publishing details. On github.com/wasihit/wasihit, open the Security tab
and choose "Report a vulnerability", or go straight to
github.com/wasihit/wasihit/security/advisories/new. Only the maintainers can read what you
send there. If that does not work for you, open an issue that says only that you have a
security report, without the details, and a maintainer will arrange a private way to send
them.
