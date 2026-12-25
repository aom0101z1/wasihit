import test from 'node:test';
import assert from 'node:assert/strict';
import { findSecrets, findSecretsInNamedValue, isPlaceholder, redact, redactUrl } from '../src/util/secrets.mjs';
import { fake } from './helpers.mjs';

const labels = (text) => findSecrets(text).map((f) => f.label);

test('recognises token formats that identify themselves', () => {
  assert.deepEqual(labels(`token ${fake.github()} end`), ['GitHub token']);
  assert.deepEqual(labels(fake.anthropic()), ['Anthropic API key']);
  assert.deepEqual(labels(`key=${fake.aws()}`), ['AWS access key ID']);
  assert.deepEqual(labels(fake.google()), ['Google API key']);
  assert.deepEqual(labels(fake.stripe()), ['Stripe secret key']);
  assert.deepEqual(labels(fake.jwt()), ['JSON Web Token']);
});

test('finds credentials in the command shapes that get saved as permission rules', () => {
  const pw = fake.password();
  const cases = [
    [`Bash(curl -H "X-N8N-API-KEY: ${fake.n8n()}" https://n8n.example.internal/api/v1/workflows)`, 'n8n API key'],
    [`Bash(PGPASSWORD=${pw} psql -h db.example -U app)`, 'Value of PGPASSWORD'],
    [`Bash(export SUPABASE_ACCESS_TOKEN="${'q'.repeat(30)}7")`, 'Value of SUPABASE_ACCESS_TOKEN'],
    [`Bash(psql ${fake.dbUrl()})`, 'Database password in a connection string'],
    [`Bash(sshpass -p '${pw}' ssh deploy@host.example)`, 'SSH password passed to sshpass'],
    [`Bash(curl -u admin:${pw} https://api.example/v1)`, 'Password passed with -u user:password'],
    [`Bash(curl -H "Authorization: Bearer ${'t0k3n'.repeat(6)}" https://api.example)`, 'Token in an Authorization header'],
    [`Bash(mysql -h db.example -u root -p${pw} shop)`, 'Database password passed with -p'],
    [`Bash(redis-cli -h cache.example -a ${pw} ping)`, 'Redis password passed with -a'],
    [`Bash(mytool --api-key ${'k'.repeat(12)}9Z deploy)`, 'Value passed to --api-key'],
    [`WebFetch(url:https://user:${pw}@intranet.example/report)`, 'Password in a URL'],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(labels(text), [expected], text.replace(pw, '<pw>'));
  }
});

test('does not mistake placeholders, counts and file paths for credentials', () => {
  const clean = [
    'Bash(curl -H "X-N8N-API-KEY: $N8N_API_KEY" https://n8n.example.internal:*)',
    'Bash(PGPASSWORD=$PGPASSWORD psql -h db.example)',
    'Bash(export API_TOKEN=${API_TOKEN})',
    'Bash(MAX_TOKENS=4096 node run.js)',
    'Bash(CLAUDE_CODE_MAX_OUTPUT_TOKENS=32000 claude)',
    'Bash(SSH_KEY_PATH=~/.ssh/id_ed25519 deploy.sh)',
    'Bash(TOKEN_FILE=/run/secrets/token app)',
    'Bash(curl -H "Authorization: Bearer <your-token>" https://api.example)',
    'Bash(mytool --password xxxxxxxx)',
    'Bash(psql postgres://app@db.example:5432/prod)',
    'Bash(git clone https://github.com/example/repo.git)',
    'Bash(npm run build:*)',
    'Read(//c/Users/someone/project/**)',
    'Bash(API_KEY=$(cat .key) node x.js)',
  ];
  for (const text of clean) assert.deepEqual(findSecrets(text), [], text);
  assert.equal(isPlaceholder('${TOKEN}'), true);
  assert.equal(isPlaceholder('n8n_api_9f3c…e21a'), true);
  assert.equal(isPlaceholder(fake.github()), false);
});

test('uses the name of an env entry or header as evidence', () => {
  assert.equal(findSecretsInNamedValue('ANTHROPIC_AUTH_TOKEN', 'abcd1234efgh5678').length, 1);
  assert.equal(findSecretsInNamedValue('DB_PASSWORD', 'hunter22').length, 1);
  assert.equal(findSecretsInNamedValue('NODE_ENV', 'production').length, 0);
  assert.equal(findSecretsInNamedValue('API_KEY', '${env:API_KEY}').length, 0);
  assert.equal(findSecretsInNamedValue('MAX_THINKING_TOKENS', '16000').length, 0);
  assert.equal(findSecretsInNamedValue('GOOGLE_APPLICATION_CREDENTIALS', './service-account.json').length, 0);
  assert.equal(findSecretsInNamedValue('X-Custom', fake.github())[0].label, 'GitHub token');
});

test('a finding never carries the credential itself', () => {
  const secrets = [fake.github(), fake.anthropic(), fake.password(), fake.n8n()];
  const text = `Bash(GH=${secrets[0]} A=${secrets[1]} sshpass -p '${secrets[2]}' x; curl -H "X-API-KEY: ${secrets[3]}" y)`;
  const found = findSecrets(text);
  assert.ok(found.length >= 3);
  const dump = JSON.stringify(found);
  for (const s of secrets) assert.equal(dump.includes(s), false);
  for (const f of found) assert.match(f.preview, /…\(\d+ characters\)$/);
});

test('redact removes every credential and keeps the rest', () => {
  const pw = fake.password();
  const text = `curl -u admin:${pw} -H "X-API-KEY: ${fake.n8n()}" https://api.example/v1`;
  const safe = redact(text);
  assert.equal(safe.includes(pw), false);
  assert.equal(safe.includes(fake.n8n()), false);
  assert.match(safe, /^curl -u admin:\[hidden\] -H "X-API-KEY: \[hidden\]" https:\/\/api\.example\/v1$/);
  assert.equal(redact('npm run build'), 'npm run build');
});

test('a credential is measured the same wherever it sits in a rule', () => {
  const token = `${'k'.repeat(12)}9Z`;
  const [atEnd] = findSecrets(`Bash(mytool --token ${token})`);
  const [inMiddle] = findSecrets(`Bash(mytool --token ${token} deploy)`);
  assert.equal(atEnd.length, token.length, "the rule's closing parenthesis is not part of the credential");
  assert.equal(atEnd.fingerprint, inMiddle.fingerprint);

  const [ssh] = findSecrets('Bash(sshpass -p hunter2horse)');
  assert.equal(ssh.length, 'hunter2horse'.length);
  const [paren] = findSecrets('Bash(sshpass -p pass(word)1)');
  assert.equal(paren.length, 'pass(word)1'.length, 'a balanced parenthesis inside the value is kept');
});

test('a value cut short by punctuation is still hidden whole', () => {
  const pw = fake.password(); // contains "&", which would end an unquoted value in a shell
  const text = `Bash(PGPASSWORD=${pw} psql -h db.example)`;
  assert.equal(findSecrets(text)[0].length, pw.length);
  assert.equal(redact(text), 'Bash(PGPASSWORD=[hidden] psql -h db.example)');
  // Real separators still end the value.
  assert.equal(redact('Bash(API_TOKEN=abcd1234efgh5678; node x.js)'), 'Bash(API_TOKEN=[hidden]; node x.js)');
  assert.equal(redact('Bash(API_TOKEN=abcd1234efgh5678 && node x.js)'), 'Bash(API_TOKEN=[hidden] && node x.js)');
});

test('redactUrl drops credentials and query strings', () => {
  assert.equal(redactUrl(`https://user:${fake.password()}@mcp.example/sse?token=abc123`), 'https://[hidden]@mcp.example/sse?[hidden]');
  assert.equal(redactUrl('https://mcp.example/mcp'), 'https://mcp.example/mcp');
});

test('the same credential gets the same fingerprint within a run, without revealing it', () => {
  const s = fake.github();
  const [a] = findSecrets(`one ${s}`);
  const [b] = findSecrets(`two ${s} again`);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(s.includes(a.fingerprint), false);
});
