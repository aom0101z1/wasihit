// The website in docs/ is generated from the same feed and check modules the tool ships,
// by scripts/build-site.mjs. These tests keep the published pages equal to that data, and
// keep the site as plain as the tool: no scripts, nothing loaded from elsewhere, and no
// published indicator turned into something a reader could click.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_END, BLOCK_START, GENERATED_DIRS, SHARE_IMAGE, SHARE_TAGS, buildSite, describeIndicator, staleFiles } from '../scripts/build-site.mjs';
import { loadFeed } from '../src/feed.mjs';
import { BUILT_IN, STATUS_ORDER } from '../src/checks/index.mjs';
import { guardedPlaces, makeGuardEnv } from '../src/guard/places.mjs';
import { compileFeed, decide } from '../src/guard/rules.mjs';
import { MIN_CLAUDE_CODE, renderTry } from '../src/guard/print.mjs';
import { deleteCommand, uninstallCommand } from '../src/recover/commands.mjs';
import { main } from '../src/cli.mjs';
import { makeStyle } from '../src/util/format.mjs';
import { clearGitCaches } from '../src/util/git.mjs';
import { makeHitHome } from './fixtures.mjs';
import { capture } from './helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const built = buildSite(ROOT);
const pages = [...built].filter(([name]) => name.endsWith('.html'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const { campaigns } = loadFeed();
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const links = (html) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

test('docs/ holds exactly what the generator produces from the feed (run "npm run site" after changing the feed)', () => {
  for (const [name, content] of built) {
    const file = path.join(DOCS, name);
    assert.ok(fs.existsSync(file), `docs/${name} is missing`);
    assert.equal(fs.readFileSync(file, 'utf8'), content, `docs/${name} is out of date`);
  }
  assert.deepEqual(staleFiles(ROOT, built), [], 'a generated page no longer has a source');
});

test('every incident and every standing check has a page, and the list and the data file name them all', () => {
  for (const c of campaigns) {
    assert.equal(typeof c.short, 'string', `${c.id} needs "short" for its card`);
    const page = built.get(`incidents/${c.id}/index.html`);
    assert.ok(page, `no page for ${c.id}`);
    assert.ok(text(page).includes(c.title), c.id);
    assert.ok(text(page).includes(`npx wasihit check ${c.id}`), c.id);
    for (const s of c.sources) assert.ok(links(page).includes(s.url), `${c.id} links its source ${s.url}`);
  }
  for (const check of BUILT_IN) assert.ok(built.get(`checks/${check.meta.id}/index.html`), `no page for ${check.meta.id}`);
  const list = built.get('incidents/index.html');
  for (const c of campaigns) assert.ok(list.includes(`href="${c.id}/"`) || list.includes(`/incidents/${c.id}/`), `the list links ${c.id}`);
  const data = JSON.parse(built.get('feed.json'));
  assert.equal(data.toolVersion, pkg.version);
  assert.deepEqual(data.incidents.map((i) => i.id).sort(), campaigns.map((c) => c.id).sort());
  assert.deepEqual(data.checks.map((c) => c.id).sort(), BUILT_IN.map((c) => c.meta.id).sort());
  for (const i of data.incidents) assert.equal(i.indicators, campaigns.find((c) => c.id === i.id).indicators.length);
  const sitemap = built.get('sitemap.xml');
  for (const [name] of pages) assert.ok(sitemap.includes(`https://wasihit.com/${name.replace(/index\.html$/, '')}<`), `sitemap lists ${name}`);
});

test('the home page states the current version, the real number of incidents and a true size', () => {
  const home = built.get('index.html');
  assert.ok(home.includes(BLOCK_START) && home.includes(BLOCK_END));
  const cards = home.slice(home.indexOf(BLOCK_START), home.indexOf(BLOCK_END));
  assert.equal((cards.match(/class="card"/g) ?? []).length, campaigns.length + BUILT_IN.length);
  const words = text(home);
  assert.ok(words.includes(`wasihit ${pkg.version} `), 'the sample shows the version being released');
  assert.ok(words.includes(`No sign of the ${campaigns.length} known incidents, and nothing at risk in the ${BUILT_IN.length} checks of your own setup.`), 'the sample counts what the tool counts');
  // The sample names three incidents and folds the rest into one line.
  const folded = /… (\w+) more incidents, and a check for saved credentials …/.exec(words);
  assert.ok(folded, 'the folded line');
  assert.equal(['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'].indexOf(folded[1]), campaigns.length - 3);
  for (const c of [...campaigns].sort((a, b) => (a.disclosed < b.disclosed ? 1 : -1)).slice(0, 1)) assert.ok(words.includes(c.title), 'the newest incident is in the sample');
  // "about 10,000 lines you can read": count them.
  let lines = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (e.name.endsWith('.mjs')) lines += fs.readFileSync(path.join(dir, e.name), 'utf8').split('\n').length;
    }
  };
  walk(path.join(ROOT, 'src'));
  walk(path.join(ROOT, 'bin'));
  assert.ok(words.includes('about 10,000 lines'), 'the size claim');
  assert.ok(lines > 9000 && lines < 11000, `src and bin hold ${lines} lines; change the claim on the home page`);
});

test('the guard section shows what the guard really answers, and names the version it needs', () => {
  const words = text(built.get('index.html'));
  // A made-up machine: the guard decides on text alone, so nothing of this one is read.
  const g = makeGuardEnv({ platform: 'linux', home: '/home/dev', xdgConfig: '/home/dev/.config', claudeDir: '/home/dev/.claude', codexHome: '/home/dev/.codex', geminiHome: '/home/dev/.gemini' });
  const compiled = compileFeed(campaigns);
  const G = { g, places: guardedPlaces(g), feed: () => compiled };
  const tried = [...words.matchAll(/\$ wasihit guard --try "([^"]+)"/g)].map((m) => m[1]);
  const answers = new Set();
  for (const command of tried) {
    const verdict = decide({ kind: 'shell', command, cwd: '/home/dev/projects/shop', unattended: null }, G);
    answers.add(verdict.decision ?? 'none');
    const printed = renderTry(command, verdict, makeStyle(false)).replace(/\s+/g, ' ');
    assert.ok(words.includes(`$ wasihit guard --try "${command}" ${printed}`), `the page does not show what the guard answers to: ${command}`);
  }
  assert.deepEqual([...answers].sort(), ['ask', 'deny', 'none'], 'the sample shows a refusal, a question and a command the guard leaves alone');
  assert.ok(words.includes(`Claude Code ${MIN_CLAUDE_CODE} or later`), 'the version of Claude Code the guard needs');
});

test('the recovery section shows what "wasihit recover" really prints', () => {
  const section = /<section id="recover">([\s\S]*?)<\/section>/.exec(built.get('index.html'));
  assert.ok(section, 'the section');
  const pre = /<pre class="term">([\s\S]*?)<\/pre>/.exec(section[1]);
  assert.ok(pre, 'its sample');
  const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const sample = plain(pre[1]).split('\n').map((l) => l.trim()).filter(Boolean);

  // The real program, on the made-up machine that the tests of the plan use.
  const d = makeHitHome();
  clearGitCaches();
  const io = capture();
  assert.equal(main(['recover', '--home', d.home, '--project', d.project], { stdout: io.stdout, stderr: io.stderr, env: {}, cwd: d.project }), 1);
  const lines = io.out.split('\n').map((l) => l.trim());
  // The page writes paths the way Linux and macOS do.
  const printed = lines.map((l) => l.replaceAll('\\', '/'));

  // The two commands, as a Linux or macOS machine gets them for its own home folder. The
  // run above printed the same two in the form of this system, for the same folder.
  const folder = '.cursor/extensions/solidityai.solidity-1.0.9';
  const commands = [deleteCommand(`/home/dev/${folder}`, { platform: 'linux', home: '/home/dev', sandboxed: false }), uninstallCommand('cursor', 'solidityai.solidity')];
  assert.equal(commands[0], `rm -rf -- "$HOME"/'${folder}'`);
  assert.ok(lines.includes(deleteCommand(path.join(d.home, ...folder.split('/')), { platform: process.platform, home: d.home, sandboxed: true })), 'the run printed the command for that folder');
  assert.ok(lines.includes(commands[1]));

  // Every other line of the sample is a line the program printed, in the same order. A line
  // that begins with "…" says what the sample leaves out.
  const shown = [];
  let at = -1;
  for (const line of sample) {
    if (line.startsWith('…')) continue;
    if (line.startsWith('rm -rf ') || line.includes(' --uninstall-extension ')) {
      shown.push(line);
      continue;
    }
    const next = printed.indexOf(line, at + 1);
    assert.ok(next > at, `the page shows a line that the program does not print there: ${line}`);
    at = next;
  }
  assert.deepEqual(shown, commands, 'the commands on the page');
  for (const start of ['[HIT]', '1  Follow the steps', '2  Change these keys and logins', '3  Remove what was found', '4  Check again']) {
    assert.ok(sample.some((l) => l.startsWith(start)), `the sample has the line that starts with: ${start}`);
  }
  assert.ok(sample.filter((l) => l.startsWith('…')).length >= 2, 'the sample says where it leaves lines out');
});

test('no page runs a script or loads anything, and each one says so to the browser', () => {
  for (const [name, html] of pages) {
    assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'[^"]*">/, name);
    assert.doesNotMatch(html, /<script\b|<iframe\b|<img\b|<object\b|<embed\b|<form\b|<link\b[^>]*rel="stylesheet"|@import|url\(|\son[a-z]+="/i, name);
    assert.doesNotMatch(html, /javascript:/i, name);
    assert.match(html, /<link rel="canonical" href="https:\/\/wasihit\.com\//, name);
  }
});

test('every page names the picture for link previews, and docs/ holds that picture in the size the pages state', () => {
  const png = fs.readFileSync(path.join(DOCS, SHARE_IMAGE.file));
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `docs/${SHARE_IMAGE.file} is not a PNG file`);
  assert.equal(png.toString('latin1', 12, 16), 'IHDR', 'a PNG file starts with its header');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [SHARE_IMAGE.width, SHARE_IMAGE.height], 'the size of the picture in pixels');
  // A site that draws a preview gives up on a large file. This one is flat colour, and small.
  assert.ok(png.length < 300 * 1024, `the picture is ${png.length} bytes`);
  for (const [name, html] of pages) assert.ok(html.includes(SHARE_TAGS), `${name} does not name the picture for link previews`);
  // A page names the picture and does not load it: the rule above against <img> still holds.
  // The page the picture is a screenshot of loads nothing either.
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'share-image.html'), 'utf8');
  assert.doesNotMatch(source, /<script\b|<iframe\b|<img\b|<link\b|@import|url\(|https?:/i);
});

test('the map on the home page leads to the sections it names, and every icon in it is drawn in the page itself', () => {
  const home = built.get('index.html');
  const map = /<section id="map">([\s\S]*?)<\/section>/.exec(home);
  assert.ok(map, 'the section');
  const items = [...map[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  assert.ok(items.length >= 30, `the map lists ${items.length} things`);
  // One drawing and one name each. A drawing is lines in the page: no file, no font, no reference to another element.
  for (const it of items) {
    assert.match(it, /^<svg aria-hidden="true" viewBox="0 0 24 24">(?:<(?:path|circle|rect|ellipse)\b[^>]*\/>)+<\/svg>(?:<a href="[^"]+">[^<]+<\/a>|[^<]+)$/, it);
  }
  assert.doesNotMatch(map[1], /<use\b|xlink|href="data:/i);
  // What wasihit does: each command leads to the part of the page, or of the project, that shows it.
  const targets = links(map[1]);
  for (const id of ['#checks', '#reach', '#guard', '#recover', '#scan']) assert.ok(targets.includes(id), `the map leads to ${id}`);
  assert.ok(targets.includes('incidents/'), 'the map leads to the list of incidents');
  // The answers it lists under "Check" are results the program gives.
  const under = /href="#checks">[^<]+<\/a><\/li>([\s\S]*?)<li>/.exec(map[1]);
  assert.ok(under, 'the answers listed under the check');
  const answers = [...under[1].matchAll(/<li class="under[^"]*">[\s\S]*?<\/svg>([^<]+)<\/li>/g)].map((m) => m[1].toLowerCase());
  assert.ok(answers.length >= 2, 'at least a clear result and a hit');
  for (const a of answers) assert.ok(STATUS_ORDER.includes(a), `"${a}" is not a result the program gives`);
});

test('links from the home page to a section of the README name a heading the README has', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  // The anchor GitHub gives a heading: lower case, punctuation dropped, spaces turned into hyphens.
  const anchors = new Set([...readme.matchAll(/^#{1,6} (.+)$/gm)].map((m) => m[1].trim().toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-')));
  const wanted = links(built.get('index.html')).filter((h) => h.startsWith('https://github.com/wasihit/wasihit#')).map((h) => h.split('#')[1]);
  assert.ok(wanted.length >= 3, 'the home page links to sections of the README');
  for (const a of wanted) assert.ok(anchors.has(a), `the README has no heading for #${a}`);
});

test('links inside the site lead to pages that exist', () => {
  for (const [name, html] of pages) {
    for (const href of links(html)) {
      if (href.startsWith('#')) assert.ok(html.includes(` id="${href.slice(1)}"`), `${name} links to ${href}, and nothing on the page has that id`);
      if (/^https?:|^mailto:|^#/.test(href)) continue;
      const clean = href.split('#')[0];
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(name), clean));
      const file = target.endsWith('/') || target === '.' ? path.posix.join(target, 'index.html') : target;
      assert.ok(built.has(file) || fs.existsSync(path.join(DOCS, file)), `${name} links to ${href}, which is not there`);
    }
  }
});

test('a published indicator is shown as text and never as a link, and outside links go only to sources and the project', () => {
  const own = /^https:\/\/(?:wasihit\.com|github\.com\/wasihit\/wasihit|raw\.githubusercontent\.com\/wasihit\/wasihit|www\.npmjs\.com\/package\/wasihit)(?:[\/?#]|$)/;
  for (const c of campaigns) {
    const html = built.get(`incidents/${c.id}/index.html`);
    const sources = new Set(c.sources.map((s) => s.url));
    const outside = links(html).filter((h) => /^https?:/.test(h));
    for (const href of outside) assert.ok(own.test(href) || sources.has(href), `${c.id}: unexpected link to ${href}`);
    assert.ok(outside.every((h) => h.startsWith('https://')), c.id);
    // Values are printed in <code>, and no link wraps a <code> or points at a value.
    const anchors = [...html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]);
    assert.ok(anchors.every((el) => !/<code\b/.test(el)), `${c.id}: a link wraps a value`);
    const targets = outside.map((h) => new URL(h));
    for (const ind of c.indicators) {
      const d = describeIndicator(ind);
      for (const raw of [...d.values, ...(d.places ?? [])]) {
        const v = String(raw).toLowerCase().replace(/^https?:\/\//, '');
        for (const u of targets) {
          // A bare host is compared with the link's host; an address with a path, with its start.
          if (v.includes('/')) assert.ok(!`${u.hostname}${u.pathname}`.toLowerCase().startsWith(v), `${c.id}/${ind.id}: a link leads to the published address ${v}`);
          else assert.ok(u.hostname !== v && !u.hostname.endsWith(`.${v}`), `${c.id}/${ind.id}: a link leads to the published host ${v}`);
        }
      }
    }
  }
});

test('generated folders hold nothing but generated pages, so a removed incident takes its page with it', () => {
  for (const dir of GENERATED_DIRS) {
    const walk = (rel) => {
      for (const e of fs.readdirSync(path.join(DOCS, rel), { withFileTypes: true })) {
        const child = path.posix.join(rel, e.name);
        if (e.isDirectory()) walk(child);
        else assert.ok(built.has(child), `docs/${child} is not produced by the generator`);
      }
    };
    walk(dir);
  }
});

test('the generator and the site stay out of the published package', () => {
  for (const kept of ['scripts', 'docs', 'tests']) assert.ok(!pkg.files.some((f) => f === kept || f.startsWith(`${kept}/`)), `${kept} must not ship`);
  assert.deepEqual(Object.keys(pkg.scripts).filter((name) => /^(pre|post)?(install|prepare|publish|pack)/.test(name)), [], 'nothing runs on install');
});
