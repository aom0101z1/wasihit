// Finds credentials written into configuration text, and hides them for display.
//
// The tool must never print a secret. What leaves this module about a finding is: a
// label, the public prefix of the token format when there is one (for example "ghp_"),
// the length, and a fingerprint. The fingerprint is salted with a random value chosen
// each run, so it can tell you "these two findings are the same secret" inside one
// report but is useless for guessing the secret from a pasted report.

import crypto from 'node:crypto';

const RUN_SALT = crypto.randomBytes(16);

/**
 * Token formats that identify themselves. `re` must be global. The whole match is the
 * secret. `prefix` is the part that is public knowledge and safe to show.
 */
const FORMAT_RULES = [
  ['anthropic', 'Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/g, 'sk-ant-'],
  ['openrouter', 'OpenRouter API key', /\bsk-or-v1-[A-Za-z0-9]{32,}/g, 'sk-or-v1-'],
  ['openai-project', 'OpenAI API key', /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}/g, 'sk-'],
  ['sk-generic', 'API key (sk-… format)', /\bsk-[A-Za-z0-9]{32,}\b/g, 'sk-'],
  ['github', 'GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g, 'gh?_'],
  ['github-fine', 'GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g, 'github_pat_'],
  ['gitlab', 'GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}/g, 'glpat-'],
  ['aws-key-id', 'AWS access key ID', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, 'AKIA'],
  ['google-api', 'Google API key', /\bAIza[A-Za-z0-9_-]{35}\b/g, 'AIza'],
  ['google-oauth', 'Google OAuth token', /\bya29\.[A-Za-z0-9_-]{30,}/g, 'ya29.'],
  ['slack', 'Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, 'xox?-'],
  ['slack-webhook', 'Slack webhook URL', /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{30,}/g, 'https://hooks.slack.com/'],
  ['stripe', 'Stripe secret key', /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g, 'sk_'],
  ['npm', 'npm token', /\bnpm_[A-Za-z0-9]{36}\b/g, 'npm_'],
  ['pypi', 'PyPI token', /\bpypi-[A-Za-z0-9_-]{50,}/g, 'pypi-'],
  ['huggingface', 'Hugging Face token', /\bhf_[A-Za-z0-9]{30,}\b/g, 'hf_'],
  ['sendgrid', 'SendGrid API key', /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{30,}/g, 'SG.'],
  ['telegram', 'Telegram bot token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g, ''],
  ['resend', 'Resend API key', /\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}\b/g, 're_'],
  ['supabase-pat', 'Supabase access token', /\bsbp_[a-f0-9]{40}\b/g, 'sbp_'],
  ['supabase-secret', 'Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{20,}/g, 'sb_secret_'],
  ['digitalocean', 'DigitalOcean token', /\bdo[pors]_v1_[a-f0-9]{64}\b/g, 'do?_v1_'],
  ['groq', 'Groq API key', /\bgsk_[A-Za-z0-9]{40,}\b/g, 'gsk_'],
  ['xai', 'xAI API key', /\bxai-[A-Za-z0-9]{40,}\b/g, 'xai-'],
  ['perplexity', 'Perplexity API key', /\bpplx-[A-Za-z0-9]{40,}\b/g, 'pplx-'],
  ['replicate', 'Replicate token', /\br8_[A-Za-z0-9]{30,}\b/g, 'r8_'],
  ['n8n', 'n8n API key', /\bn8n_api_[A-Za-z0-9]{16,}/g, 'n8n_api_'],
  ['linear', 'Linear API key', /\blin_api_[A-Za-z0-9]{30,}\b/g, 'lin_api_'],
  ['notion', 'Notion token', /\b(?:secret_[A-Za-z0-9]{43}|ntn_[A-Za-z0-9]{40,})\b/g, ''],
  ['figma', 'Figma token', /\bfigd_[A-Za-z0-9_-]{30,}/g, 'figd_'],
  ['sentry', 'Sentry token', /\bsntry[su]_[A-Za-z0-9+/=_-]{40,}/g, 'sntry?_'],
  ['shopify', 'Shopify token', /\bshp(?:at|ca|pa|ss)_[a-f0-9]{32}\b/g, 'shp??_'],
  ['atlassian', 'Atlassian API token', /\bATATT3[A-Za-z0-9_=-]{40,}/g, 'ATATT3'],
  ['databricks', 'Databricks token', /\bdapi[a-f0-9]{32}\b/g, 'dapi'],
  ['postman', 'Postman API key', /\bPMAK-[a-f0-9]{24}-[a-f0-9]{34}\b/g, 'PMAK-'],
  ['twilio', 'Twilio API key', /\bSK[a-f0-9]{32}\b/g, 'SK'],
  ['mailgun', 'Mailgun API key', /\bkey-[a-f0-9]{32}\b/g, 'key-'],
  ['discord', 'Discord bot token', /\b[MNO][A-Za-z0-9_-]{23,25}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}\b/g, ''],
  ['jwt', 'JSON Web Token', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, 'eyJ'],
  ['private-key', 'Private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g, '-----BEGIN'],
].map(([id, label, re, prefix]) => ({ id, label, re, prefix }));

const DB_SCHEMES = /^(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver|clickhouse|cockroachdb|libsql)$/i;
const LOGIN_SCHEMES = /^(?:ssh|sftp|ftp|ftps|smb|ldaps?|smtps?|imaps?)$/i;

/** Names that say "the value is a credential". `token(?!s)` skips counts like MAX_TOKENS. */
const SECRET_NAME =
  /(?:pass(?:word|wd|phrase)?|pwd|secret|token(?!s)|api[-_]?key|apikey|access[-_]?key|private[-_]?key|credentials?|(?:^|[-_])auth$)/i;
/** …unless the name ends like something that describes a credential rather than holds one. */
const NOT_A_VALUE =
  /(?:[-_]|^)(?:file|path|dir|url|uri|endpoint|host|name|id|type|header|prefix|suffix|length|len|size|limit|count|max|min|ttl|timeout|expiry|expires?|enabled?|mode|version|scopes?|alg|algorithm|helper|command|cmd|env|var)$/i;
const PASSWORD_NAME = /(?:pass(?:word|wd|phrase)?|pwd)/i;

/** A value that stands in for a secret rather than being one. */
export function isPlaceholder(v) {
  const t = v.trim();
  if (t === '') return true;
  if (/^[$%]/.test(t) && /^(?:\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\$\(.*\)|%[A-Za-z_][A-Za-z0-9_]*%)/.test(t)) return true; // $VAR, ${VAR}, $(cmd), %VAR%
  if (/\$\{[^}]+\}/.test(t) || /\$\([^)]+\)/.test(t) || /`[^`]+`/.test(t)) return true; // built at run time
  if (/^<[^>]*>$/.test(t) || /^\{\{.*\}\}$/.test(t) || /^\[[^\]]*\]$/.test(t)) return true; // <token>, {{token}}, [token]
  if (t.includes('...') || t.includes('…')) return true; // shortened in an example
  if (/^(.)\1+$/.test(t)) return true; // xxxxxxxx, ********
  if (/^(?:x{3,}.*|\*{3,}.*|password|passwd|changeme|change[-_]me|secret|token|example.*|test|testing|dummy|none|null|undefined|true|false|redacted|placeholder|todo|your[-_ ].*|my[-_]?(?:password|secret|token|key|api[-_]?key)|insert[-_ ].*|replace[-_ ].*)$/i.test(t)) return true;
  return false;
}

function looksLikePathOrPlainUrl(v) {
  if (/^(?:\.{0,2}[\\/]|~[\\/]|[A-Za-z]:[\\/])/.test(v)) return true; // a file path
  if (/^[a-z][a-z0-9+.-]*:\/\/[^@]*$/i.test(v)) return true; // a URL with no credentials in it
  return false;
}

/** Could `value`, assigned to something called `name`, be a credential? */
function namedValueIsSecret(name, value) {
  if (!SECRET_NAME.test(name) || NOT_A_VALUE.test(name)) return false;
  const v = value.trim();
  if (isPlaceholder(v) || looksLikePathOrPlainUrl(v)) return false;
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return false; // a number: a count, port or flag
  const min = PASSWORD_NAME.test(name) ? 4 : 8;
  return v.length >= min;
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(RUN_SALT).update(value, 'utf8').digest('hex').slice(0, 8);
}

function finding(ruleId, label, value, start, prefix = '') {
  const shown = prefix && !prefix.includes('?') && value.startsWith(prefix) ? prefix : '';
  return {
    rule: ruleId,
    label,
    start,
    end: start + value.length,
    length: value.length,
    preview: `${shown}…(${value.length} characters)`,
    fingerprint: fingerprint(value),
  };
}

/** The first capture group at or after `from` that matched (quoted and bare forms are alternatives). */
function capture(m, from) {
  for (let g = from; g < m.length; g++) {
    if (m[g] !== undefined) return { value: m[g] };
  }
  return null;
}

/**
 * Drop a closing parenthesis that belongs to the surrounding permission rule, as in
 * `Bash(tool --token VALUE)`, so the same credential is recognised as the same wherever
 * in a rule it appears.
 */
function trimCloser(v) {
  let out = v;
  const count = (str, ch) => str.split(ch).length - 1;
  while (out.length > 1 && out.endsWith(')') && count(out, ')') > count(out, '(')) out = out.slice(0, -1);
  return out;
}

/**
 * An unquoted value normally ends at a shell separator (`;`, `&`, `|`). When the separator
 * sits inside a word, as in `PASS=ab&cd`, the rest of the word is taken as part of the
 * value: hiding too much is harmless, showing half a password is not.
 */
function extendBare(text, start, value) {
  let end = start + value.length;
  while (end + 1 < text.length && /[;&|]/.test(text[end]) && !/[\s;&|)"']/.test(text[end + 1])) {
    end += 1;
    while (end < text.length && !/[\s"';&|)]/.test(text[end])) end += 1;
  }
  return text.slice(start, end);
}

/**
 * Rules that need context: the secret is a capture group, found by what surrounds it.
 * Each returns findings for one input string.
 */
const CONTEXT_RULES = [
  // scheme://user:PASSWORD@host
  (text, out) => {
    const re = /\b([a-z][a-z0-9+.-]*):\/\/([^\s/:@"'`<>]*):([^\s@/"'`<>]+)@(?=[^\s/"'`])/gi;
    for (const m of text.matchAll(re)) {
      const value = m[3];
      if (isPlaceholder(value)) continue;
      const scheme = m[1];
      const label = DB_SCHEMES.test(scheme) ? 'Database password in a connection string' : LOGIN_SCHEMES.test(scheme) ? 'Login password in a URL' : 'Password in a URL';
      const start = m.index + m[0].length - 1 - value.length; // value sits right before the '@'
      out.push(finding('url-password', label, value, start));
    }
  },
  // Authorization: Bearer TOKEN
  (text, out) => {
    const re = /\bAuthorization["']?\s*[:=]\s*["']?\s*(?:Bearer|Token|Basic|ApiKey|Api-Key)\s+([A-Za-z0-9._~+/=-]{12,})/gi;
    for (const m of text.matchAll(re)) {
      if (isPlaceholder(m[1])) continue;
      out.push(finding('auth-header', 'Token in an Authorization header', m[1], m.index + m[0].length - m[1].length));
    }
  },
  // X-Api-Key: VALUE (any header whose name says it carries a credential)
  (text, out) => {
    const re = /\b((?:x-)?[A-Za-z0-9-]*(?:api[-_]?key|apikey|auth[-_]?token|access[-_]?token|secret|token)[A-Za-z0-9-]*)["']?\s*:\s*["']?([^\s"'\\,;]{12,})/gi;
    for (const m of text.matchAll(re)) {
      const value = trimCloser(m[2]);
      if (value.length < 12 || isPlaceholder(value) || /^(?:Bearer|Token|Basic)$/i.test(value)) continue;
      out.push(finding('header-value', `Credential in a "${m[1]}" header`, value, m.index + m[0].length - m[2].length));
    }
  },
  // NAME=value at the start of a command, after `export`, or between commands
  (text, out) => {
    const re = /(?:^|[\s;&|(`"'])(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"';&|)]+))/g;
    for (const m of text.matchAll(re)) {
      const c = capture(m, 2);
      if (!c) continue;
      const start = m.index + m[0].lastIndexOf(c.value);
      const value = m[4] !== undefined ? extendBare(text, start, c.value) : c.value;
      if (!namedValueIsSecret(m[1], value)) continue;
      out.push(finding('assignment', `Value of ${m[1]}`, value, start));
    }
  },
  // --password VALUE, --token=VALUE and friends
  (text, out) => {
    const re = /--(password|passwd|pass|token|api[-_]?key|apikey|secret|access[-_]?token|auth[-_]?token|client[-_]?secret)(?:=|\s+)(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"']+))/gi;
    for (const m of text.matchAll(re)) {
      const c = capture(m, 2);
      if (!c) continue;
      const value = m[4] !== undefined ? trimCloser(c.value) : c.value;
      if (isPlaceholder(value) || value.startsWith('-') || value.length < 4) continue;
      out.push(finding('cli-flag', `Value passed to --${m[1]}`, value, m.index + m[0].lastIndexOf(c.value)));
    }
  },
  // sshpass -p VALUE
  (text, out) => {
    const re = /\bsshpass\s+-p\s*(?:"([^"\n]+)"|'([^'\n]+)'|(\S+))/g;
    for (const m of text.matchAll(re)) {
      const c = capture(m, 1);
      if (!c) continue;
      const value = m[3] !== undefined ? trimCloser(c.value) : c.value;
      if (isPlaceholder(value)) continue;
      out.push(finding('sshpass', 'SSH password passed to sshpass', value, m.index + m[0].lastIndexOf(c.value)));
    }
  },
  // curl -u user:PASSWORD
  (text, out) => {
    const re = /\s(?:-u|--user)\s+["']?[^\s:"']+:([^\s"']{3,})/g;
    for (const m of text.matchAll(re)) {
      const value = trimCloser(m[1]);
      if (value.length < 3 || isPlaceholder(value)) continue;
      out.push(finding('user-pass', 'Password passed with -u user:password', value, m.index + m[0].length - m[1].length));
    }
  },
  // mysql -pVALUE, redis-cli -a VALUE
  (text, out) => {
    for (const m of text.matchAll(/\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n|;&]*?\s-p([^\s"']{3,})/g)) {
      const value = trimCloser(m[1]);
      if (value.length < 3 || isPlaceholder(value)) continue;
      out.push(finding('mysql-p', 'Database password passed with -p', value, m.index + m[0].length - m[1].length));
    }
    for (const m of text.matchAll(/\bredis-cli\b[^\n|;&]*?\s-a\s+["']?([^\s"']{3,})/g)) {
      const value = trimCloser(m[1]);
      if (value.length < 3 || isPlaceholder(value)) continue;
      out.push(finding('redis-a', 'Redis password passed with -a', value, m.index + m[0].length - m[1].length));
    }
  },
];

/**
 * Every credential found in `text`, in order of appearance, without overlaps. Where two
 * rules claim the same characters, the self-identifying token format wins, because its
 * label says more.
 */
export function findSecrets(text) {
  if (typeof text !== 'string' || text.length < 8) return [];
  const candidates = [];
  for (const rule of FORMAT_RULES) {
    for (const m of text.matchAll(rule.re)) {
      if (isPlaceholder(m[0])) continue;
      candidates.push({ priority: 0, f: finding(rule.id, rule.label, m[0], m.index, rule.prefix) });
    }
  }
  const contextual = [];
  for (const rule of CONTEXT_RULES) rule(text, contextual);
  for (const f of contextual) candidates.push({ priority: 1, f });

  candidates.sort((a, b) => a.priority - b.priority || a.f.start - b.f.start || b.f.length - a.f.length);
  const accepted = [];
  for (const { f } of candidates) {
    if (accepted.some((a) => f.start < a.end && a.start < f.end)) continue;
    accepted.push(f);
  }
  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}

/**
 * Credentials in a value that has a name: an `env` entry or an HTTP header. The name is
 * evidence by itself, so a value with no recognisable format still counts if the name says
 * it is a credential.
 */
export function findSecretsInNamedValue(name, value) {
  if (typeof value !== 'string') return [];
  const found = findSecrets(value);
  if (found.length > 0) return found;
  if (namedValueIsSecret(name, value)) return [finding('named-value', `Value of ${name}`, value, 0)];
  return [];
}

/** `text` with every credential replaced by a marker. Safe to print. */
export function redact(text) {
  if (typeof text !== 'string') return text;
  const found = findSecrets(text);
  if (found.length === 0) return text;
  let out = '';
  let at = 0;
  for (const f of found) {
    out += text.slice(at, f.start) + '[hidden]';
    at = f.end;
  }
  return out + text.slice(at);
}

/** A URL with its credentials and query string removed. Safe to print. */
export function redactUrl(url) {
  if (typeof url !== 'string') return url;
  let out = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/i, '$1[hidden]@');
  const q = out.indexOf('?');
  if (q !== -1) out = `${out.slice(0, q)}?[hidden]`;
  return redact(out);
}
