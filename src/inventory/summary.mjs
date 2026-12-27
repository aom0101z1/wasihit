// Counts drawn from the inventory that more than one report shows, kept in one place so
// that the terminal, the page and the reach list never disagree about a number.

const OFF = ['untrusted-project', 'disabled', 'pending-removal'];

/**
 * The programs that start under the user's account because an agent or an editor loads
 * them, and how many of those can change without the user choosing it.
 *
 * A program "can change" when it is not pinned to a version, when its marketplace keeps
 * it up to date by itself, or when it belongs to a plugin of which either is true.
 *
 * @param {import('./model.mjs').Inventory} inv
 * @returns {{total:number, parts:{one:string, many:string, n:number}[], floating:number, skills:number}}
 */
export function countRunners(inv) {
  const on = inv.items.filter((i) => i.enabled !== false && !OFF.some((f) => i.flags.includes(f)));
  const runs = (i) => i.flags.includes('runs-code');
  const floatingPlugins = new Set(inv.items.filter((i) => i.kind === 'plugin' && (i.pin === 'none' || i.flags.includes('auto-update'))).map((i) => i.name));
  const floats = (i) => i.pin === 'none' || i.flags.includes('auto-update') || (i.via !== undefined && floatingPlugins.has(i.via));
  const named = ['mcp-server', 'hook', 'exec-setting', 'extension'];
  const groups = [
    ['MCP server', 'MCP servers', on.filter((i) => i.kind === 'mcp-server' && runs(i))],
    ['hook', 'hooks', on.filter((i) => i.kind === 'hook' && runs(i))],
    ['setting that runs a command', 'settings that run a command', on.filter((i) => i.kind === 'exec-setting' && runs(i))],
    // An extension with a program of its own. Themes and grammars have none.
    ['editor extension', 'editor extensions', on.filter((i) => i.kind === 'extension' && Boolean(i.details?.main))],
    // Executables, language servers and monitors that plugins bring, workflow scripts, commands with a shell line.
    ['plugin or workflow program', 'plugin and workflow programs', on.filter((i) => runs(i) && !named.includes(i.kind))],
  ];
  const all = groups.flatMap((g) => g[2]);
  return {
    total: all.length,
    parts: groups.filter((g) => g[2].length).map(([one, many, items]) => ({ one, many, n: items.length })),
    floating: all.filter(floats).length,
    // Not started by themselves, but there for an agent to run.
    skills: on.filter((i) => i.kind === 'skill' && (i.flags.includes('has-scripts') || i.flags.includes('has-binaries'))).length,
  };
}
