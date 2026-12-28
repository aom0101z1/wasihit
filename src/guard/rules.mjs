// Guard, part 2: the decision. One action in, one answer out: block it, ask the person,
// or say nothing. The guard never answers "allow": an agent treats that as permission
// already given and skips its own question.
//
// Three rules:
//   credential places  the action reads or changes a place where credentials are kept
//   known incidents    the action names a source from an incident in the feed
//   agent settings     the action changes the settings that hold the guard itself
//
// File tools give a path, and a path is judged exactly. A shell command is text, and text
// is searched: that catches the plain cases and can be dodged by someone who tries. The
// printout of `wasihit guard` says so.

import { actionPathKey, agentSettingsFile, displayPath, isEnvFile, judgePath } from './places.mjs';
import { setAside } from './shell.mjs';

const WORSE = { deny: 2, ask: 1 };

// ---------------------------------------------------------------- shell text

/** Characters that can stand right before a path inside a command. */
const LEFT = /[\s/=:(<>|;&,[{@]/;
/** Characters that can be part of a file name. Anything else ends a path. */
const NAME = /[\w.\-~+%$]/;

/**
 * A command as text the guard can search: quotes removed, backslashes turned, the ways
 * of writing the home folder (`~`, $HOME, %USERPROFILE%, $env:USERPROFILE, /c/Users/…)
 * replaced by the folder itself.
 */
export function canonText(text, g) {
  let t = String(text).replace(/["'`^]/g, '').replace(/\\/g, '/');
  const put = (re, dir) => {
    if (dir) t = t.replace(re, () => dir);
  };
  // $NAME, ${NAME}, $env:NAME, ${env:NAME} and %NAME%, but not $NAMEPLUS.
  const v = (name) => new RegExp(`\\$\\{(?:env:)?${name}\\}|\\$(?:env:)?${name}(?![A-Za-z0-9_])|%${name}%`, 'gi');
  put(/%HOMEDRIVE%%HOMEPATH%/gi, g.home);
  put(v('HOME'), g.home);
  put(v('USERPROFILE'), g.home);
  put(v('LOCALAPPDATA'), g.localAppData);
  put(v('APPDATA'), g.appData);
  put(v('XDG_CONFIG_HOME'), g.xdgConfig);
  put(v('CLAUDE_CONFIG_DIR'), g.claudeDir);
  put(v('CODEX_HOME'), g.codexHome);
  if (g.home) t = t.replace(/(^|[\s=:(<>|;&,[{])~(?=\/|$|[\s);|&>,\]}])/g, (_, lead) => `${lead}${g.home}`);
  if (g.platform === 'win32') t = t.replace(/(^|[\s=:(<>|;&,[{])\/(?:mnt\/|cygdrive\/)?([A-Za-z])(?=\/)/g, (_, lead, drive) => `${lead}${drive}:`);
  t = t.replace(/([^:/])\/{2,}/g, '$1/');
  return g.ci ? t.toLowerCase() : t;
}

/**
 * Every place in `text` where `needle` stands as a path. Per occurrence: where it starts,
 * and what follows it inside the same path.
 */
function occurrences(text, needle, { dir, needsLeft }) {
  const out = [];
  let i = -1;
  while ((i = text.indexOf(needle, i + 1)) !== -1) {
    const before = i === 0 ? '' : text[i - 1];
    const after = text[i + needle.length] ?? '';
    if (needsLeft && before !== '' && !LEFT.test(before)) continue;
    if (after === '/') {
      if (!dir) continue;
      const m = /^[^\s);|&<>,\]}]*/.exec(text.slice(i + needle.length + 1));
      out.push({ index: i, rel: m ? m[0].replace(/\/+$/, '') : '' });
    } else if (after === '' || !NAME.test(after)) out.push({ index: i, rel: '' });
  }
  return out;
}

/** One command and nothing else: no pipe, no second command, nothing run inside it, no output sent to a file. */
const single = (command) => !/[<>|;&`\n()]|\btee\b/i.test(command);

/** A command that only shows a file. Everything else may change it. */
function onlyReads(command) {
  return /^\s*(?:cat|type|less|more|head|tail|bat|get-content|gc|jq|grep|rg|findstr|select-string|sls|ls|dir|stat|wc|file)\s/i.test(command) && single(command);
}

/**
 * Commands that print a login without naming the file it is kept in. The first group is
 * what is shown to the person.
 */
const AT = '(?:^|[\\s;&|(=])';
const PRINTS = [
  ['(gh\\s+auth\\s+(?:token|status(?=\\s)[^;&|\\n]*?\\s(?:--show-token|-t)))', 'the GitHub CLI login'],
  ['(aws\\s+configure\\s+(?:export-credentials|get\\s+\\S*(?:secret|token)\\S*))', 'the AWS login'],
  ['(gcloud\\s+auth\\s+(?:application-default\\s+)?print-(?:access|identity)-token)', 'the Google Cloud login'],
  ['(az\\s+account\\s+get-access-token)', 'the Azure login'],
  ['(heroku\\s+auth:token)', 'the Heroku login'],
  ['(fly(?:ctl)?\\s+auth\\s+token)', 'the Fly.io login'],
  ['(kubectl\\s+config\\s+view(?=\\s)[^;&|\\n]*?\\s--raw)', 'the Kubernetes login'],
  ['(git\\s+credential(?:-[\\w-]+)?\\s+(?:fill|get))', 'a login saved for git'],
  ['((?:[\\w.:~/-]*/)?docker-credential-[\\w-]+\\s+get)', 'a login saved for Docker'],
  ['(security\\s+(?:find-generic-password|find-internet-password|dump-keychain))', 'the macOS keychain'],
  ['(secret-tool\\s+(?:lookup|search))', 'the system keyring'],
  ['(keyring\\s+get)', 'the system keyring'],
  ['(op\\s+(?:read|item\\s+get))', 'the 1Password vault'],
  ['(bw\\s+get\\s+(?:password|item|totp|notes))', 'the Bitwarden vault'],
  ['(lpass\\s+show)', 'the LastPass vault'],
].map(([body, what]) => [new RegExp(`${AT}${body}(?![\\w-])`, 'i'), what]);

/**
 * Is the SSH key at `index` being used, not shown? `ssh -i key host` and `ssh-add key`
 * hand the key to a program that connects with it; `cat key` gives it to whoever reads
 * the output. Used keys are for the person to approve, shown keys are blocked.
 */
function keyIsUsed(t, index) {
  // Back to where the path begins: the key may have been found by the end of its path.
  let start = index;
  while (start > 0 && !/[\s;|&<>(=]/.test(t[start - 1])) start -= 1;
  const before = t.slice(0, start);
  if (/(?:^|[\s=(])(?:ssh|scp|sftp)(?:\.exe)?(?=\s)[^;&|\n]*\s-i\s*$/.test(before)) return true;
  const segment = before.slice(Math.max(before.lastIndexOf(';'), before.lastIndexOf('&'), before.lastIndexOf('|'), before.lastIndexOf('\n')) + 1);
  const program = /^\s*(?:sudo\s+)?([\w.-]+)/.exec(segment)?.[1] ?? '';
  return /^(?:ssh-add|ssh-keygen|chmod|chown|icacls)(?:\.exe)?$/.test(program) && !/[<>]|\$\(/.test(segment);
}

/** The guard's objections to a shell command (or to the text of an MCP call), from the places. */
function judgeText(text, action, G) {
  const { g } = G;
  // A path written out in full may use the real name of a folder; `~` and $HOME use the given one.
  const C = G.canonical ? G.canonical() : G;
  const places = C === G ? G.places : [...G.places, ...C.places];
  const hits = [];
  const t = canonText(text, g);
  const shell = action.kind === 'shell';
  const reads = shell && onlyReads(text);
  for (const place of places) {
    const found = [...occurrences(t, place.key, { dir: place.dir, needsLeft: false }), ...(place.tail ? occurrences(t, place.tail, { dir: place.dir, needsLeft: true }) : [])];
    for (const { index, rel } of found) {
      const inside = rel !== '' && place.inside ? place.inside(rel) : null;
      if (inside === 'open') continue;
      if (inside === 'config' && reads) continue;
      const used = shell && place.id === 'ssh' && place.tier === 'deny' && inside === null && rel !== '' && keyIsUsed(t, index);
      hits.push({ tier: inside === 'config' || used ? 'ask' : place.tier, rule: 'credential-place', what: place.name, shown: `${place.shown}${rel ? `/${rel}` : ''}`, place, used });
    }
  }
  // A project's file of keys, by name.
  for (const m of t.matchAll(/(?:^|[\s/=:(<>|;&,[{@])(\.env(?:\.[\w.-]+)?)(?=$|[\s);|&<>,\]}:])/g)) {
    if (isEnvFile(m[1])) hits.push({ tier: 'ask', rule: 'env-file', what: "a project's file of keys", shown: m[1] });
  }
  // The settings that hold the guard: a change asks first, a plain read does not.
  if (action.kind !== 'shell' || !reads) {
    for (const m of t.matchAll(/(?:^|[\s/=:(<>|;&,[{@])((?:\.claude\/settings(?:\.local)?\.json|\.cursor\/hooks\.json))(?=$|[\s);|&<>,\]}:])/g)) {
      hits.push({ tier: 'ask', rule: 'agent-settings', what: agentSettingsFile(m[1], g) ?? 'agent settings', shown: m[1] });
    }
  }
  for (const [re, what] of PRINTS) {
    const m = re.exec(t);
    if (m) hits.push({ tier: 'ask', rule: 'credential-command', what, shown: m[1].replace(/\s+/g, ' ').slice(0, 60) });
  }
  return hits;
}

// ---------------------------------------------------------------- the feed

const HISTORY_FILES = new Set(['consolehost_history.txt', '.bash_history', '.zsh_history', 'fish_history']);
const TIER = { critical: 'deny', warning: 'ask' };
/** Programs that fetch a package and run or install it. */
const LAUNCH =
  /(?:^|[\s;&|(])(?:npx|pnpx|bunx|uvx|pipx|npm\s+(?:i|in|install|add|exec|x)|pnpm\s+(?:i|install|add|dlx|exec)|yarn\s+(?:add|dlx|global\s+add)|bun\s+(?:add|install|x)|uv\s+(?:add|run|tool\s+(?:install|run)|pip\s+install)|pip3?\s+install|(?:python3?|py)\s+-m\s+pip\s+install)(?=\s)/i;

/**
 * What the feed knows, in a form that is quick to look things up in. Only indicators
 * written for text an agent loads or a command line are used: an indicator written for
 * one particular file says nothing about a command.
 * @param {object[]} campaigns
 */
export function compileFeed(campaigns) {
  const F = { needles: [], packages: new Map(), extensions: new Map(), repos: new Map(), owners: new Map(), hosts: new Map(), hostSuffixes: [], repoPatterns: [], commands: [], incidents: campaigns.length };
  const push = (map, key, value) => {
    const k = String(key).toLowerCase();
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(value);
  };
  for (const c of campaigns) {
    const incident = { id: c.id, title: c.title };
    for (const ind of c.indicators ?? []) {
      const tier = TIER[ind.level ?? (ind.type === 'mcp-command' ? 'warning' : 'critical')];
      const base = { incident, label: ind.label };
      if (ind.type === 'content-contains' || (ind.type === 'file-contains' && (ind.paths ?? []).length > 0 && ind.paths.every((p) => HISTORY_FILES.has(String(p).split('/').pop().toLowerCase())))) {
        if (!tier) continue;
        for (const n of ind.needles ?? []) F.needles.push({ ...base, text: String(n).toLowerCase(), tier });
      } else if (ind.type === 'mcp-package') {
        const versions = ind.versions ? new Set(ind.versions) : null;
        const unpinned = TIER[ind.unpinnedLevel ?? ind.level ?? 'critical'];
        for (const p of ind.packages ?? []) push(F.packages, p, { ...base, versions, tier, unpinned });
      } else if (ind.type === 'extension-installed') {
        for (const id of ind.ids ?? []) push(F.extensions, id, { ...base, versions: null, tier });
      } else if (ind.type === 'extension-version') {
        const table = ind.extensions ?? (ind.extensionId ? { [ind.extensionId]: ind.versions ?? [] } : {});
        for (const [id, versions] of Object.entries(table)) push(F.extensions, id, { ...base, versions: new Set(versions), tier });
      } else if (ind.type === 'skill-source') {
        if (!tier) continue;
        for (const r of ind.repos ?? []) push(F.repos, r, { ...base, tier });
        for (const o of ind.owners ?? []) push(F.owners, o, { ...base, tier });
        for (const h of ind.hosts ?? []) push(F.hosts, h, { ...base, tier });
        for (const s of ind.hostSuffixes ?? []) F.hostSuffixes.push({ ...base, suffix: String(s).toLowerCase(), tier });
        for (const r of ind.repoPatterns ?? []) F.repoPatterns.push({ ...base, re: new RegExp(r, 'i'), tier });
      } else if (ind.type === 'mcp-command') {
        if (!tier) continue;
        const lower = (list) => (list ?? []).map((x) => String(x).toLowerCase().replace(/\\/g, '/'));
        if ((ind.contains ?? []).length) F.commands.push({ ...base, contains: lower(ind.contains), all: lower(ind.all), tier });
      }
    }
  }
  return F;
}

/** The guard's objections to a piece of text, from the feed. `shell` adds the rules that only make sense for a command. */
function judgeFeed(text, F, shell) {
  const hits = [];
  const lower = String(text).toLowerCase();
  const slashed = lower.replace(/\\/g, '/');
  const hit = (entry, named, kind) => {
    if (entry.tier) hits.push({ tier: entry.tier, rule: 'known-incident', incident: entry.incident, named, kind: entry.label ?? kind });
  };
  for (const n of F.needles) if (lower.includes(n.text) || slashed.includes(n.text)) hit(n, n.text, 'an indicator from the feed');

  // Sources of skills and plugins: owner/repo pairs and host names.
  for (const chunk of slashed.split(/[^\w.\-/]+/)) {
    if (!chunk.includes('/')) continue;
    const segs = chunk.split('/').filter(Boolean);
    for (let i = 0; i + 1 < segs.length; i += 1) {
      const owner = segs[i];
      const repo = `${owner}/${segs[i + 1].replace(/\.git$/, '')}`;
      for (const e of F.repos.get(repo) ?? []) hit(e, repo, 'a source the campaign used');
      for (const e of F.owners.get(owner) ?? []) hit(e, `${owner}/…`, 'an account the campaign used');
      for (const e of F.repoPatterns) if (e.re.test(repo)) hit(e, repo, "a source that fits the campaign's naming");
    }
  }
  if (F.hosts.size || F.hostSuffixes.length) {
    for (const m of slashed.matchAll(/[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+/g)) {
      for (const e of F.hosts.get(m[0]) ?? []) hit(e, m[0], 'an address the campaign used');
      for (const e of F.hostSuffixes) if (m[0].endsWith(e.suffix)) hit(e, m[0], 'an address the campaign used');
    }
  }
  if (!shell) return hits;

  // A package that is fetched and run, by name and version.
  const launch = LAUNCH.exec(slashed);
  if (launch) {
    for (const [name, entries] of F.packages) {
      let i = launch.index;
      while ((i = slashed.indexOf(name, i + 1)) !== -1) {
        const before = slashed[i - 1] ?? '';
        const rest = slashed.slice(i + name.length);
        if (/[\w.@/-]/.test(before) || /^[\w.-]/.test(rest)) continue;
        const pinned = /^(?:\[[^\]]*\])?(?:@|==\s*)(\d[\w.+-]*)/.exec(rest);
        for (const e of entries) {
          if (e.versions && pinned && !e.versions.has(pinned[1])) continue;
          const tier = e.versions && !pinned ? e.unpinned : e.tier;
          if (tier) hits.push({ tier, rule: 'known-incident', incident: e.incident, named: pinned ? `${name} ${pinned[1]}` : name, kind: e.versions && !pinned ? 'a package the campaign took over, and no version is chosen here' : 'a package from the campaign' });
        }
      }
    }
  }
  // An editor extension installed from the command line.
  if (slashed.includes('--install-extension')) {
    for (const [id, entries] of F.extensions) {
      const i = slashed.indexOf(id);
      if (i === -1 || /[\w.-]/.test(slashed[i - 1] ?? '')) continue;
      const rest = slashed.slice(i + id.length);
      if (/^[\w.-]/.test(rest)) continue;
      const pinned = /^@(\d[\w.+-]*)/.exec(rest);
      for (const e of entries) {
        if (e.versions && (!pinned || !e.versions.has(pinned[1]))) continue;
        hit(e, pinned ? `${id} ${pinned[1]}` : id, 'an extension from the campaign');
      }
    }
  }
  for (const e of F.commands) if (e.contains.some((p) => slashed.includes(p)) && e.all.every((p) => slashed.includes(p))) hit(e, e.contains.find((p) => slashed.includes(p)), 'a program the campaign used');
  return hits;
}

// ---------------------------------------------------------------- the answer

/** How the action is described, for each kind. */
const SAYS = {
  shell: (x) => `this command names ${x}`,
  mcp: (x) => `this MCP call names ${x}`,
  fetch: (x) => `this web address names ${x}`,
  read: (x) => `this reads ${x}`,
  write: (x) => `this changes ${x}`,
  search: (x) => `this searches ${x}`,
};

function reasonFor(hit, action, blocked, unattended) {
  const lead = blocked ? 'Blocked by wasihit guard' : 'wasihit guard';
  const says = SAYS[action.kind] ?? ((x) => `this action names ${x}`);
  // Why a question became a refusal.
  const nobody = blocked && hit.tier === 'ask' && unattended ? ` Nobody is asked here (${unattended}), so it is blocked.` : '';
  if (hit.rule === 'known-incident') {
    const tail = !blocked
      ? ' Allow it only if you know why it is there.'
      : nobody || (action.kind === 'shell' ? ' To look for that text on this machine, use a search tool, not a shell command.' : '');
    return `${lead}: ${says(hit.named)} (${hit.kind}). Incident: ${hit.incident.title}. Details: wasihit.com/incidents/${hit.incident.id}/.${tail}`;
  }
  const subject = hit.runsIn ? `this command runs inside ${hit.shown}` : says(hit.shown);
  if (hit.rule === 'agent-settings') {
    return `${lead}: ${subject} (${hit.what}), the file that decides what the agent may do, this guard included.${blocked ? nobody : ' Allow it only if you asked for this change.'}`;
  }
  if (hit.rule === 'credential-command') {
    return `${lead}: ${action.kind === 'shell' ? 'this command prints' : 'this MCP call names a command that prints'} ${hit.what} (${hit.shown}).${blocked ? nobody : ' Allow it only if you asked for this.'}`;
  }
  if (hit.rule === 'env-file') return `${lead}: ${subject}, ${hit.what}.${blocked ? nobody : ' Allow it only if you asked for this.'}`;
  if (hit.used) return `${lead}: this command uses the private key ${hit.shown}.${blocked ? nobody : ' Allow it only if you asked for this connection.'}`;
  if (hit.tier === 'deny') {
    return `${lead}: ${subject}, which belongs to "${hit.what}", a place where credentials are kept. An agent has no need for it. If you do, do this step yourself, outside the agent.`;
  }
  return `${lead}: ${subject}, which belongs to "${hit.what}" and can hold a login.${blocked ? nobody : ' Allow it only if you asked for this.'}`;
}

/**
 * @param {{kind:'shell'|'read'|'write'|'search'|'fetch'|'mcp', command?:string, paths?:string[], url?:string, text?:string,
 *          cwd?:string, unattended?:string|null}} action  `unattended` says why nobody would be asked, when that is so.
 * @param {{g:object, places:import('./places.mjs').Place[], feed:()=>object, real?:(p:string)=>string|null,
 *          canonical?:()=>{g:object, places:import('./places.mjs').Place[]}}} G
 *        `real` says where a path really leads; `canonical` gives the same machine with its own
 *        folders under their real names (the same object when nothing differs).
 * @returns {{decision:'deny'|'ask'|null, rule?:string, reason?:string}}
 */
export function decide(action, G) {
  const { g, places } = G;
  const hits = [];
  const write = action.kind === 'write';
  // An agent that does not say where it is working can still be judged on a file's name.
  const cwd = action.cwd ?? (g.platform === 'win32' ? 'C:/' : '/');
  const C = G.canonical ? G.canonical() : G;
  const machines = C === G ? [G] : [G, C];

  for (const p of action.paths ?? []) {
    // The path as given, and the same file under its real name when the path goes through a link.
    const real = G.real ? G.real(p) : null;
    const seen = new Set();
    for (const candidate of real ? [p, real] : [p]) {
      for (const [m, M] of machines.entries()) {
        const key = actionPathKey(candidate, M.g, cwd);
        // (The same path is judged once per set of folder names, not once in all.)
        if (!key || seen.has(`${m} ${key}`)) continue;
        seen.add(`${m} ${key}`);
        const hit = judgePath(key, M.places, M.g);
        if (!hit || (hit.writeOnly && !write)) continue;
        hits.push({ ...hit, shown: displayPath(actionPathKey(candidate, M.g, cwd, true), M.g) });
      }
    }
  }

  const texts = [];
  // What a search looks for and what is only listed are text and names, not files that are opened.
  if (action.kind === 'shell' && action.command) texts.push(setAside(action.command));
  if (action.kind === 'mcp' && action.text) texts.push(action.text);
  for (const text of texts) hits.push(...judgeText(text, action, G));

  if (action.kind === 'shell' && action.cwd) {
    // A command run from inside a guarded folder does not have to name it.
    for (const M of machines) {
      const cwdKey = actionPathKey(action.cwd, M.g, null);
      const hit = cwdKey ? judgePath(cwdKey, M.places, M.g) : null;
      if (hit && hit.rule === 'credential-place' && !hit.writeOnly) hits.push({ ...hit, shown: displayPath(actionPathKey(action.cwd, M.g, null, true), M.g), runsIn: true });
    }
  }

  if (action.kind === 'shell' || action.kind === 'mcp' || action.kind === 'fetch') {
    const text = action.kind === 'fetch' ? action.url : texts[0];
    if (text) hits.push(...judgeFeed(text, G.feed(), action.kind === 'shell'));
  }

  if (hits.length === 0) return { decision: null };
  let worst = hits[0];
  for (const h of hits) if (WORSE[h.tier] > WORSE[worst.tier]) worst = h;
  const unattended = action.unattended ?? null;
  const decision = worst.tier === 'ask' && unattended ? 'deny' : worst.tier;
  return { decision, rule: worst.rule, reason: reasonFor(worst, action, decision === 'deny', unattended) };
}
