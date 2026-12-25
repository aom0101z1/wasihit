import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clearGitCaches, compileIgnore, findRepo, gitStatusOf, ignoredBy, parseGitConfig, readIndex, remotes } from '../src/util/git.mjs';
import { createEnv } from '../src/env.mjs';
import { git, hasGit, tmp, writeTree } from './helpers.mjs';

const ignores = (text, p) => ignoredBy([{ label: 't', file: 't', rules: compileIgnore(text) }], p).ignored;

test('ignore patterns follow git rules', () => {
  assert.equal(ignores('**/.claude/settings.local.json', '.claude/settings.local.json'), true);
  assert.equal(ignores('**/.claude/settings.local.json', 'apps/web/.claude/settings.local.json'), true);
  assert.equal(ignores('.claude/', '.claude/settings.local.json'), true);
  assert.equal(ignores('.claude', 'sub/.claude/settings.json'), true);
  assert.equal(ignores('/.claude', 'sub/.claude/settings.json'), false);
  assert.equal(ignores('*.local.json', '.claude/settings.local.json'), true);
  assert.equal(ignores('settings.local.json', '.claude/settings.local.json'), true);
  assert.equal(ignores('.claude/*\n!.claude/settings.json', '.claude/settings.json'), false);
  assert.equal(ignores('.claude/*\n!.claude/settings.json', '.claude/settings.local.json'), true);
  assert.equal(ignores('# comment\n\nnode_modules/', 'src/index.js'), false);
  assert.equal(ignores('.mcp.json', '.mcp.json'), true);
  assert.equal(ignores('doc/**/*.md', 'doc/a/b/c.md'), true);
  assert.equal(ignores('build/', 'build'), false, 'a directory-only pattern does not match a file of that name');
});

test('a backslash in an ignore pattern is an escape, not a path separator', () => {
  // Seen in a real global ignore file on Windows: git reads "\s" as a literal "s", so this
  // rule matches a file called ".claudesettings.local.json" and nothing else.
  const windowsStyle = '**/.claude\\settings.local.json';
  assert.equal(ignores(windowsStyle, '.claude/settings.local.json'), false);
  assert.equal(ignores(windowsStyle, '.claudesettings.local.json'), true);
});

test('higher-priority ignore files win, and an ignored folder hides what is inside', () => {
  const project = { label: 'project', file: 'p', rules: compileIgnore('!.claude/settings.local.json') };
  const machine = { label: 'machine', file: 'm', rules: compileIgnore('**/.claude/settings.local.json') };
  assert.equal(ignoredBy([project, machine], '.claude/settings.local.json').ignored, false);
  assert.deepEqual(ignoredBy([machine], '.claude/settings.local.json').by, 'machine');
  const folder = { label: 'project', file: 'p', rules: compileIgnore('.claude/\n!.claude/settings.json') };
  assert.equal(ignoredBy([folder], '.claude/settings.json').ignored, true, 'cannot re-include a file whose folder is ignored');
});

test('parses git config sections, including quoted subsections', () => {
  const cfg = parseGitConfig('[core]\n\texcludesFile = ~/.gitignore_global ; note\n[remote "origin"]\n\turl = https://user:tok@github.com/acme/app.git\n[extensions]\n\tobjectFormat = sha256\n');
  assert.deepEqual(cfg['core.excludesfile'], ['~/.gitignore_global']);
  assert.deepEqual(cfg['remote.origin.url'], ['https://user:tok@github.com/acme/app.git']);
  assert.deepEqual(cfg['extensions.objectformat'], ['sha256']);
});

test('reads tracked files straight from a real git index', { skip: !hasGit() && 'git is not installed' }, () => {
  const root = tmp();
  writeTree(root, {
    '.claude/settings.local.json': '{}',
    '.claude/settings.json': '{}',
    'src/deep/nested/file with spaces.txt': 'x',
    'README.md': 'hi',
    'untracked.txt': 'x',
  });
  git(root, 'init', '-q');
  git(root, 'remote', 'add', 'origin', 'https://someone:sekret@github.com/acme/app.git');
  git(root, 'add', '.claude/settings.local.json', 'src', 'README.md');

  for (const version of ['2', '3', '4']) {
    if (version !== '2') git(root, 'update-index', '--index-version', version);
    clearGitCaches();
    const repo = findRepo(path.join(root, 'src', 'deep'));
    assert.equal(repo.root, root);
    const index = readIndex(repo);
    assert.equal(index.partial, false, `index version ${version}`);
    assert.deepEqual([...index.paths].sort(), ['.claude/settings.local.json', 'README.md', 'src/deep/nested/file with spaces.txt'], `index version ${version}`);
  }
  clearGitCaches();
  assert.deepEqual(remotes(findRepo(root)), [{ name: 'origin', url: 'https://github.com/acme/app.git' }], 'credentials in a remote URL are not reported');
});

test('reads a large index with long shared prefixes (version 4 path compression)', { skip: !hasGit() && 'git is not installed' }, () => {
  const root = tmp();
  const files = {};
  for (let i = 0; i < 300; i++) files[`packages/some-long-package-name/src/components/widget-${String(i).padStart(3, '0')}/index.ts`] = String(i);
  writeTree(root, files);
  git(root, 'init', '-q');
  git(root, 'add', '.');
  git(root, 'update-index', '--index-version', '4');
  clearGitCaches();
  const index = readIndex(findRepo(root));
  assert.equal(index.paths.size, 300);
  assert.ok(index.paths.has('packages/some-long-package-name/src/components/widget-299/index.ts'));
});

test('gitStatusOf tells committed, unprotected and ignored files apart', { skip: !hasGit() && 'git is not installed' }, () => {
  const home = tmp();
  const root = path.join(home, 'work', 'app');
  writeTree(root, {
    '.claude/settings.local.json': '{}',
    '.claude/settings.json': '{}',
    '.mcp.json': '{}',
    'notes.md': 'x',
    '.gitignore': 'notes.md\n',
  });
  writeTree(home, { '.config/git/ignore': '**/.claude/settings.local.json\n' });
  git(root, 'init', '-q');
  git(root, 'add', '.claude/settings.json');
  clearGitCaches();
  const env = createEnv({ home, platform: process.platform });

  const committed = gitStatusOf(path.join(root, '.claude', 'settings.json'), env);
  assert.equal(committed.tracked, true);

  const machineOnly = gitStatusOf(path.join(root, '.claude', 'settings.local.json'), env);
  assert.equal(machineOnly.tracked, false);
  assert.equal(machineOnly.ignored, true);
  assert.equal(machineOnly.ignoredBy, 'machine');

  const unprotected = gitStatusOf(path.join(root, '.mcp.json'), env);
  assert.equal(unprotected.tracked, false);
  assert.equal(unprotected.ignored, false);

  const byProject = gitStatusOf(path.join(root, 'notes.md'), env);
  assert.equal(byProject.ignoredBy, 'project');

  assert.deepEqual(gitStatusOf(path.join(home, 'elsewhere.txt'), env), { inRepo: false });
});

test('a file that was force-added is tracked even though an ignore rule matches it', { skip: !hasGit() && 'git is not installed' }, () => {
  const home = tmp();
  const root = path.join(home, 'app');
  writeTree(root, { '.claude/settings.local.json': '{}', '.gitignore': '.claude/settings.local.json\n' });
  git(root, 'init', '-q');
  git(root, 'add', '-f', '.claude/settings.local.json');
  clearGitCaches();
  const st = gitStatusOf(path.join(root, '.claude', 'settings.local.json'), createEnv({ home }));
  assert.equal(st.tracked, true);
  assert.equal(st.ignored, true);
});

test('follows the .git file of a worktree to the real index', { skip: !hasGit() && 'git is not installed' }, () => {
  const base = tmp();
  const main = path.join(base, 'main');
  writeTree(main, { 'a.txt': 'a' });
  git(main, 'init', '-q');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'first');
  const wt = path.join(base, 'wt');
  git(main, 'worktree', 'add', '-q', wt);
  fs.writeFileSync(path.join(wt, 'b.txt'), 'b');
  git(wt, 'add', 'b.txt');
  clearGitCaches();
  const repo = findRepo(wt);
  assert.equal(repo.root, wt);
  assert.notEqual(repo.gitDir, repo.commonDir);
  assert.ok(readIndex(repo).paths.has('b.txt'));
});
