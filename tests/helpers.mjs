// Test helpers. Tests build throw-away folder trees in the system temp directory.
// (The tool itself never writes; only its tests do.)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const created = [];

/** A new empty temp folder, removed when the test process exits. */
export function tmp(prefix = 'wasihit-test-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  created.push(dir);
  return dir;
}

process.on('exit', () => {
  for (const dir of created) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
});

/**
 * Write a tree of files. Keys are POSIX-style relative paths; values are file contents
 * (objects are written as JSON).
 */
export function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2));
  }
  return root;
}

/**
 * Fake credentials, assembled at run time so that no credential-shaped text is stored in
 * this repository (which would set off secret scanners, including this tool's own).
 */
export const fake = {
  github: () => `gh${'p'}_${'aB3dE6gH9'.repeat(4)}`,
  anthropic: () => `sk-${'ant'}-api03-${'Zx9Qw7Er5Ty3'.repeat(3)}`,
  aws: () => `AK${'IA'}${'QWERTYUIOP123456'}`,
  google: () => `AI${'za'}${'Sy'}${'D4f6H8j0L2n4P6r8T0v2X4z6B8d0F2h4J'}`,
  stripe: () => `sk_${'live'}_${'4eC39HqLyjWDarjtT1zdp7dc'}`,
  n8n: () => `n8n_${'api'}_${'9f3c1a7b5d2e8f4a6c0b'}`,
  jwt: () => `ey${'J'}hbGciOiJIUzI1NiJ9.ey${'J'}zdWIiOiIxMjM0NTY3ODkwIn0.${'dozjgNryP4J3jVmNHl0w5N'}`,
  password: () => `Tr0ub4dor${'&'}3-horse`,
  dbUrl: () => `postgres://app:${'s3cr3t-Pa55w0rd'}@db.internal.example:5432/prod`,
};

export function hasGit() {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

let gitHome;

/**
 * Run git in a folder, isolated from the developer's own git configuration. That includes
 * the default ignore file (~/.config/git/ignore), which git reads even when the global
 * config file is redirected; a developer who has `.claude/settings.local.json` listed
 * there would otherwise see different results from everyone else.
 */
export function git(cwd, ...args) {
  gitHome ??= tmp('wasihit-githome-');
  return execFileSync('git', args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      HOME: gitHome,
      USERPROFILE: gitHome,
      XDG_CONFIG_HOME: path.join(gitHome, '.config'),
      GIT_CONFIG_GLOBAL: path.join(gitHome, '.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  }).toString();
}

/** Capture everything a function writes through the CLI's stdout/stderr. */
export function capture() {
  const out = [];
  const err = [];
  return {
    stdout: { write: (s) => out.push(String(s)), isTTY: false },
    stderr: { write: (s) => err.push(String(s)) },
    get out() {
      return out.join('');
    },
    get err() {
      return err.join('');
    },
  };
}
