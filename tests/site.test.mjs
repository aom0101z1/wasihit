// The website in docs/ is generated from the same feed and check modules the tool ships,
// by scripts/build-site.mjs. These tests keep the published pages equal to that data, and
// keep the site as plain as the tool: no scripts, nothing loaded from elsewhere, and no
// published indicator turned into something a reader could click. The drawings on the
// pages are held to the same rule: lines written into the page, and words the program uses.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_END, BLOCK_START, CHECK_ICONS, GENERATED_DIRS, HERO_END, HERO_INCIDENTS, HERO_START, ICONS_END, ICONS_START, SHARE_IMAGE, SHARE_TAGS, buildSite, cameThrough, describeIndicator, staleFiles } from '../scripts/build-site.mjs';
import { ICONS } from '../scripts/site-icons.mjs';
import { loadFeed } from '../src/feed.mjs';
import { BUILT_IN, STATUS_ORDER } from '../src/checks/index.mjs';
import { GROUPS, GROUP_ORDER } from '../src/reach/index.mjs';
import { guardedPlaces, makeGuardEnv } from '../src/guard/places.mjs';
import { compileFeed, decide } from '../src/guard/rules.mjs';
import { MIN_CLAUDE_CODE, renderTry } from '../src/guard/print.mjs';
import { deleteCommand, uninstallCommand } from '../src/recover/commands.mjs';
import { main } from '../src/cli.mjs';
import { makeStyle } from '../src/util/format.mjs';
import { clearGitCaches } from '../src/util/git.mjs';
import { makeHitHome } from './fixtures.mjs';
import { capture, tmp } from './helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const built = buildSite(ROOT);
const pages = [...built].filter(([name]) => name.endsWith('.html'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const { campaigns } = loadFeed();
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const links = (html) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
/** What sits inside one section of the home page. */
const section = (id) => {
  const found = new RegExp(`<section id="${id}">([\\s\\S]*?)</section>`).exec(built.get('index.html'));
  assert.ok(found, `the home page has no section "${id}"`);
  return found[1];
};
/** What sits inside each <li> of a piece of a page. */
const items = (html) => [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1].trim());
/** One drawing, as a page writes it next to words. */
const drawn = (name, size = '') => `<svg class="i${size ? ` ${size}` : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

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

test('the terminal pictured at the top of the home page shows lines the program prints, in the order it prints them', () => {
  const home = built.get('index.html');
  assert.ok(home.includes(HERO_START) && home.includes(HERO_END), 'the home page keeps the two lines the picture is written between');
  const block = home.slice(home.indexOf(HERO_START), home.indexOf(HERO_END));
  // A reader who cannot see the picture is told what it shows, in place of its lines.
  assert.match(block, /<div class="shot" role="img" aria-label="[^"]{60,}">/);
  const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const shown = [...block.matchAll(/<div class="ln[^"]*">([\s\S]*?)<\/div>/g)].map((m) => plain(m[1]).trim());
  assert.equal(shown[0], '$ npx wasihit', 'it starts with the command the page asks the reader to type');
  assert.equal(shown.at(-1), '$', 'and ends at a new prompt');

  // The real program, on a made-up machine with nothing on it.
  const empty = tmp('wasihit-empty-');
  const project = path.join(empty, 'work');
  fs.mkdirSync(project);
  clearGitCaches();
  const io = capture();
  assert.equal(main(['--home', empty, '--project', project], { stdout: io.stdout, stderr: io.stderr, env: {}, cwd: project }), 0);
  const printed = io.out.split('\n').map((l) => l.trim());

  // Every line between the two prompts is a line the program printed, in the same order. The
  // one that begins with "…" says what the picture leaves out.
  const body = shown.slice(1, -1);
  let at = -1;
  for (const line of body) {
    if (line.startsWith('…')) continue;
    const next = printed.indexOf(line, at + 1);
    assert.ok(next > at, `the picture shows a line that the program does not print there: ${line}`);
    at = next;
  }
  assert.equal(body[0], printed[0], 'the first line the program prints');
  assert.ok(body[0].startsWith(`wasihit ${pkg.version} `), 'the version being released');

  // The incidents it names are the newest ones, as the program orders them, and the folded
  // line counts the rest.
  const titles = new Set(campaigns.map((c) => c.title));
  const incidentLines = printed.filter((l) => l.startsWith('[CLEAR]') && titles.has(l.replace(/^\[CLEAR\]\s+/, '').replace(/\s{2}reported .*$/, '')));
  assert.equal(incidentLines.length, campaigns.length, 'on an empty machine every incident is clear');
  const named = body.filter((l) => l.startsWith('[CLEAR]'));
  assert.equal(named.length, Math.min(HERO_INCIDENTS, campaigns.length));
  assert.deepEqual(named, incidentLines.slice(0, named.length), 'the newest incidents, in the order the program prints them');
  const folded = body.filter((l) => l.startsWith('…'));
  assert.equal(folded.length, 1, 'one line says what is left out');
  const counted = /^… (?:(\d+) more incidents? and )?(\d+) checks? of your own setup …$/.exec(folded[0]);
  assert.ok(counted, folded[0]);
  assert.equal(Number(counted[1] ?? 0), campaigns.length - named.length, 'the incidents it does not name');
  assert.equal(Number(counted[2]), BUILT_IN.length, 'the checks of the reader\'s own setup');
  assert.equal(body.at(-1), `No sign of the ${campaigns.length} known incidents, and nothing at risk in the ${BUILT_IN.length} checks of your own setup.`);

  // The page shows the lines one after another, once, and at once to a reader who asked for less motion.
  assert.match(home, /@media \(prefers-reduced-motion:reduce\)\{[^\n]*\.shot \.ln,\.shot \.typed,\.shot \.cur\{animation:none\}/);
  assert.equal(body.length + 2, (block.match(/<div class="ln/g) ?? []).length);
});

test('the generated pages are drawn in the colours of the home page, dark and light', () => {
  const colours = (html) => /<style>\n(:root\{[^\n]+\}\n@media \(prefers-color-scheme:light\)\{:root\{[^\n]+\}\})\n/.exec(html)?.[1];
  const home = colours(built.get('index.html'));
  assert.ok(home, 'the home page starts its style with its colours, dark and then light');
  for (const [name, html] of pages) assert.equal(colours(html), home, `${name} has colours of its own`);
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

  // The steps drawn above the sample are as many as the program numbers, each with its drawing.
  const steps = /<ol class="plan ok">([\s\S]*?)<\/ol>/.exec(section[1]);
  assert.ok(steps, 'the steps in pictures');
  const pictured = items(steps[1]);
  assert.equal(pictured.length, sample.filter((l) => /^\d  \S/.test(l)).length, 'one picture for each numbered step of the plan');
  for (const step of pictured) assert.match(step, /^<svg class="i l" aria-hidden="true"><use href="#i-[a-z]+"\/><\/svg>[^<]+\.$/);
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

test('a drawing is lines written into the page that shows it: defined there once, shown there, and tied to nothing outside the page', () => {
  for (const [name, lines] of Object.entries(ICONS)) {
    assert.match(lines, /^(?:<(?:path|circle|rect|ellipse)\b[^<>]*\/>)+$/, `the drawing "${name}" holds something other than lines`);
    assert.doesNotMatch(lines, /\b(?:href|style|class|id|fill|stroke[a-z-]*)=/, `the drawing "${name}" brings a reference, a colour or a style of its own`);
  }
  const home = built.get('index.html');
  assert.ok(home.includes(ICONS_START) && home.includes(ICONS_END), 'the home page keeps the two lines its drawings are written between');
  const shown = new Set();
  for (const [name, html] of pages) {
    const defined = [...html.matchAll(/<symbol id="i-([a-z0-9-]+)" viewBox="0 0 24 24">([\s\S]*?)<\/symbol>/g)];
    assert.equal((html.match(/<symbol\b/g) ?? []).length, defined.length, `${name}: a drawing defined in another form`);
    for (const [, id, lines] of defined) assert.equal(lines, ICONS[id], `${name}: "${id}" is not the drawing in scripts/site-icons.mjs`);
    // A reference names a drawing of the same page, and can only place it and size it.
    const references = [...html.matchAll(/<use\b([^>]*)>/g)].map((m) => m[1]);
    for (const r of references) assert.match(r, /^ href="#i-[a-z0-9-]+"(?: class="[a-z0-9 ]+")?(?: x="[\d.]+" y="[\d.]+" width="\d+" height="\d+")?\/$/, `${name}: <use${r}>`);
    const names = [...new Set(references.map((r) => /#i-([a-z0-9-]+)/.exec(r)[1]))].sort();
    assert.deepEqual(defined.map((d) => d[1]), names, `${name}: the drawings it defines are not exactly the ones it shows`);
    for (const n of names) shown.add(n);
    // Nothing through which an <svg> could bring in a file, a font or another document.
    assert.doesNotMatch(html, /xlink|<image\b|<foreignObject\b|<text\b|<animate|<set\b|href="data:/i, name);
    // A reader who cannot see a drawing either skips it or is told what it shows.
    for (const [tag] of html.matchAll(/<svg\b[^>]*>/g)) assert.ok(/ aria-hidden="true"/.test(tag) || / role="img" aria-label="[^"]{20,}"/.test(tag), `${name}: ${tag}`);
  }
  assert.deepEqual(Object.keys(ICONS).filter((n) => !shown.has(n)), [], 'a drawing that no page shows');
});

test('the story on the home page is four pictures, each with a title, a sentence, and words for a reader who cannot see it', () => {
  const home = built.get('index.html');
  const story = /<ol class="story">([\s\S]*?)<\/ol>/.exec(section('how'));
  assert.ok(story, 'the story');
  const scenes = items(story[1]);
  assert.equal(scenes.length, 4);
  for (const scene of scenes) {
    assert.match(scene, /^<svg class="scene" viewBox="0 0 128 78" role="img" aria-label="[^"]{20,}">[\s\S]*<\/svg>\s*<div><h3>[^<]+<\/h3><p>[^<]+\.<\/p><\/div>$/);
    // A drawing in a picture is placed and sized, and has a size the page's style gives a pen for:
    // without it a large drawing would be drawn with a thicker line than a small one.
    const placed = [...scene.matchAll(/<use href="#i-[a-z]+" class="([a-z0-9 ]+)" x="[\d.]+" y="[\d.]+" width="(\d+)" height="(\d+)"\/>/g)];
    assert.equal(placed.length, (scene.match(/<use\b/g) ?? []).length, 'every drawing in a picture is placed and sized');
    assert.ok(placed.length >= 3, 'a picture is made of several drawings');
    for (const [, classes, width, height] of placed) {
      assert.equal(width, height);
      assert.ok(classes.split(' ').includes(`z${width}`), `a drawing ${width} wide needs the class z${width}`);
      assert.equal(home.split(`.scene .z${width}{stroke-width:`).length, 3, `the style gives z${width} a pen for wide and for narrow screens`);
    }
  }
  assert.ok(links(section('how')).includes('#words'), 'the story leads to the words it uses');
});

test('the four questions on the home page lead to the sections that answer them, each with a command the program has', () => {
  const does = section('does');
  const asked = [...does.matchAll(/<a class="card q" href="(#[a-z]+)"><svg class="i xl" aria-hidden="true"><use href="#i-[a-z]+"\/><\/svg><h3>[^<]+\?<\/h3><p>[^<]+<\/p><code>([^<]+)<\/code><\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(asked, [
    ['#checks', 'npx wasihit'],
    ['#reach', 'npx wasihit reach'],
    ['#guard', 'wasihit guard'],
    ['#recover', 'npx wasihit recover'],
  ]);
  assert.ok(links(does).includes('#scan'), 'and the list of what the agents load');
  // Each command is one the program's own help lists.
  const io = capture();
  assert.equal(main(['--help'], { stdout: io.stdout, stderr: io.stderr, env: {} }), 0);
  for (const [, command] of asked) {
    const word = command.replace(/^npx /, '').split(' ')[1];
    assert.ok(io.out.includes(word ? `\n  wasihit ${word} ` : '\n  wasihit [check] '), `the help does not list: ${command}`);
  }
});

test('the three steps and the legend on the home page match the program: one meaning for every word a result can start with', () => {
  const run = section('run');
  assert.ok(run.includes('<h2>Run it in three steps</h2>') && text(built.get('index.html')).includes('It takes three steps'));
  const steps = /<ol class="run ok">([\s\S]*?)<\/ol>/.exec(run);
  assert.ok(steps, 'the steps');
  assert.equal(items(steps[1]).length, 3);
  for (const step of items(steps[1])) assert.match(step, /^<svg class="i xl" aria-hidden="true"><use href="#i-[a-z]+"\/><\/svg><div><h3>[^<]+<\/h3><p>[\s\S]+<\/p><\/div>$/);
  assert.ok(steps[1].includes('<code>npx wasihit</code>'), 'the command to type');

  const legend = /<ul class="points legend">([\s\S]*?)<\/ul>/.exec(run);
  assert.ok(legend, 'the legend');
  const meanings = items(legend[1]).map((it) => /^<svg class="i l" aria-hidden="true"><use href="#i-[a-z]+"\/><\/svg><div><b>\[([A-Z]+)\]<\/b><span>[^<]{20,}\.<\/span><\/div>$/.exec(it)?.[1]);
  assert.deepEqual([...meanings].sort(), STATUS_ORDER.map((s) => s.toUpperCase()).sort());
  // The sample above the legend shows the first of them the way the program prints it.
  assert.ok(run.includes('<span class="ok">[CLEAR]</span>'));
});

test('the kinds of key the home page names are the groups "wasihit reach" prints, in its order and in its words', () => {
  const groups = GROUP_ORDER.map((g) => GROUPS[g]);
  const reach = section('reach');
  const chips = /<ul class="chips warn"[^>]*>([\s\S]*?)<\/ul>/.exec(reach);
  assert.ok(chips, 'the kinds of key');
  assert.deepEqual(items(chips[1]).map((it) => /^<svg class="i" aria-hidden="true"><use href="#i-[a-z]+"\/><\/svg>([^<]+)$/.exec(it)?.[1]), groups);
  // The sample under them is headed by groups under the same names.
  const sample = /<pre class="term">([\s\S]*?)<\/pre>/.exec(reach)[1].split('\n').map((l) => l.trim());
  assert.ok(sample.filter((l) => groups.includes(l)).length >= 2, 'the sample names at least two of the groups');
  // What the list of everything loaded holds: one drawing and one name each.
  const kinds = /<ul class="chips info"[^>]*>([\s\S]*?)<\/ul>/.exec(section('scan'));
  assert.ok(kinds, 'the kinds of thing listed');
  for (const it of items(kinds[1])) assert.match(it, /^<svg class="i" aria-hidden="true"><use href="#i-[a-z]+"\/><\/svg>[^<]+$/);
});

test('the words at the end of the home page have one drawing, one name and one sentence each, and explain the drawings on the cards', () => {
  const words = section('words');
  const groups = [...words.matchAll(/<div class="(bad|info|warn)">\s*<span class="tag \1">[^<]+<\/span>\s*<ul class="points">([\s\S]*?)<\/ul>\s*<\/div>/g)];
  assert.deepEqual(groups.map((g) => g[1]), ['bad', 'info', 'warn'], 'what can attack you, where it comes in, what is at stake');
  const entries = [];
  for (const [, tone, list] of groups) {
    for (const it of items(list)) {
      const m = /^<svg class="i" aria-hidden="true"><use href="#i-([a-z]+)"\/><\/svg><div><b>([^<]+)<\/b><span>([^<]+)<\/span><\/div>$/.exec(it);
      assert.ok(m, it);
      assert.match(m[3], /\.$/, `"${m[2]}" needs a whole sentence`);
      entries.push({ tone, icon: m[1], name: m[2] });
    }
  }
  assert.ok(entries.length >= 25, `${entries.length} words`);
  assert.equal(new Set(entries.map((e) => e.name)).size, entries.length, 'a word is explained once');
  assert.equal(new Set(entries.map((e) => e.icon)).size, entries.length, 'a drawing stands for one word');
  const of = (tone) => entries.filter((e) => e.tone === tone);
  // What is at stake: the groups "wasihit reach" prints, under the names it prints.
  assert.deepEqual(of('warn').map((e) => e.name), GROUP_ORDER.map((g) => GROUPS[g]));
  // The drawing on a card is among the words: what an incident came in through, and the weak spot a standing check looks for.
  for (const c of campaigns) {
    const door = cameThrough(c);
    if (door.through) assert.ok(of('info').some((e) => e.icon === door.icon), `${c.id}: the words do not explain the drawing "${door.icon}"`);
  }
  for (const check of BUILT_IN) assert.ok(of('bad').some((e) => e.icon === CHECK_ICONS[check.meta.id]), `${check.meta.id}: the words do not explain its drawing`);
});

test('each incident says what it came in through, with the same drawing on its card, in the list and on its own page', () => {
  const home = built.get('index.html');
  const list = built.get('incidents/index.html');
  for (const c of campaigns) {
    const door = cameThrough(c);
    assert.ok(Object.hasOwn(ICONS, door.icon), `${c.id}: there is no drawing named ${door.icon}`);
    const card = new RegExp(`<a class="card" href="incidents/${c.id}/">([\\s\\S]*?)</a>`).exec(home);
    assert.ok(card, `${c.id} has a card on the home page`);
    assert.ok(card[1].startsWith(`<span class="when">${drawn(door.icon, 'l')}<span><b>${door.words}</b>Reported `), `${c.id}: its card`);
    const line = new RegExp(`<a href="${c.id}/">([\\s\\S]*?)</a>`).exec(list);
    assert.ok(line && line[1].startsWith(`<span class="when">${drawn(door.icon)}${door.words}, reported `), `${c.id}: its line in the list`);
    const page = built.get(`incidents/${c.id}/index.html`);
    assert.ok(page.includes(`<p class="kicker">${drawn(door.icon)}Incident${door.through ? ` through ${door.through}` : ''}, reported `), `${c.id}: its own page`);
  }
  // A standing check is about the reader's own setup, and has a drawing chosen for it.
  for (const check of BUILT_IN) {
    const id = check.meta.id;
    const name = CHECK_ICONS[id];
    assert.ok(name && Object.hasOwn(ICONS, name), `${id} needs a drawing in CHECK_ICONS of scripts/build-site.mjs`);
    const card = new RegExp(`<a class="card" href="checks/${id}/">([\\s\\S]*?)</a>`).exec(home);
    assert.ok(card && card[1].startsWith(`<span class="when own">${drawn(name, 'l')}<span><b>Your own setup</b>Standing check</span>`), `${id}: its card`);
    assert.ok(list.includes(`<a href="../checks/${id}/"><span class="when own">${drawn(name)}Standing check</span>`), `${id}: its line in the list`);
    assert.ok(built.get(`checks/${id}/index.html`).includes(`<p class="kicker own">${drawn(name)}Standing check of your own setup`), `${id}: its own page`);
  }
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
