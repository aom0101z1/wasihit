// Builds the pages of wasihit.com that follow from the feed: one page per incident, one per
// standing check, the list of all of them, feed.json, the sitemap, and the cards on the
// home page. Nothing here is written by hand twice: change the feed, run this, commit.
// It also gives every page the drawings that page uses (scripts/site-icons.mjs), so a
// drawing is defined in one place.
//
//   node scripts/build-site.mjs          write the pages into docs/
//   node scripts/build-site.mjs --check  write nothing; exit 1 if docs/ is out of date
//
// This script is not part of the published package (see "files" in package.json). It is
// the only place in the repository, apart from src/util/write.mjs, that writes a file, and
// it writes only under docs/.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILT_IN, newestFirst } from '../src/checks/index.mjs';
import { EDITORS } from '../src/inventory/editors.mjs';
import { validateCampaign } from '../src/feed.mjs';
import { icon, iconSprite } from './site-icons.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://wasihit.com';
const REPO = 'https://github.com/wasihit/wasihit';
const RAW = 'https://raw.githubusercontent.com/wasihit/wasihit/main';

/** The home page keeps its hand-written text; only what sits between these two lines is generated. */
export const BLOCK_START = '<!-- generated:checks (node scripts/build-site.mjs) -->';
export const BLOCK_END = '<!-- /generated:checks -->';

/** And between these two: the definitions of the drawings the home page uses. */
export const ICONS_START = '<!-- generated:icons (node scripts/build-site.mjs) -->';
export const ICONS_END = '<!-- /generated:icons -->';

/** And between these two: the picture of a terminal at the top of the home page. */
export const HERO_START = '<!-- generated:hero (node scripts/build-site.mjs) -->';
export const HERO_END = '<!-- /generated:hero -->';

/** How many of the newest incidents that picture names before it folds the rest into one line. */
export const HERO_INCIDENTS = 5;

/** Folders under docs/ that hold nothing but generated pages. A file there that this script did not produce is stale. */
export const GENERATED_DIRS = ['incidents', 'checks'];

/**
 * The picture that chat apps and social sites show next to a link to any page of the site:
 * docs/og.png, a screenshot of scripts/share-image.html. This script does not make it. The
 * pages only name it, and nothing on a page loads it.
 */
export const SHARE_IMAGE = {
  file: 'og.png',
  width: 1200,
  height: 630,
  alt: 'wasihit. A new attack on AI coding agents was just reported. Was I hit? One command: npx wasihit. Read-only, offline, free and open source.',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-12-21" → "21 December 2026"; "2026-11" → "November 2026". */
export function longDate(d) {
  const [y, m, day] = d.split('-');
  return `${day ? `${Number(day)} ` : ''}${MONTHS[Number(m) - 1]} ${y}`;
}

// ---------------------------------------------------------------------------------
// What an indicator looks for, in a sentence, with the published values that fit a page.

const KIND_WORDS = { skill: 'skills', command: 'commands', subagent: 'subagents', instructions: 'instruction files', extension: 'editor extensions', plugin: 'plugins', 'mcp-server': 'MCP servers' };
const kindsList = (kinds) => {
  const words = (kinds ?? ['item']).map((k) => KIND_WORDS[k] ?? `${k}s`);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0];
};
const editorsList = (ids) => (ids ? ` in ${ids.map((id) => EDITORS.find((e) => e.id === id)?.name ?? id).join(', ')}` : ', in any editor of the VS Code family');
const PLATFORMS = { win32: 'Windows', darwin: 'macOS', linux: 'Linux and WSL' };
const LEVELS = { critical: ['hit', 'Sign of a hit'], warning: ['exposed', 'Sign of exposure'], note: ['note', 'Worth knowing'] };

/** How many published values are shown in full before the page points to the feed file instead. */
const SHOW_ALL = 12;
const SHOW_SOME = 6;

/**
 * @returns {{label:string, values:string[], noun:[string,string], places?:string[]}} `values`
 *          are published indicator values, shown as text and never as links: some of them
 *          are addresses of attacker infrastructure. `places` are the file locations
 *          compared, where the label does not already say.
 */
export function describeIndicator(ind) {
  const versions = (v) => `${v.length === 1 ? 'version' : 'versions'} ${v.join(', ')}`;
  switch (ind.type) {
    case 'extension-version':
      if (ind.extensions) {
        const entries = Object.entries(ind.extensions);
        return {
          label: `${plural(entries.length, 'editor extension')} in the exact ${entries.length === 1 ? 'version' : 'versions'} that carried the attack${editorsList(ind.editors)}`,
          values: entries.map(([id, v]) => `${id} ${v.join(', ')}`),
          noun: ['extension', 'extensions'],
        };
      }
      return { label: `${cap(versions(ind.versions))} of the editor extension ${ind.extensionId}${editorsList(ind.editors)}`, values: [], noun: ['version', 'versions'] };
    case 'extension-installed':
      return {
        label: `${plural(ind.ids.length, 'editor extension')} that ${ind.ids.length === 1 ? 'is' : 'are'} malicious in every version${editorsList(ind.editors)}`,
        values: ind.ids,
        noun: ['extension', 'extensions'],
      };
    case 'skill-name':
      return { label: `Skills${ind.where ? ` ${ind.where}` : ''} with one of ${plural(ind.names.length, 'published name')}`, values: ind.names, noun: ['name', 'names'] };
    case 'skill-source': {
      const parts = [];
      if (ind.repos?.length) parts.push(plural(ind.repos.length, 'named repository', 'named repositories'));
      if (ind.owners?.length) parts.push(plural(ind.owners.length, 'named publisher account'));
      if (ind.hosts?.length) parts.push(plural(ind.hosts.length, 'named site'));
      const list = ind.owners?.length ? ind.owners : ind.hosts?.length ? ind.hosts : (ind.repos ?? []);
      const noun = ind.owners?.length ? ['account', 'accounts'] : ind.hosts?.length ? ['site', 'sites'] : ['repository', 'repositories'];
      return { label: `Skills that the installer recorded as coming from ${parts.join(' or ')}`, values: list, noun };
    }
    case 'content-contains':
      // Settings are written by the user, not installed: say so when they are all that is searched.
      if (ind.in?.length === 1 && ind.in[0] === 'mcp-server') return { label: `${cap(ind.label ?? 'text published for this incident')}, in your agents' MCP server settings`, values: ind.needles, noun: ['string', 'strings'] };
      return { label: `${cap(ind.label ?? 'text published for this incident')}, inside installed ${kindsList(ind.in)}`, values: ind.needles, noun: ['string', 'strings'] };
    case 'file-sha256':
      return { label: `${plural(ind.sha256.length, 'published file hash', 'published file hashes')}, compared with every file of installed ${kindsList(ind.in)}`, values: ind.sha256, noun: ['hash', 'hashes'] };
    case 'mcp-package':
      return {
        label: `An agent set up to start the ${ind.packages.length === 1 ? 'package' : 'packages'} ${ind.packages.join(', ')}${ind.versions ? ` (the bad ${versions(ind.versions)})` : ''} as an MCP server`,
        values: [],
        noun: ['package', 'packages'],
      };
    case 'mcp-command': {
      const what = [...(ind.commands ?? []), ...(ind.contains ?? [])];
      const names = what.length > 1 ? `${what.slice(0, -1).join(', ')} or ${what.at(-1)}` : what[0];
      const also = (ind.all ?? []).length ? `, together with ${ind.all.join(' and ')}` : '';
      return { label: `An agent set up to start an MCP server whose command names ${names}${also}`, values: [], noun: ['command', 'commands'] };
    }
    case 'package-version':
      return { label: `${cap(versions(ind.versions))} of the package ${ind.name}, in ${ind.covers ?? 'the usual package folders'}`, values: [], noun: ['version', 'versions'] };
    case 'path-exists':
      return { label: `Files at known locations: ${ind.covers ?? 'what the attack leaves behind'}`, values: ind.paths, noun: ['location', 'locations'] };
    case 'file-contains':
      return { label: `${cap(ind.label ?? 'text published for this incident')}, in ${ind.covers ?? 'files at known locations'}`, values: ind.needles, noun: ['string', 'strings'] };
    case 'path-sha256':
      return {
        label: `${ind.sha256.length === 1 ? 'The published hash' : `${plural(ind.sha256.length, 'published hash', 'published hashes')}`} of ${ind.covers ?? (ind.paths.length === 1 ? 'a file at a known location' : 'files at known locations')}`,
        values: ind.sha256,
        noun: ['hash', 'hashes'],
        places: ind.paths,
      };
    default:
      return { label: ind.label ?? ind.type, values: [], noun: ['value', 'values'] };
  }
}

// ---------------------------------------------------------------------------------
// Page frame. Same colours and type as the hand-written home page.

const STYLE = `:root{color-scheme:dark;--bg:#0A1124;--band:#0F1830;--panel:#131D3A;--line:#263457;--text:#EEF2FB;--soft:#BCC6DC;--quiet:#95A2BF;--link:#8CC4FF;--blue:#4DA3FF;--red:#FF6464;--amber:#FFC233;--green:#35D07F;--ink:#081022;--ok:#5BE39A;--warn:#FFD166;--bad:#FF9C9C;--ok-bg:#0F3324;--ok-line:#1F6A45;--warn-bg:#35290F;--warn-line:#6B531B;--bad-bg:#3A1622;--bad-line:#7A2A36;--info-bg:#10284A;--info-line:#1F4B85;--term:#060B18}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#F4F6FB;--band:#E9EDF7;--panel:#FFFFFF;--line:#D3DAEA;--text:#0B1226;--soft:#3A4560;--quiet:#5B6785;--link:#0B5CC2;--ok:#0E7A43;--warn:#8A5A00;--bad:#B4232A;--ok-bg:#DFF6E8;--ok-line:#9FDDB9;--warn-bg:#FFF2CF;--warn-line:#EBCB7A;--bad-bg:#FDE7E8;--bad-line:#F3B4B7;--info-bg:#E3EFFE;--info-line:#A9CCF7;--term:#0B1226}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-text-size-adjust:100%}
a{color:var(--link);text-underline-offset:3px}
a:focus-visible{outline:2px solid var(--link);outline-offset:3px;border-radius:6px}
code{font:14px/1.55 ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;overflow-wrap:anywhere}
.page{max-width:900px;margin:0 auto;padding:20px 20px 64px;display:flex;flex-direction:column;gap:40px}
header{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header .brand{display:flex;align-items:center;gap:11px;font-size:21px;font-weight:800;letter-spacing:-.01em;color:var(--text);text-decoration:none}
header .brand svg{flex:none;width:34px;height:34px;padding:6px;border-radius:10px;background:var(--green);color:var(--ink);stroke-width:2.2}
header nav{margin-left:auto;display:flex;align-items:center;gap:4px;font-size:15px;font-weight:600}
header nav a{padding:7px 12px;border-radius:999px;color:var(--soft);text-decoration:none;white-space:nowrap}
header nav a:hover,header nav a:focus-visible{color:var(--text);background:var(--panel)}
header nav a:last-child{margin-left:6px;border:1px solid var(--line);color:var(--text)}
@media (max-width:600px){header nav .wide{display:none}header nav a{padding:6px 9px}header nav a:last-child{margin-left:2px;padding:6px 11px}}
.kicker{display:flex;align-items:center;gap:10px;margin:0 0 14px;color:var(--soft);font-size:14px;font-weight:600;--c:var(--blue)}
.kicker.own{--c:var(--amber)}
h1{margin:0 0 16px;font-size:clamp(30px,5.4vw,46px);line-height:1.08;font-weight:800;letter-spacing:-.03em}
h2{margin:0 0 14px;font-size:24px;line-height:1.2;font-weight:800;letter-spacing:-.02em}
h3{margin:0 0 6px;font-size:17px;line-height:1.35}
p{margin:0 0 12px}
article,section{overflow-wrap:anywhere}
.summary{font-size:18px;color:var(--soft);max-width:760px}
.lead{color:var(--soft);max-width:720px}
.quiet{color:var(--quiet);font-size:14px}
.ask{padding:24px 26px;border-radius:18px;background:var(--band);border:1px solid var(--line)}
.cmd{display:inline-flex;align-items:center;gap:12px;padding:14px 22px;border-radius:14px;background:var(--green);color:var(--ink);font:700 17px/1.4 ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;max-width:100%;overflow-x:auto}
.cmd b{font-weight:400;opacity:.55}
.sub{margin:14px 0 0;color:var(--quiet);font-size:14px;max-width:720px}
ol.signs{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px}
ol.signs li{padding:16px 20px;border-radius:16px;background:var(--panel);border:1px solid var(--line)}
ol.signs p{color:var(--soft);font-size:15px}
ol.signs p:last-child{margin-bottom:0}
.tags{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;font-size:13px;font-weight:700}
.tags span{padding:1px 10px;border-radius:999px;border:1px solid var(--line);color:var(--quiet)}
.tags .hit{background:var(--red);border-color:var(--red);color:var(--ink)}
.tags .exposed{background:var(--amber);border-color:var(--amber);color:var(--ink)}
.values code{display:inline-block;margin:0 6px 6px 0;padding:1px 7px;border-radius:6px;background:var(--bg);border:1px solid var(--line);font-size:13px;color:var(--text)}
ul.plain,ol.steps{margin:0;padding-left:22px;color:var(--soft);display:flex;flex-direction:column;gap:8px;max-width:760px}
ul.list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px}
ul.list a{display:block;padding:16px 20px;border-radius:16px;background:var(--panel);border:1px solid var(--line);color:var(--text);text-decoration:none;--c:var(--blue);transition:transform .15s ease,box-shadow .15s ease,border-color .15s ease}
ul.list a:has(.own){--c:var(--amber)}
ul.list a:hover,ul.list a:focus-visible{border-color:var(--c);transform:translate(-2px,-2px);box-shadow:5px 5px 0 var(--c);outline:0}
ul.list .when{display:flex;align-items:center;gap:10px;color:var(--quiet);font-size:13px;margin-bottom:8px}
ul.list b{display:block;font-size:17px;margin-bottom:4px}
ul.list span.what{color:var(--soft);font-size:15px}
section>.quiet{margin:14px 0 0}
.note{padding:16px 20px;border-radius:16px;background:var(--ok-bg);border:1px solid var(--ok-line)}
.note p{margin:0}
.more{display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;font-size:15px}
.more span{color:var(--quiet);display:block;font-size:13px}
.defs{position:absolute;width:0;height:0;overflow:hidden}
.i{display:inline-block;flex:none;width:28px;height:28px;padding:5px;border-radius:9px;background:var(--c,var(--blue));color:var(--ink);fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
footer{padding-top:22px;border-top:1px solid var(--line);color:var(--quiet);font-size:14px}
@media (prefers-reduced-motion:reduce){ul.list a{transition:none}}`;

const SHIELD = '<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z"/></svg>';

/** The lines of a page's head that name the picture for link previews. The hand-written home page carries the same lines. */
export const SHARE_TAGS = `<meta property="og:image" content="${SITE}/${SHARE_IMAGE.file}">
<meta property="og:image:width" content="${SHARE_IMAGE.width}">
<meta property="og:image:height" content="${SHARE_IMAGE.height}">
<meta property="og:image:alt" content="${esc(SHARE_IMAGE.alt)}">
<meta name="twitter:card" content="summary_large_image">`;

/** @param {{url:string, up:string, title:string, description:string, type?:string, body:string}} p  `up` is the relative way back to the home page */
function frame(p) {
  const drawings = iconSprite(p.body);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${esc(p.url)}">
<meta property="og:type" content="${p.type ?? 'article'}">
<meta property="og:site_name" content="wasihit">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${esc(p.url)}">
${SHARE_TAGS}
<style>
${STYLE}
</style>
</head>
<body>
${drawings ? `${drawings}\n` : ''}<div class="page">

<header>
<a class="brand" href="${p.up}">${SHIELD}wasihit</a>
<nav><a href="${p.up}incidents/">All incidents</a><a href="${REPO}"><span class="wide">Source on </span>GitHub</a></nav>
</header>

${p.body}

<footer>
<p>wasihit is free and open source under the MIT licence. It reads files on your machine and compares them with published research: nothing is changed and nothing leaves the machine. A clear result means none of the published signs were found. It is not proof that a machine is clean.</p>
</footer>

</div>
</body>
</html>
`;
}

const sourcesList = (sources) =>
  `<ul class="plain">\n${sources.map((s) => `<li><a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.title ?? s.url)}</a></li>`).join('\n')}\n</ul>`;

const command = (id) => `<div class="cmd"><b>$</b> npx wasihit${id ? ` check ${esc(id)}` : ''}</div>`;

function signItem(ind, feedFile) {
  const d = describeIndicator(ind);
  const [cls, word] = LEVELS[ind.level ?? 'warning'];
  const tags = [`<span class="${cls}">${word}</span>`, ...(ind.platforms ?? []).map((p) => `<span>${esc(PLATFORMS[p] ?? p)} only</span>`)];
  const shown = d.values.length <= SHOW_ALL ? d.values : d.values.slice(0, SHOW_SOME);
  const rest = d.values.length - shown.length;
  const values = shown.length
    ? `\n<p class="values">${shown.map((v) => `<code>${esc(v)}</code>`).join('')}${rest ? `<span class="quiet">and ${plural(rest, `more ${d.noun[0]}`, `more ${d.noun[1]}`)} in <a href="${REPO}/blob/main/feed/campaigns/${esc(feedFile)}">the feed file</a></span>` : ''}</p>`
    : '';
  const places = d.places?.length ? `\n<p class="values"><span class="quiet">Looked for at </span>${d.places.slice(0, SHOW_SOME).map((v) => `<code>${esc(v)}</code>`).join('')}${d.places.length > SHOW_SOME ? `<span class="quiet">and ${plural(d.places.length - SHOW_SOME, 'more location')}</span>` : ''}</p>` : '';
  return `<li>
<div class="tags">${tags.join('')}</div>
<h3>${esc(d.label)}</h3>
<p><b>If found:</b> ${esc(ind.meaning)}</p>${values}${places}
</li>`;
}

function neighbours(list, i, up) {
  const link = (c, word) => (c ? `<a href="${up}${c.path}"><span>${word}</span>${esc(c.title)}</a>` : '<span></span>');
  return `<nav class="more" aria-label="Other incidents">${link(list[i - 1], 'Newer')}${link(list[i + 1], 'Older')}</nav>`;
}

function incidentPage(c, list, i) {
  const up = '../../';
  const signs = c.indicators.map((ind) => signItem(ind, c.file)).join('\n');
  const door = cameThrough(c);
  const body = `<article>
<p class="kicker">${icon(door.icon)}Incident${door.through ? ` through ${door.through}` : ''}, reported ${longDate(c.disclosed)}</p>
<h1>${esc(c.title)}</h1>
<p class="summary">${esc(c.summary)}</p>
</article>

<section class="ask">
<h2>Was I hit?</h2>
${command(c.id)}
<p class="sub">It reads files on your machine and compares them with what researchers published about this incident. It changes nothing and sends nothing anywhere. Needs Node 20 or later. <code>npx wasihit</code> on its own checks every known incident at once.</p>
</section>

<section>
<h2>What the check looks for</h2>
<p class="lead">${plural(c.indicators.length, 'published sign')} of this incident. Each one comes from the research linked at the end of this page.</p>
<ol class="signs">
${signs}
</ol>
</section>

<section>
<h2>What it cannot see</h2>
<ul class="plain">
${c.limits.map((l) => `<li>${esc(l)}</li>`).join('\n')}
</ul>
</section>

<section>
<h2>If the check finds something</h2>
<ol class="steps">
${c.remediation.map((l) => `<li>${esc(l)}</li>`).join('\n')}
</ol>
</section>

<section>
<h2>Sources</h2>
${sourcesList(c.sources)}
<p class="quiet">The same indicators, as data: <a href="${REPO}/blob/main/feed/campaigns/${esc(c.file)}">${esc(c.file)}</a>.</p>
</section>

${neighbours(list, i, up)}`;
  return frame({
    url: `${SITE}/${c.path}`,
    up,
    title: `${c.title} | Was I hit? | wasihit`,
    description: `${c.short} One command checks your machine for its published signs.`,
    body,
  });
}

function checkPage(c) {
  const up = '../../';
  const body = `<article>
<p class="kicker own">${icon(checkIcon(c))}Standing check of your own setup${c.disclosed ? `, first reported ${longDate(c.disclosed)}` : ''}</p>
<h1>${esc(c.title)}</h1>
<p class="summary">${esc(c.summary)}</p>
</article>

<section class="ask">
<h2>Is my machine set up this way?</h2>
${command(c.id)}
<p class="sub">It reads the settings and instruction files of your coding agents. It changes nothing and sends nothing anywhere. Needs Node 20 or later. <code>npx wasihit</code> on its own runs this together with every known incident.</p>
</section>

<section>
<h2>What it looks at</h2>
<ul class="plain">
${c.page.looksAt.map((l) => `<li>${esc(l)}</li>`).join('\n')}
</ul>
</section>

<section>
<h2>What it cannot see</h2>
<ul class="plain">
${c.page.limits.map((l) => `<li>${esc(l)}</li>`).join('\n')}
</ul>
</section>

<section>
<h2>If the check finds something</h2>
<ol class="steps">
${c.page.advice.map((l) => `<li>${esc(l)}</li>`).join('\n')}
</ol>
</section>

<section>
<h2>Sources</h2>
${sourcesList(c.sources)}
</section>`;
  return frame({
    url: `${SITE}/${c.path}`,
    up,
    title: `${c.title} | wasihit`,
    description: c.page.short,
    body,
  });
}

/**
 * What an incident came in through, in a drawing and two words. It is read from the kinds
 * of sign the incident's feed file lists, in the order the file lists them, so a new
 * incident gets its drawing with no table to keep.
 */
const DOORS = [
  ['extension-', 'puzzle', 'Editor extension', 'an editor extension'],
  ['skill-', 'scroll', 'Agent skill', 'an agent skill'],
  ['mcp-', 'plug', 'MCP server', 'an MCP server'],
  ['package-', 'box', 'Package', 'a package'],
];

/** @returns {{icon:string, words:string, through:string}} `through` is empty when the signs do not say */
export function cameThrough(campaign) {
  for (const ind of campaign.indicators) {
    const door = DOORS.find(([start]) => String(ind.type).startsWith(start));
    if (door) return { icon: door[1], words: door[2], through: door[3] };
  }
  return { icon: 'virus', words: 'Incident', through: '' };
}

/** The drawing of each standing check, the same one the home page gives that weak spot among its words. */
export const CHECK_ICONS = { 'agent-config-secrets': 'eye', 'hidden-instructions': 'ghost', 'agent-guardrails': 'unlocked' };
const checkIcon = (c) => CHECK_ICONS[c.id] ?? 'gear';

const listItem = (c, href) => {
  const door = c.kind === 'campaign' ? cameThrough(c) : null;
  const when = door ? `${icon(door.icon)}${door.words}, reported ${longDate(c.disclosed)}` : `${icon(checkIcon(c))}Standing check`;
  return `<li><a href="${href}"><span class="when${door ? '' : ' own'}">${when}</span><b>${esc(c.title)}</b><span class="what">${esc(c.short)}</span></a></li>`;
};

function indexPage(incidents, standing) {
  const body = `<article>
<p class="kicker">${plural(incidents.length, 'incident')}, newest first</p>
<h1>Known attacks on AI coding agents</h1>
<p class="summary">Incidents in which a skill, an editor extension, an MCP server or a package was used against the people who run coding agents. Each has a page that says what happened, how to check your own machine, and what to do if it was hit.</p>
</article>

<section class="ask">
<h2>Check this machine against all of them</h2>
${command()}
<p class="sub">It reads files and compares them with what researchers published. It changes nothing and sends nothing anywhere. Needs Node 20 or later.</p>
</section>

<section>
<h2>Incidents</h2>
<ul class="list">
${incidents.map((c) => listItem(c, `${c.id}/`)).join('\n')}
</ul>
</section>

<section>
<h2>Standing checks of your own setup</h2>
<p class="lead">These are not incidents. They look at how your own agents are set up, every time the tool runs.</p>
<ul class="list">
${standing.map((c) => listItem(c, `../checks/${c.id}/`)).join('\n')}
</ul>
</section>

<section class="note">
<p><b>Know of an incident that is missing?</b> The list is a folder of data files, one per incident, each built only from published research. <a href="${REPO}/tree/main/feed">How to add one</a>. The list is also available as <a href="../feed.json">feed.json</a>.</p>
</section>`;
  return frame({
    url: `${SITE}/incidents/`,
    up: '../',
    type: 'website',
    title: 'Known attacks on AI coding agents | wasihit',
    description: `${plural(incidents.length, 'published incident')} in which skills, editor extensions, MCP servers or packages were used against developers who run coding agents, and how to check a machine for each.`,
    body,
  });
}

/** The cards on the home page: every incident and standing check, each linking to its page. */
function homeCards(incidents, standing) {
  const card = (c) => {
    const door = c.kind === 'campaign' ? cameThrough(c) : null;
    const when = door
      ? `<span class="when">${icon(door.icon, 'l')}<span><b>${door.words}</b>Reported ${longDate(c.disclosed)}</span></span>`
      : `<span class="when own">${icon(checkIcon(c), 'l')}<span><b>Your own setup</b>Standing check</span></span>`;
    return `<a class="card" href="${c.path}">${when}<h3>${esc(c.title)}</h3><p>${esc(c.short)}</p></a>`;
  };
  return `${BLOCK_START}
<div class="grid">
${[...incidents, ...standing].map(card).join('\n')}
</div>
${BLOCK_END}`;
}

/**
 * The picture of a terminal at the top of the home page: the command, and the first line of
 * what the program answers for each of the newest incidents on a machine with nothing wrong.
 * Every line but the two prompts and the line that starts with "…" is a line the program
 * prints (tests/site.test.mjs runs it and compares). The page's style shows the lines one
 * after another, once; a reader who cannot see it is told what it shows.
 */
function heroTerminal(incidents, standing, version) {
  const shown = incidents.slice(0, HERO_INCIDENTS);
  const rest = incidents.length - shown.length;
  const line = (html, cls = '') => `<div class="ln${cls ? ` ${cls}` : ''}">${html}</div>`;
  const lines = [
    line('<b>$</b> <span class="typed">npx wasihit</span>'),
    line(`wasihit ${esc(version)}  exposure check · read-only · offline · nothing leaves this machine`, 'dim'),
    ...shown.map((c) => line(`<b class="ok">[CLEAR]</b>    ${esc(c.title)}  <span class="dim">reported ${esc(c.disclosed)}</span>`)),
    line(`           … ${rest > 0 ? `${plural(rest, 'more incident')} and ` : ''}${plural(standing.length, 'check')} of your own setup …`, 'dim'),
    line(`No sign of the ${incidents.length} known incidents, and nothing at risk in the ${standing.length} checks of your own setup.`, 'ok wrap'),
    line('<b>$</b> <span class="cur"></span>'),
  ];
  const label = `A terminal window. The command npx wasihit is typed, and its answer appears line by line: each of the newest known attacks is marked CLEAR, and the last line says there is no sign of the ${incidents.length} known incidents.`;
  return `${HERO_START}
<div class="shot" role="img" aria-label="${esc(label)}">
<div class="bar"><span></span><span></span><span></span></div>
<div class="out">
${lines.join('\n')}
</div>
</div>
${HERO_END}`;
}

// ---------------------------------------------------------------------------------

/** Every campaign file of the feed with its file name. Throws if one is not valid: a page built from a broken file would be wrong in public. */
function readFeed(root) {
  const dir = path.join(root, 'feed', 'campaigns');
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const c = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const problems = validateCampaign(c);
    if (typeof c.short !== 'string') problems.push('"short" is required for the site: one sentence saying what happened');
    if (problems.length) throw new Error(`${name}: ${problems.join('; ')}`);
    out.push({ ...c, kind: 'campaign', file: name, path: `incidents/${c.id}/` });
  }
  return out.sort(newestFirst);
}

/**
 * @param {string} [root]  the repository folder
 * @returns {Map<string, string>} every generated file: path under docs/ (with forward slashes) → content
 */
export function buildSite(root = ROOT) {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const incidents = readFeed(root);
  const standing = BUILT_IN.map((m) => ({ ...m.meta, page: m.page, short: m.page.short, path: `checks/${m.meta.id}/` }));
  const out = new Map();

  incidents.forEach((c, i) => out.set(`${c.path}index.html`, incidentPage(c, incidents, i)));
  for (const c of standing) out.set(`${c.path}index.html`, checkPage(c));
  out.set('incidents/index.html', indexPage(incidents, standing));

  out.set(
    'feed.json',
    `${JSON.stringify(
      {
        name: 'wasihit incident feed',
        about: 'Published attacks on AI coding agents that wasihit checks a machine for. Each entry links to its page and to its indicators as data.',
        home: `${SITE}/incidents/`,
        source: `${REPO}/tree/main/feed`,
        license: 'MIT',
        toolVersion: version,
        incidents: incidents.map((c) => ({
          id: c.id,
          title: c.title,
          reported: c.disclosed,
          short: c.short,
          summary: c.summary,
          url: `${SITE}/${c.path}`,
          check: `npx wasihit check ${c.id}`,
          indicators: c.indicators.length,
          indicatorFile: `${RAW}/feed/campaigns/${c.file}`,
          sources: c.sources,
        })),
        checks: standing.map((c) => ({ id: c.id, title: c.title, short: c.short, url: `${SITE}/${c.path}`, check: `npx wasihit check ${c.id}`, sources: c.sources })),
      },
      null,
      2,
    )}\n`,
  );

  const pages = ['', 'incidents/', ...incidents.map((c) => c.path), ...standing.map((c) => c.path)];
  out.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `<url><loc>${SITE}/${p}</loc></url>`).join('\n')}\n</urlset>\n`);
  out.set('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

  // The home page: hand-written, except for the picture of a terminal at its top, the block
  // of cards and the block of drawings. The drawings come last, because the cards use some.
  const home = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
  const withHero = fillBlock(home, HERO_START, HERO_END, () => heroTerminal(incidents, standing, version));
  const withCards = fillBlock(withHero, BLOCK_START, BLOCK_END, () => homeCards(incidents, standing));
  out.set('index.html', fillBlock(withCards, ICONS_START, ICONS_END, (rest) => `${ICONS_START}\n${iconSprite(rest)}\n${ICONS_END}`));
  return out;
}

/**
 * Replaces what sits between two marker lines of the home page, markers included.
 * @param {(rest:string) => string} make  gets the page without the block, returns the new block
 */
function fillBlock(page, start, end, make) {
  const a = page.indexOf(start);
  const b = page.indexOf(end);
  if (a < 0 || b < a) throw new Error(`docs/index.html must contain the lines ${start} and ${end}`);
  const before = page.slice(0, a);
  const after = page.slice(b + end.length);
  return before + make(before + after) + after;
}

/** Files under the generated folders of docs/ that the build did not produce. */
export function staleFiles(root, built) {
  const stale = [];
  const visit = (rel) => {
    const dir = path.join(root, 'docs', rel);
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = `${rel}/${e.name}`;
      if (e.isDirectory()) visit(p);
      else if (!built.has(p)) stale.push(p);
    }
  };
  for (const d of GENERATED_DIRS) visit(d);
  return stale.sort();
}

function main(args) {
  const check = args.includes('--check');
  const built = buildSite(ROOT);
  const docs = path.join(ROOT, 'docs');
  const changed = [];
  for (const [rel, content] of built) {
    const file = path.join(docs, rel);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (current === content) continue;
    changed.push(rel);
    if (check) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const stale = staleFiles(ROOT, built);
  if (!check) for (const rel of stale) fs.rmSync(path.join(docs, rel));
  for (const rel of changed) console.log(`${check ? 'out of date' : 'written'}  docs/${rel}`);
  for (const rel of stale) console.log(`${check ? 'stale' : 'removed'}  docs/${rel}`);
  if (changed.length + stale.length === 0) console.log(`docs/ is up to date (${built.size} generated files).`);
  return check && changed.length + stale.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
