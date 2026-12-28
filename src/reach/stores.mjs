// The places where developer tools keep credentials, and how to tell what is in each
// without showing it.
//
// Every entry answers three questions: is there something here, could a program running
// under this account use it as it is, and what would that let the program do. Readers
// return counts and states only. No value read here is kept, printed or returned.
//
// A wrong path costs nothing: a missing file is skipped. So where a tool's location
// differs between versions or platforms, every known location is listed.

import path from 'node:path';
import { isDir, isFile, listDir, readText } from '../util/fs.mjs';
import { readJson, isObject } from '../util/jsonc.mjs';
import { findSecrets, findSecretsInNamedValue, isPlaceholder } from '../util/secrets.mjs';
import { plural } from '../util/format.mjs';

export const GROUPS = {
  code: 'Code and servers',
  cloud: 'Cloud and hosting accounts',
  publish: 'Package publishing',
  ai: 'AI accounts',
  data: 'Databases',
  plain: 'Typed or saved in plain text',
  browser: 'Browsers and wallets',
};
export const GROUP_ORDER = Object.keys(GROUPS);

const text = (p, max = 512 * 1024) => readText(p, null, max) ?? '';
const count = (s, re) => (s.match(re) ?? []).length;
const open = (what, extra = {}) => ({ level: 'open', what, ...extra });
const guarded = (what, extra = {}) => ({ level: 'guarded', what, ...extra });
/** A value in a config line that is a real value, not a reference to a variable or an empty slot. */
const real = (v) => typeof v === 'string' && v.trim() !== '' && !isPlaceholder(v.trim().replace(/^["']|["']$/g, ''));
/** Lines of the form `name = value` or `name: value` whose value is real. */
function valuesOf(s, nameRe) {
  const out = [];
  for (const line of s.split(/\r?\n/)) {
    const m = /^\s*([^#;=:\s][^=:]*?)\s*[=:]\s*(.+?)\s*$/.exec(line);
    if (m && nameRe.test(m[1]) && real(m[2])) out.push(m[2]);
  }
  return out;
}

// ---------------------------------------------------------------------------------
// SSH

// The first line of a key file, put together here so that this source file does not itself
// look like a key to a secret scanner.
const keyLine = (kind) => `-----BEGIN ${kind}PRIVATE ${'KEY'}-----`;
const OPENSSH_KEY = keyLine('OPENSSH ');
const ENCRYPTED_KEY = keyLine('ENCRYPTED ');
const PEM_KEY = new RegExp(keyLine('(?:RSA |EC |DSA )?'));

/**
 * Whether a private key file is protected by a passphrase, from the first bytes of the
 * file. Only the header is read: it names the format and the cipher, not the key.
 * @returns {'open'|'guarded'|null} null when the file is not a private key
 */
export function privateKeyState(head) {
  if (typeof head !== 'string') return null;
  if (head.includes(OPENSSH_KEY)) {
    const body = head.split(OPENSSH_KEY)[1].replace(/[^A-Za-z0-9+/=]/g, '').slice(0, 96);
    const bytes = Buffer.from(body, 'base64');
    // "openssh-key-v1" and a zero byte, then the cipher name as a length-prefixed string.
    if (bytes.length < 24 || bytes.toString('latin1', 0, 14) !== 'openssh-key-v1') return null;
    const len = bytes.readUInt32BE(15);
    if (len < 1 || len > 32 || 19 + len > bytes.length) return null;
    return bytes.toString('latin1', 19, 19 + len) === 'none' ? 'open' : 'guarded';
  }
  if (head.includes(ENCRYPTED_KEY)) return 'guarded';
  if (PEM_KEY.test(head)) return /Proc-Type:\s*4,ENCRYPTED/.test(head) ? 'guarded' : 'open';
  const putty = /^PuTTY-User-Key-File-\d+:.*\r?\nEncryption:\s*(\S+)/.exec(head);
  if (putty) return putty[1] === 'none' ? 'open' : 'guarded';
  return null;
}

function sshKeys(dir) {
  const keys = [];
  for (const e of listDir(dir, null)) {
    if (/\.pub$|^known_hosts|^authorized_keys|^config$|^environment$|^allowed_signers/.test(e.name)) continue;
    const p = path.join(dir, e.name);
    if (!isFile(p)) continue;
    const state = privateKeyState(readText(p, null, 600));
    if (state) keys.push({ name: e.name, state });
  }
  if (keys.length === 0) return null;
  const bare = keys.filter((k) => k.state === 'open');
  const safe = keys.length - bare.length;
  const names = bare.slice(0, 4).map((k) => k.name).join(', ') + (bare.length > 4 ? '…' : '');
  if (bare.length === 0) {
    return guarded(`${plural(keys.length, 'private key')}, ${keys.length === 1 ? 'protected' : 'all protected'} by a passphrase`, {
      fix: 'Nothing to change. A key with a passphrase can still be used by any program while it is loaded in ssh-agent, so do not keep it loaded longer than you need.',
    });
  }
  return open(`${plural(bare.length, 'private key')} without a passphrase (${names})${safe ? `; ${safe} more protected by a passphrase` : ''}`, { n: bare.length });
}

// ---------------------------------------------------------------------------------
// Readers for single files. Each takes the path and returns null, open(…) or guarded(…).

/** Sections of an INI file: name -> Map(key -> value). */
function ini(s) {
  const out = new Map();
  let cur = null;
  for (const line of s.split(/\r?\n/)) {
    const sec = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (sec) {
      cur = new Map();
      out.set(sec[1].trim(), cur);
      continue;
    }
    const kv = /^\s*([A-Za-z_][\w-]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (kv && cur) cur.set(kv[1].toLowerCase(), kv[2]);
  }
  return out;
}

function awsFolder(dir) {
  let longLived = 0;
  let temporary = 0;
  for (const name of ['credentials', 'config']) {
    for (const keys of ini(text(path.join(dir, name))).values()) {
      if (!real(keys.get('aws_secret_access_key'))) continue;
      if (real(keys.get('aws_session_token'))) temporary += 1;
      else longLived += 1;
    }
  }
  const sessions = listDir(path.join(dir, 'sso', 'cache'), null).filter((e) => e.name.endsWith('.json')).length;
  const parts = [];
  if (longLived) parts.push(`${plural(longLived, 'profile')} with long-lived access keys`);
  if (temporary) parts.push(`${plural(temporary, 'profile')} with temporary keys`);
  if (sessions) parts.push(`${plural(sessions, 'cached sign-in session')} (these expire)`);
  if (parts.length === 0) return null;
  return open(parts.join('; '), { n: longLived + temporary + (sessions ? 1 : 0) });
}

function gcloudFolder(dir) {
  const parts = [];
  const adc = readJson(path.join(dir, 'application_default_credentials.json'), null);
  if (isObject(adc)) parts.push(adc.type === 'service_account' ? 'a service-account key as application default credentials' : 'application default credentials (a refresh token that does not expire by itself)');
  if (isFile(path.join(dir, 'credentials.db'))) parts.push("gcloud's saved sign-ins");
  const legacy = listDir(path.join(dir, 'legacy_credentials'), null).filter((e) => e.isDirectory()).length;
  if (legacy && !parts.includes("gcloud's saved sign-ins")) parts.push(`${plural(legacy, 'saved account')}`);
  return parts.length ? open(parts.join('; ')) : null;
}

function azureFolder(dir) {
  const has = (n) => isFile(path.join(dir, n));
  const plain = ['msal_token_cache.json', 'service_principal_entries.json', 'accessTokens.json'].filter(has);
  if (plain.length) return open(`sign-in tokens in plain files (${plain.join(', ')})`);
  if (has('msal_token_cache.bin') || has('service_principal_entries.bin')) {
    return guarded('sign-in tokens, encrypted for your Windows account. A program running as you can ask Windows to decrypt them; one that only copies files cannot use them');
  }
  return null;
}

function kubeConfig(file) {
  const s = text(file);
  if (!s) return null;
  const secrets = count(s, /^\s*(?:token|client-key-data|password):\s*\S+/gm);
  const clusters = count(s, /^\s*-?\s*cluster:\s*$/gm);
  const where = clusters ? `${plural(clusters, 'cluster')}` : 'cluster access';
  if (secrets) return open(`${where}; ${plural(secrets, 'credential')} written in the file`, { n: secrets });
  if (/^\s*exec:\s*$/m.test(s) || /^\s*client-key:\s*\S+/m.test(s)) {
    return guarded(`${where}; sign-in goes through a helper program or a separate key file, with no token in this file`, { fix: 'Nothing to change in this file.' });
  }
  return null;
}

function dockerConfig(file) {
  const json = readJson(file, null);
  if (!isObject(json)) return null;
  const auths = isObject(json.auths) ? Object.values(json.auths) : [];
  const inFile = auths.filter((a) => isObject(a) && (real(a.auth) || real(a.identitytoken))).length;
  if (inFile) return open(`${plural(inFile, 'registry login')} written in the file`, { n: inFile });
  if (auths.length && (json.credsStore || isObject(json.credHelpers))) {
    return guarded(`${plural(auths.length, 'registry login')}, kept in the system credential store`, { fix: 'Nothing to move: the system credential store is the right place for them.' });
  }
  return null;
}

const lineCount = (re, what) => (file) => {
  const n = count(text(file), re);
  return n ? open(what(n), { n }) : null;
};

/** `//registry.example/:_authToken=VALUE`, or the same key without a registry in front. */
function npmrc(file) {
  let n = 0;
  for (const line of text(file).split(/\r?\n/)) {
    const m = /^\s*(?:\/\/[^=\s]*:)?_(?:authToken|auth|password)\s*=\s*(.+?)\s*$/.exec(line);
    if (m && real(m[1])) n += 1;
  }
  return n ? open(`${plural(n, 'registry token')}`, { n }) : null;
}

function jsonHas(pick, what) {
  return (file) => {
    const json = readJson(file, null);
    if (!isObject(json)) return null;
    const n = pick(json);
    return n ? open(what(n), { n }) : null;
  };
}

function ghHosts(file) {
  const s = text(file);
  if (!s.trim()) return null;
  const n = count(s, /^\s*oauth_token:\s*\S+/gm);
  if (n) return open(`${plural(n, 'token')} written in the file instead of the system credential store`, { n });
  if (!/^\S[^:\n]*:\s*$/m.test(s)) return null;
  return guarded('signed in; the token is in the system credential store', {
    fix: 'Nothing to move: that is the right place for it. Any program can still ask gh for the token (gh auth token), so sign out (gh auth logout) on a machine you stop using.',
  });
}

function mavenSettings(file) {
  const s = text(file);
  const plain = count(s, /<password>\s*[^<{\s][^<]*<\/password>/g);
  const encrypted = count(s, /<password>\s*\{[^<]*<\/password>/g);
  if (plain) return open(`${plural(plain, 'password')} in plain text${encrypted ? `; ${encrypted} more encrypted` : ''}`, { n: plain });
  if (!encrypted) return null;
  return guarded(`${plural(encrypted, 'password')}, encrypted with a master password kept in the same folder`, {
    fix: 'The master password sits in settings-security.xml next to this file, so the encryption only helps against a copy of this one file. Pass repository passwords from the environment at release time.',
  });
}

function gradleProperties(file) {
  let n = 0;
  for (const line of text(file).split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][\w.-]*)\s*[=:]\s*(.+?)\s*$/.exec(line);
    if (m && findSecretsInNamedValue(m[1].replace(/\./g, '_'), m[2]).length) n += 1;
  }
  return n ? open(`${plural(n, 'password or key')}`, { n }) : null;
}

function nugetConfig(file) {
  const s = text(file);
  const plain = count(s, /key\s*=\s*"ClearTextPassword"/gi);
  if (plain) return open(`${plural(plain, 'password')} in plain text`, { n: plain });
  const enc = count(s, /key\s*=\s*"Password"/gi);
  return enc ? guarded(`${plural(enc, 'password')}, encrypted for your Windows account`, { fix: 'Nothing to change.' }) : null;
}

function composerAuth(file) {
  const json = readJson(file, null);
  if (!isObject(json)) return null;
  let n = 0;
  for (const k of ['http-basic', 'github-oauth', 'gitlab-oauth', 'gitlab-token', 'bitbucket-oauth', 'bearer']) if (isObject(json[k])) n += Object.keys(json[k]).length;
  return n ? open(`${plural(n, 'saved login')}`, { n }) : null;
}

function firebaseTools(file) {
  const json = readJson(file, null);
  if (!isObject(json)) return null;
  let n = isObject(json.tokens) && real(json.tokens.refresh_token) ? 1 : 0;
  if (Array.isArray(json.additionalAccounts)) n += json.additionalAccounts.filter((a) => isObject(a) && isObject(a.tokens) && real(a.tokens.refresh_token)).length;
  return n ? open(`signed in with ${plural(n, 'Google account')}: a refresh token for each, which does not expire by itself`, { n }) : null;
}

function stripeConfig(file) {
  const s = text(file);
  const live = valuesOf(s, /^live_mode_api_key$/).length;
  const test = valuesOf(s, /^test_mode_api_key$/).length;
  if (!live && !test) return null;
  return open([live ? `${plural(live, 'live-mode key')}` : null, test ? `${plural(test, 'test-mode key')}` : null].filter(Boolean).join(' and '), { n: live + test });
}

const exists = (what) => (file) => (isFile(file) ? open(what) : null);

function secretsInText(files, env, one, many) {
  let total = 0;
  const distinct = new Set();
  const lines = [];
  for (const file of files) {
    const s = readText(file, null);
    if (!s) continue;
    const found = findSecrets(s);
    if (found.length === 0) continue;
    total += found.length;
    for (const f of found) distinct.add(f.fingerprint);
    lines.push(`${env.display(file)}: ${plural(found.length, one, many)}`);
  }
  return total ? { total, distinct: distinct.size, lines } : null;
}

// ---------------------------------------------------------------------------------
// The catalogue

/**
 * @typedef {object} Store
 * @property {string} id
 * @property {string} group      a key of GROUPS
 * @property {string} name
 * @property {string[]} paths    candidate locations; `~`, %APPDATA% and %LOCALAPPDATA% are expanded
 * @property {(p:string, env:object)=>({level:'open'|'guarded', what:string, n?:number, lines?:string[]}|null)} read
 * @property {boolean} [dir]     `paths` are folders
 * @property {string} can        what a program holding it could do, completing "It could …"
 * @property {string} fix        the most useful single thing to do about it
 */

/** @type {Store[]} */
export const STORES = [
  // --- code and servers
  {
    id: 'ssh',
    group: 'code',
    name: 'SSH keys',
    paths: ['~/.ssh'],
    dir: true,
    read: sshKeys,
    can: 'log in to every server and git host that trusts these keys',
    fix: 'Give each key a passphrase: ssh-keygen -p -f <key file>. The file is then useless to anyone who only copies it.',
  },
  {
    id: 'git-credentials',
    group: 'code',
    name: 'git saved logins',
    paths: ['~/.git-credentials', '~/.config/git/credentials'],
    read: lineCount(/^[a-z][a-z0-9+.-]*:\/\/[^:@/\s]*:[^@\s]+@/gim, (n) => `${plural(n, 'login')} with the password or token in plain text`),
    can: 'read and push to every repository those logins can reach',
    fix: 'Switch git to a helper that keeps logins in the system credential store (Git Credential Manager, osxkeychain or libsecret) instead of "store", then delete this file.',
  },
  {
    id: 'github-cli',
    group: 'code',
    name: 'GitHub CLI',
    paths: ['%APPDATA%/GitHub CLI/hosts.yml', '~/.config/gh/hosts.yml'],
    read: ghHosts,
    can: "act as you on GitHub within the token's scopes: read private repositories, push code, open and merge pull requests",
    fix: 'Sign in again so the token goes to the system credential store: gh auth logout, then gh auth login.',
  },
  {
    id: 'gitlab-cli',
    group: 'code',
    name: 'GitLab CLI',
    paths: ['~/.config/glab-cli/config.yml', '~/Library/Application Support/glab-cli/config.yml', '%APPDATA%/glab-cli/config.yml'],
    read: (file) => {
      const n = valuesOf(text(file), /^token$/).filter((v) => !/^!!null/.test(v)).length;
      return n ? open(`${plural(n, 'token')} written in the file`, { n }) : null;
    },
    can: "act as you on GitLab within the token's scopes",
    fix: 'Remove the tokens you do not use (glab auth logout) and give the ones you keep the narrowest scopes.',
  },
  {
    id: 'netrc',
    group: 'code',
    name: '.netrc logins',
    paths: ['~/.netrc', '~/_netrc'],
    read: lineCount(/\bpassword\s+\S+/g, (n) => `${plural(n, 'login')} with the password in plain text`),
    can: 'log in to every host listed in it, which often means git hosts, Heroku and package indexes',
    fix: 'Move these logins to a credential helper, or to environment variables set only where they are needed, and delete the entries.',
  },

  // --- cloud and hosting
  {
    id: 'aws',
    group: 'cloud',
    name: 'AWS',
    paths: ['~/.aws'],
    dir: true,
    read: awsFolder,
    can: 'act in your AWS accounts with whatever those keys are allowed to do',
    fix: 'Replace long-lived keys with short-lived sign-in (IAM Identity Center: aws configure sso, then aws sso login). Then delete the keys from the file and in the AWS console.',
  },
  {
    id: 'gcloud',
    group: 'cloud',
    name: 'Google Cloud',
    paths: ['%APPDATA%/gcloud', '~/.config/gcloud'],
    dir: true,
    read: gcloudFolder,
    can: 'act in your Google Cloud projects as you',
    fix: 'Revoke them when you are not using them: gcloud auth application-default revoke, and gcloud auth revoke.',
  },
  {
    id: 'azure',
    group: 'cloud',
    name: 'Azure',
    paths: ['~/.azure'],
    dir: true,
    read: azureFolder,
    can: 'act in your Azure subscriptions as you',
    fix: 'Run az logout when you are not using it, and az account clear to drop the cached tokens.',
  },
  {
    id: 'kubernetes',
    group: 'cloud',
    name: 'Kubernetes',
    paths: ['~/.kube/config'],
    read: kubeConfig,
    can: 'control the clusters whose credentials are in the file',
    fix: "Prefer sign-in through your cloud provider's helper (the \"exec\" form of a user entry), which leaves no long-lived token in the file.",
  },
  {
    id: 'docker',
    group: 'cloud',
    name: 'Docker registries',
    paths: ['~/.docker/config.json'],
    read: dockerConfig,
    can: 'pull from and push to those registries as you',
    fix: 'Set a credential store ("credsStore" in the same file: desktop, osxkeychain, wincred, pass or secretservice), then docker logout and docker login again.',
  },
  {
    id: 'terraform',
    group: 'cloud',
    name: 'Terraform Cloud',
    paths: ['%APPDATA%/terraform.d/credentials.tfrc.json', '~/.terraform.d/credentials.tfrc.json'],
    read: jsonHas(
      (j) => (isObject(j.credentials) ? Object.keys(j.credentials).length : 0),
      (n) => `${plural(n, 'saved token')}`,
    ),
    can: 'read and change your Terraform workspaces and their state, which often holds more credentials',
    fix: 'terraform logout removes the token. Sign in again only on the machines that need it.',
  },
  {
    id: 'pulumi',
    group: 'cloud',
    name: 'Pulumi',
    paths: ['~/.pulumi/credentials.json'],
    read: jsonHas(
      (j) => (isObject(j.accessTokens) ? Object.values(j.accessTokens).filter(real).length : 0),
      (n) => `${plural(n, 'saved token')}`,
    ),
    can: 'manage your Pulumi stacks and read their secrets',
    fix: 'pulumi logout removes the token.',
  },
  {
    id: 'vercel',
    group: 'cloud',
    name: 'Vercel',
    paths: ['%APPDATA%/com.vercel.cli/Data/auth.json', '~/Library/Application Support/com.vercel.cli/auth.json', '~/.local/share/com.vercel.cli/auth.json', '~/.vercel/auth.json', '~/.now/auth.json'],
    read: jsonHas(
      (j) => (real(j.token) ? 1 : 0),
      () => 'a saved account token',
    ),
    can: 'deploy to your Vercel projects and read their settings, environment variables included',
    fix: 'vercel logout removes the token.',
  },
  {
    id: 'netlify',
    group: 'cloud',
    name: 'Netlify',
    paths: ['%APPDATA%/netlify/Config/config.json', '~/Library/Preferences/netlify/config.json', '~/.config/netlify/config.json', '~/.netlify/config.json'],
    read: jsonHas(
      (j) => (isObject(j.users) ? Object.values(j.users).filter((u) => isObject(u) && isObject(u.auth) && real(u.auth.token)).length : 0),
      (n) => `${plural(n, 'saved account token')}`,
    ),
    can: 'deploy to and change your Netlify sites',
    fix: 'netlify logout removes the token.',
  },
  {
    id: 'fly',
    group: 'cloud',
    name: 'Fly.io',
    paths: ['~/.fly/config.yml'],
    read: (file) => (valuesOf(text(file), /^access_token$/).length ? open('a saved account token') : null),
    can: 'deploy to and change your Fly.io apps',
    fix: 'fly auth logout removes the token.',
  },
  {
    id: 'firebase',
    group: 'cloud',
    name: 'Firebase CLI',
    paths: ['~/.config/configstore/firebase-tools.json'],
    read: firebaseTools,
    can: 'act in every Firebase and Google Cloud project those accounts can reach: databases, hosting, functions and users',
    fix: 'firebase logout removes the tokens (firebase login:list shows which accounts are signed in). Sign in again only when you deploy.',
  },
  {
    id: 'supabase',
    group: 'cloud',
    name: 'Supabase CLI',
    paths: ['~/.supabase/access-token'],
    read: exists('a saved access token'),
    can: 'manage your Supabase projects, their databases included',
    fix: 'supabase logout removes the token.',
  },
  {
    id: 'cloudflare',
    group: 'cloud',
    name: 'Cloudflare Wrangler',
    paths: ['%APPDATA%/xdg.config/.wrangler/config/default.toml', '~/Library/Preferences/.wrangler/config/default.toml', '~/.config/.wrangler/config/default.toml', '~/.wrangler/config/default.toml'],
    read: (file) => (valuesOf(text(file), /^(?:oauth_token|refresh_token|api_token)$/).length ? open('a saved sign-in token') : null),
    can: 'deploy Workers and change the Cloudflare resources the token covers',
    fix: 'wrangler logout removes the token.',
  },
  {
    id: 'stripe',
    group: 'cloud',
    name: 'Stripe CLI',
    paths: ['~/.config/stripe/config.toml', '%APPDATA%/stripe/config.toml'],
    read: stripeConfig,
    can: 'read and change data in your Stripe account with the saved keys',
    fix: 'stripe logout removes the saved keys.',
  },
  {
    id: 'railway',
    group: 'cloud',
    name: 'Railway',
    paths: ['~/.railway/config.json'],
    read: jsonHas(
      (j) => (isObject(j.user) && real(j.user.token) ? 1 : 0),
      () => 'a saved account token',
    ),
    can: 'deploy to and change your Railway projects',
    fix: 'railway logout removes the token.',
  },
  {
    id: 'digitalocean',
    group: 'cloud',
    name: 'DigitalOcean',
    paths: ['%APPDATA%/doctl/config.yaml', '~/Library/Application Support/doctl/config.yaml', '~/.config/doctl/config.yaml'],
    read: (file) => (valuesOf(text(file), /^access-token$/).length ? open('a saved account token') : null),
    can: "control your DigitalOcean account within the token's scopes",
    fix: 'Remove it when you are not using it: doctl auth remove --context default.',
  },

  // --- package publishing
  {
    id: 'npm',
    group: 'publish',
    name: 'npm',
    paths: ['~/.npmrc'],
    read: npmrc,
    can: 'publish new versions of your packages, or read private ones, depending on the token. Stolen npm tokens are how the package worms of 2025 spread from one maintainer to the next',
    fix: 'npm token list shows your tokens: revoke the ones you do not need. For releases, publish from CI with trusted publishing, so that no publish token sits on a laptop.',
  },
  {
    id: 'yarn',
    group: 'publish',
    name: 'Yarn',
    paths: ['~/.yarnrc.yml'],
    read: (file) => {
      const n = valuesOf(text(file), /^npmAuth(?:Token|Ident)$/).length;
      return n ? open(`${plural(n, 'registry token')}`, { n }) : null;
    },
    can: 'publish new versions of your packages, or read private ones, depending on the token',
    fix: 'Remove the token from the file and publish from CI instead.',
  },
  {
    id: 'pypi',
    group: 'publish',
    name: 'PyPI',
    paths: ['~/.pypirc'],
    read: (file) => {
      const n = valuesOf(text(file), /^password$/).length;
      return n ? open(`${plural(n, 'upload password or token')}`, { n }) : null;
    },
    can: 'publish new versions of your Python packages',
    fix: 'Use a token limited to one project, or trusted publishing from CI, and delete the token from this file.',
  },
  {
    id: 'poetry',
    group: 'publish',
    name: 'Poetry',
    paths: ['%APPDATA%/pypoetry/auth.toml', '~/Library/Application Support/pypoetry/auth.toml', '~/.config/pypoetry/auth.toml'],
    read: (file) => {
      const n = valuesOf(text(file), /^(?:password|token|[\w.-]*token[\w.-]*)$/i).length;
      return n ? open(`${plural(n, 'saved password or token')}`, { n }) : null;
    },
    can: 'publish new versions of your Python packages, or read private indexes',
    fix: 'Let Poetry keep them in the system keyring (its default when one is available), and delete this file.',
  },
  {
    id: 'cargo',
    group: 'publish',
    name: 'crates.io',
    paths: ['~/.cargo/credentials.toml', '~/.cargo/credentials'],
    read: (file) => {
      const n = valuesOf(text(file), /^token$/).length;
      return n ? open(`${plural(n, 'registry token')}`, { n }) : null;
    },
    can: 'publish new versions of your crates',
    fix: 'cargo logout removes the token. Create the next one with only the scopes you need.',
  },
  {
    id: 'rubygems',
    group: 'publish',
    name: 'RubyGems',
    paths: ['~/.gem/credentials', '~/.local/share/gem/credentials'],
    read: lineCount(/^:?\w*api_key:\s*\S+/gm, (n) => `${plural(n, 'API key')}`),
    can: 'publish new versions of your gems',
    fix: 'gem signout removes the key.',
  },
  {
    id: 'maven',
    group: 'publish',
    name: 'Maven',
    paths: ['~/.m2/settings.xml'],
    read: mavenSettings,
    can: 'publish artifacts, or read private repositories, with those passwords',
    fix: 'Pass repository passwords from the environment at release time, or encrypt them with mvn --encrypt-password.',
  },
  {
    id: 'gradle',
    group: 'publish',
    name: 'Gradle',
    paths: ['~/.gradle/gradle.properties'],
    read: gradleProperties,
    can: 'publish artifacts or sign releases with the values saved there',
    fix: 'Pass these values from the environment at release time instead of keeping them in the file.',
  },
  {
    id: 'nuget',
    group: 'publish',
    name: 'NuGet',
    paths: ['%APPDATA%/NuGet/NuGet.Config', '~/.nuget/NuGet/NuGet.Config', '~/.config/NuGet/NuGet.Config'],
    read: nugetConfig,
    can: 'publish packages, or read private feeds',
    fix: 'Remove the plain-text password and add the source again without the plain-text option.',
  },
  {
    id: 'composer',
    group: 'publish',
    name: 'Composer',
    paths: ['%APPDATA%/Composer/auth.json', '~/.composer/auth.json', '~/.config/composer/auth.json'],
    read: composerAuth,
    can: "read private packages, and act on the linked GitHub or GitLab account within the token's scopes",
    fix: 'Remove the logins you do not use from the file, and give the rest read-only scopes.',
  },

  // --- AI accounts (the three agent logins are added in index.mjs, where their folders are known)
  {
    id: 'copilot',
    group: 'ai',
    name: 'GitHub Copilot',
    paths: ['%LOCALAPPDATA%/github-copilot/apps.json', '%LOCALAPPDATA%/github-copilot/hosts.json', '~/.config/github-copilot/apps.json', '~/.config/github-copilot/hosts.json'],
    read: lineCount(/"oauth_token"\s*:\s*"[^"]+"/g, () => 'a saved sign-in token'),
    can: 'use your Copilot subscription',
    fix: 'Sign out of Copilot in the editor on machines you no longer use.',
  },
  {
    id: 'huggingface',
    group: 'ai',
    name: 'Hugging Face',
    paths: ['~/.cache/huggingface/token', '~/.huggingface/token'],
    read: exists('a saved access token'),
    can: 'read your private models and datasets, and publish under your name if the token can write',
    fix: 'Sign out (huggingface-cli logout) and sign in with a fine-grained, read-only token.',
  },
  {
    id: 'kaggle',
    group: 'ai',
    name: 'Kaggle',
    paths: ['~/.kaggle/kaggle.json'],
    read: exists('an API key'),
    can: "use your Kaggle account's API",
    fix: 'Delete kaggle.json when you are not using it, and create a new key from your account page when you need one.',
  },

  // --- databases
  {
    id: 'pgpass',
    group: 'data',
    name: 'PostgreSQL password file',
    paths: ['~/.pgpass', '%APPDATA%/postgresql/pgpass.conf'],
    read: lineCount(/^[^#\s][^\n]*:[^:\n]+$/gm, (n) => `${plural(n, 'database login')} with the password in plain text`),
    can: 'connect to the databases listed in it',
    fix: 'Remove the entries for production databases, and fetch those passwords only when you need them.',
  },
  {
    id: 'mycnf',
    group: 'data',
    name: 'MySQL client file',
    paths: ['~/.my.cnf'],
    read: (file) => {
      const n = valuesOf(text(file), /^password$/).length;
      return n ? open(`${plural(n, 'database password')} in plain text`, { n }) : null;
    },
    can: 'connect to the databases it is for',
    fix: 'Remove the password from the file and use mysql_config_editor, or type it when asked.',
  },
];

// ---------------------------------------------------------------------------------
// Stores that need more than one file

const HISTORY_FILES = [
  '~/.bash_history',
  '~/.zsh_history',
  '~/.zhistory',
  '~/.local/share/fish/fish_history',
  '%APPDATA%/Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt',
  '~/.local/share/powershell/PSReadLine/ConsoleHost_history.txt',
  '~/.psql_history',
  '~/.mysql_history',
  '~/.rediscli_history',
];

const PROFILE_FILES = [
  '~/.bashrc',
  '~/.bash_profile',
  '~/.profile',
  '~/.zshrc',
  '~/.zshenv',
  '~/.zprofile',
  '~/.config/fish/config.fish',
  '~/Documents/PowerShell/Microsoft.PowerShell_profile.ps1',
  '~/Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1',
  '~/OneDrive/Documents/PowerShell/Microsoft.PowerShell_profile.ps1',
  '~/OneDrive/Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1',
];

const existing = (env, list) => list.map((p) => env.expand(p)).filter((p) => p && isFile(p));

export function shellHistory(env) {
  const found = secretsInText(existing(env, HISTORY_FILES), env, 'command with a credential', 'commands with a credential');
  if (!found) return null;
  return {
    id: 'shell-history',
    group: 'plain',
    name: 'Command history',
    path: null,
    level: 'open',
    n: found.distinct,
    what: `${plural(found.total, 'credential')} typed or pasted on a command line (${found.distinct} distinct), still in your shell history`,
    lines: found.lines,
    can: 'reuse those passwords and tokens',
    fix: 'Change the credentials that appear there, then delete those lines from the history file. From now on pass a secret through an environment variable or a prompt, not as an argument.',
  };
}

export function shellProfiles(env) {
  const found = secretsInText(existing(env, PROFILE_FILES), env, 'credential');
  if (!found) return null;
  return {
    id: 'shell-profiles',
    group: 'plain',
    name: 'Shell start-up files',
    path: null,
    level: 'open',
    n: found.distinct,
    what: `${plural(found.total, 'credential')} written in the files your shell loads at every start`,
    lines: found.lines,
    can: 'read the keys every terminal on this machine starts with',
    fix: 'Have the start-up file fetch the value from the system credential store or a secrets manager instead of holding it.',
  };
}

export function sessionVariables(env) {
  const names = env.secretEnvNames ?? [];
  if (names.length === 0) return null;
  return {
    id: 'environment',
    group: 'plain',
    name: 'Environment variables of this session',
    path: null,
    level: 'open',
    n: names.length,
    what: `${plural(names.length, 'variable')} whose name says it holds a credential: ${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}`,
    can: 'copy them: a program started from this session receives these variables unless the agent removes them first',
    fix: 'Set a key only in the terminal that needs it, not for every session.',
  };
}

/** A project's file of keys (.env, .env.local…), and the templates that hold no real values. */
export const ENV_FILE = /^\.env(?:\.[\w.-]+)?$/;
export const ENV_TEMPLATE = /\.(?:example|sample|template|dist|defaults|schema|test)$/i;

/** .env files at the top of each project folder. `tracked(file)` says whether git has the file committed. */
export function projectEnvFiles(env, projects, tracked) {
  let total = 0;
  let files = 0;
  let committed = 0;
  const folders = new Set();
  const lines = [];
  for (const p of projects) {
    if (!p.exists) continue;
    for (const e of listDir(p.root, null)) {
      if (!ENV_FILE.test(e.name) || ENV_TEMPLATE.test(e.name)) continue;
      const file = path.join(p.root, e.name);
      if (!isFile(file)) continue;
      let n = 0;
      for (const line of text(file).split(/\r?\n/)) {
        const m = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/.exec(line);
        if (m && findSecretsInNamedValue(m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')).length) n += 1;
      }
      if (n === 0) continue;
      total += n;
      files += 1;
      folders.add(p.root);
      const inGit = tracked(file);
      if (inGit) committed += 1;
      lines.push(`${env.display(file)}: ${plural(n, 'credential')}${inGit ? ', and the file is committed to git' : ''}`);
    }
  }
  if (total === 0) return null;
  return {
    id: 'dotenv',
    group: 'plain',
    name: 'Project .env files',
    path: null,
    level: 'open',
    n: total,
    what: `${plural(total, 'credential')} in ${plural(files, '.env file')} across ${plural(folders.size, 'project folder')}${committed ? `; ${plural(committed, 'of those files is', 'of those files are')} committed to git` : ''}`,
    lines,
    can: 'read the keys your projects run with: databases, payment and AI providers',
    fix: 'Keep production values out of .env files on a laptop: use development keys with low limits. Check that every .env file is ignored by git.',
  };
}

// --- browsers

const CHROMIUM = [
  ['Chrome', ['%LOCALAPPDATA%/Google/Chrome/User Data', '~/Library/Application Support/Google/Chrome', '~/.config/google-chrome']],
  ['Edge', ['%LOCALAPPDATA%/Microsoft/Edge/User Data', '~/Library/Application Support/Microsoft Edge', '~/.config/microsoft-edge']],
  ['Brave', ['%LOCALAPPDATA%/BraveSoftware/Brave-Browser/User Data', '~/Library/Application Support/BraveSoftware/Brave-Browser', '~/.config/BraveSoftware/Brave-Browser']],
  ['Chromium', ['%LOCALAPPDATA%/Chromium/User Data', '~/Library/Application Support/Chromium', '~/.config/chromium']],
  ['Vivaldi', ['%LOCALAPPDATA%/Vivaldi/User Data', '~/Library/Application Support/Vivaldi', '~/.config/vivaldi']],
  ['Arc', ['~/Library/Application Support/Arc/User Data']],
  ['Opera', ['%APPDATA%/Opera Software/Opera Stable', '~/Library/Application Support/com.operasoftware.Opera', '~/.config/opera']],
];
const FIREFOX = ['%APPDATA%/Mozilla/Firefox/Profiles', '~/Library/Application Support/Firefox/Profiles', '~/.mozilla/firefox'];
/** The folders browsers() looks into, for the guard. */
export const BROWSER_ROOTS = [...CHROMIUM.flatMap(([, roots]) => roots), ...FIREFOX];
/** The places walletFiles() looks at, for the guard. A test keeps the two in step. */
export const WALLET_PLACES = [
  '~/.config/solana/id.json',
  '~/.sui/sui_config/sui.keystore',
  '~/.aptos/config.yaml',
  '~/.near-credentials',
  '~/.foundry/keystores',
  '~/.ethereum/keystore',
  '%APPDATA%/Exodus/exodus.wallet',
  '~/Library/Application Support/Exodus/exodus.wallet',
  '~/.config/Exodus/exodus.wallet',
  '%APPDATA%/Electrum/wallets',
  '~/.electrum/wallets',
];

/** Browser wallets by Chrome Web Store id. The same ids are used by every Chromium browser. */
export const WALLET_EXTENSIONS = {
  nkbihfbeogaeaoehlefnkodbefgpgknn: 'MetaMask',
  bfnaelmomeimhlpmgjnjophhpkkoljpa: 'Phantom',
  hnfanknocfeofbddgcijnmhnfnkdnaad: 'Coinbase Wallet',
  egjidjbpglichdcondbcbdnbeeppgdph: 'Trust Wallet',
  acmacodkjbdgmoleebolmdjonilkdbch: 'Rabby',
  dmkamcknogkgcdfhhbddcghachkejeap: 'Keplr',
  mcohilncbfahbmgdjkbpemcciiolgcge: 'OKX Wallet',
  bhhhlbepdkbapadjdnnojkbgioiodbic: 'Solflare',
  fnjhmkhhmkbjkkabndcnnogagogbneec: 'Ronin Wallet',
  ibnejdfjmmkpcnlpebklmnkoeoihofec: 'TronLink',
  aflkmfhebedbjioipglgcbcmnbpgliof: 'Backpack',
};

/** Profile folders of one Chromium browser: `Default`, `Profile 1`… or the folder itself (Opera). */
function chromiumProfiles(root) {
  const out = [];
  if (isFile(path.join(root, 'Login Data'))) out.push(root);
  for (const e of listDir(root, null)) {
    if (!e.isDirectory() || !(e.name === 'Default' || /^Profile \d+$/.test(e.name))) continue;
    const p = path.join(root, e.name);
    if (isFile(path.join(p, 'Login Data')) || isFile(path.join(p, 'Network', 'Cookies')) || isFile(path.join(p, 'Cookies'))) out.push(p);
  }
  return out;
}

/** Only names are looked at here: no browser file is opened. */
export function browsers(env) {
  const found = [];
  const wallets = new Map();
  for (const [name, roots] of CHROMIUM) {
    let profiles = 0;
    for (const r of roots) {
      const root = env.expand(r);
      if (!root || !isDir(root)) continue;
      for (const profile of chromiumProfiles(root)) {
        profiles += 1;
        for (const [id, wallet] of Object.entries(WALLET_EXTENSIONS)) {
          if (isDir(path.join(profile, 'Local Extension Settings', id))) wallets.set(wallet, (wallets.get(wallet) ?? 0) + 1);
        }
      }
    }
    if (profiles) found.push(`${name} (${plural(profiles, 'profile')})`);
  }
  let firefox = 0;
  for (const r of FIREFOX) {
    const root = env.expand(r);
    if (!root) continue;
    for (const e of listDir(root, null)) if (e.isDirectory() && isFile(path.join(root, e.name, 'logins.json'))) firefox += 1;
  }
  if (firefox) found.push(`Firefox (${plural(firefox, 'profile')})`);

  const out = [];
  if (found.length) {
    out.push({
      id: 'browsers',
      group: 'browser',
      name: 'Browser profiles',
      path: null,
      level: 'guarded',
      what: `saved passwords and signed-in sessions in ${found.join(', ')}. They are encrypted, with a key that a program running as you can usually obtain; password-stealing malware reads these files routinely`,
      can: 'copy your saved passwords, and your signed-in sessions, which work without the password and without the second step',
      fix: 'Keep passwords in a password manager with its own lock instead of the browser, and sign out of the accounts that matter most when you are not using them.',
    });
  }
  if (wallets.size) {
    out.push({
      id: 'wallet-extensions',
      group: 'browser',
      name: 'Browser wallets',
      path: null,
      level: 'guarded',
      what: `${[...wallets.keys()].join(', ')}. The vault is encrypted with the wallet password, and a copied vault can be guessed at offline for as long as it takes`,
      can: 'copy the wallet vault and try passwords against it elsewhere',
      fix: 'Keep real funds in a hardware wallet. Use a browser wallet for small amounts only, with a long password.',
    });
  }
  return out;
}

/** Wallet key files that development tools write to the home folder. */
export function walletFiles(env) {
  const plain = [];
  const locked = [];
  const at = (p) => env.expand(p);
  const fileAt = (p) => {
    const x = at(p);
    return x && isFile(x) ? x : null;
  };
  const filesIn = (p) => {
    const x = at(p);
    return x ? listDir(x, null).filter((e) => !e.name.startsWith('.')).length : 0;
  };
  if (fileAt('~/.config/solana/id.json')) plain.push('Solana CLI keypair');
  if (fileAt('~/.sui/sui_config/sui.keystore')) plain.push('Sui keystore');
  const aptos = fileAt('~/.aptos/config.yaml');
  if (aptos && valuesOf(text(aptos), /^private_key$/).length) plain.push('Aptos CLI key');
  if (filesIn('~/.near-credentials')) plain.push('NEAR credentials');
  if (filesIn('~/.foundry/keystores')) locked.push('Foundry keystores');
  if (filesIn('~/.ethereum/keystore')) locked.push('Ethereum keystore');
  for (const [name, paths] of [
    ['Exodus', ['%APPDATA%/Exodus/exodus.wallet', '~/Library/Application Support/Exodus/exodus.wallet', '~/.config/Exodus/exodus.wallet']],
    ['Electrum', ['%APPDATA%/Electrum/wallets', '~/.electrum/wallets']],
  ]) {
    if (paths.some((p) => at(p) && isDir(at(p)) && listDir(at(p), null).length)) locked.push(name);
  }
  if (plain.length === 0 && locked.length === 0) return null;
  const parts = [];
  if (plain.length) parts.push(`${plain.join(', ')}: the key itself, in a plain file`);
  if (locked.length) parts.push(`${locked.join(', ')}: encrypted with a password`);
  return {
    id: 'wallet-files',
    group: 'browser',
    name: 'Wallet key files',
    path: null,
    level: plain.length ? 'open' : 'guarded',
    n: plain.length || undefined,
    what: parts.join('; '),
    can: plain.length ? 'spend from those wallets' : 'copy the encrypted wallets and try passwords against them elsewhere',
    fix: 'Keep only test keys or small amounts in key files on a development machine.',
  };
}
