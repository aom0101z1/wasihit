// Commands a person can copy to remove something wasihit found.
//
// wasihit prints them and stops there: it deletes nothing and starts no program. Because a
// person will paste these lines into a terminal, the rules are strict. A path is always
// written inside quotes that the shell reads letter by letter. A path with characters that
// cannot be seen, or that a shell could read as anything but a name, gets no command at
// all: the plan then says to delete it by hand. And a folder near the top of the disk or
// of the home folder is never given a command, whatever it is.
//
// Both commands remove a link as a link. Tried with Windows PowerShell 5.1 on Windows 11:
// Remove-Item -Recurse -Force on a folder that holds a junction removes the junction and
// leaves what it points to. rm -rf does the same with a symbolic link.

import path from 'node:path';

/** Control characters, invisible formatting characters, line separators and code points with no meaning. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}]/u;

/** PowerShell reads these four as it reads the apostrophe. Inside single quotes each is written twice. */
const PS_QUOTES = /['\u2018\u2019\u201A\u201B]/g;

/** A name inside single quotes for PowerShell. */
export function psQuote(s) {
  return `'${String(s).replace(PS_QUOTES, '$&$&')}'`;
}

/** A name inside single quotes for sh, bash and zsh. An apostrophe closes the quotes, is written escaped, and opens them again. */
export function shQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

/**
 * Names that Windows reads as something else: it drops dots and spaces at the end of a
 * name, keeps a few names for devices, and reads a colon as the start of a stream inside
 * a file. A command for such a name could reach a different folder than the one found.
 */
const WINDOWS_ODD_NAME = /[. ]$|[<>:"|?*]|^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i;

/** True when a relative path leads out of the folder it is relative to. */
const climbs = (rel) => rel === '..' || /^\.\.[\\/]/.test(rel);

/** The path functions of the system the commands are for, which in a test is not always the one running. */
const pathOf = (env) => (env.platform === 'win32' ? path.win32 : path.posix);

/** The parts of a path below its root. */
function segments(P, p) {
  return p
    .slice(P.parse(p).root.length)
    .split(/[\\/]+/)
    .filter(Boolean);
}

/**
 * How `target` is written from the home folder, or null when it is not inside it.
 * @returns {string|null}
 */
function fromHome(P, env, target) {
  const rel = P.relative(env.home, target);
  if (!rel || climbs(rel) || P.isAbsolute(rel)) return null;
  return rel;
}

/**
 * The command that deletes one folder (or file) and everything in it, for the shell people
 * use on this platform: PowerShell on Windows, sh, bash or zsh elsewhere.
 *
 * Inside the home folder the path is written from the home folder's variable, so that the
 * printed plan can be shared without the user name in it. On Windows that is
 * $env:USERPROFILE, the variable this program reads its home folder from; $HOME is built
 * from other variables in Windows PowerShell and can name a network drive. When another
 * home folder is being examined (--home), the path is written in full, because the
 * variable then means a different folder.
 *
 * @param {string} target  an absolute path
 * @param {{platform:string, home:string, sandboxed?:boolean}} env
 * @returns {string|null}  null when no command should be given for this path
 */
export function deleteCommand(target, env) {
  const P = pathOf(env);
  if (typeof target !== 'string' || target === '' || !P.isAbsolute(target)) return null;
  if (UNSEEN.test(target)) return null;
  // fish reads a backslash inside single quotes as an escape, so on these systems a name with one gets no command.
  if (P === path.posix && target.includes('\\')) return null;
  const full = P.normalize(target).replace(/[\\/]+$/, '');
  const parts = segments(P, full);
  if (P === path.win32 && parts.some((name) => WINDOWS_ODD_NAME.test(name))) return null;
  const rel = fromHome(P, env, full);
  // Never the home folder, something that holds it, or the two levels of folders right under it; never the top two levels of a disk.
  if (rel !== null) {
    if (rel.split(/[\\/]+/).filter(Boolean).length < 3) return null;
  } else {
    if (parts.length < 3) return null;
    const home = P.normalize(env.home).replace(/[\\/]+$/, '');
    const inside = P.relative(full, home);
    if (inside === '' || (!climbs(inside) && !P.isAbsolute(inside))) return null;
  }
  const short = rel !== null && !env.sandboxed;
  if (P === path.win32) {
    return short ? `Remove-Item -LiteralPath (Join-Path $env:USERPROFILE ${psQuote(rel)}) -Recurse -Force` : `Remove-Item -LiteralPath ${psQuote(full)} -Recurse -Force`;
  }
  return short ? `rm -rf -- "$HOME"/${shQuote(rel)}` : `rm -rf -- ${shQuote(full)}`;
}

/** What the shell the commands are written for is called, for the line that introduces them. */
export function shellName(env) {
  return env.platform === 'win32' ? 'PowerShell' : 'a terminal (sh, bash or zsh)';
}

/**
 * The command-line program of each editor whose "--uninstall-extension" was inherited from
 * VS Code. Tried with VS Code 1.142 on Windows: with the extension's folder already
 * deleted, the command takes the entry off the editor's list and runs nothing.
 */
const EDITOR_COMMANDS = { vscode: 'code', 'vscode-insiders': 'code-insiders', cursor: 'cursor', windsurf: 'windsurf', vscodium: 'codium' };

/** publisher.name, in the letters an extension identifier may have. Anything else is not put on a command line. */
const EXTENSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]*\.[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The command that takes an extension off an editor's list of installed extensions.
 * @param {string} editor  an editor id from the inventory
 * @param {string} id      publisher.name
 * @returns {string|null}  null for an editor whose command is not known, or an identifier that is not plain
 */
export function uninstallCommand(editor, id) {
  const cli = typeof editor === 'string' && Object.hasOwn(EDITOR_COMMANDS, editor) ? EDITOR_COMMANDS[editor] : null;
  return cli && typeof id === 'string' && EXTENSION_ID.test(id) ? `${cli} --uninstall-extension ${id}` : null;
}
