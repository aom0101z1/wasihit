import test from 'node:test';
import assert from 'node:assert/strict';
import { parseToml } from '../src/util/toml.mjs';

test('reads the shapes found in an agent configuration file', () => {
  const { data, skipped } = parseToml(`
# Codex-style configuration
model = "gpt-5"            # trailing comment
approval_policy = 'never'
notify = ["python3", "/home/me/notify.py"]
ratio = 0.5
big = 1_000
on = true
when = 2026-12-25T10:00:00Z

[sandbox_workspace_write]
network_access = true
writable_roots = [
  "/tmp",   # one per line
  "/var/x",
]

[mcp_servers.docs]
command = "npx"
args = ["-y", "@acme/docs-mcp@1.2.3"]
env = { API_KEY = "abc", "ODD KEY" = "v" }

[mcp_servers."my server"]
url = "https://mcp.example.com/mcp"
http_headers.Authorization = "Bearer x"

[profiles.fast]
model = "small"

[[hooks.stop]]
command = "a"
[[hooks.stop]]
command = "b"
`);
  assert.equal(skipped, 0);
  assert.equal(data.model, 'gpt-5');
  assert.equal(data.approval_policy, 'never');
  assert.deepEqual(data.notify, ['python3', '/home/me/notify.py']);
  assert.deepEqual([data.ratio, data.big, data.on, data.when], [0.5, 1000, true, '2026-12-25T10:00:00Z']);
  assert.deepEqual(data.sandbox_workspace_write, { network_access: true, writable_roots: ['/tmp', '/var/x'] });
  assert.deepEqual(data.mcp_servers.docs, { command: 'npx', args: ['-y', '@acme/docs-mcp@1.2.3'], env: { API_KEY: 'abc', 'ODD KEY': 'v' } });
  assert.deepEqual(data.mcp_servers['my server'], { url: 'https://mcp.example.com/mcp', http_headers: { Authorization: 'Bearer x' } });
  assert.equal(data.profiles.fast.model, 'small');
  assert.deepEqual(data.hooks.stop, [{ command: 'a' }, { command: 'b' }]);
});

test('strings: escapes, literal strings, and both multi-line kinds', () => {
  const { data, skipped } = parseToml([
    'a = "tab\\there \\"quoted\\" \\u00e9"',
    "b = 'C:\\Users\\me # not a comment'",
    'c = """',
    'first',
    'second \\',
    '   joined"""',
    "d = '''",
    'raw \\n text',
    "'''",
    'e = "has # inside"   # comment',
  ].join('\n'));
  assert.equal(skipped, 0);
  assert.equal(data.a, 'tab\there "quoted" é');
  assert.equal(data.b, 'C:\\Users\\me # not a comment');
  assert.equal(data.c, 'first\nsecond joined');
  assert.equal(data.d, 'raw \\n text\n');
  assert.equal(data.e, 'has # inside');
});

test('a line that cannot be read is skipped and counted, and the rest is still read', () => {
  const { data, skipped } = parseToml('good = 1\nthis is not toml\n[table]\nalso = "fine"\nbad = "unterminated\nlast = 2\n');
  assert.equal(skipped, 2);
  assert.deepEqual(data, { good: 1, table: { also: 'fine', last: 2 } });
});

test('odd input never throws and cannot reach into object internals', () => {
  for (const text of ['', '\n\n', '[', '[[', 'a = [1, 2', 'a = {b = ', '= 1', '"', '[a]\n[a]\nb=1', '__proto__ = 1', '[__proto__]\npolluted = true', 'a.__proto__.x = 1']) {
    assert.doesNotThrow(() => parseToml(text), text);
  }
  parseToml('[__proto__]\npolluted = true\n[constructor.prototype]\npolluted = true');
  assert.equal({}.polluted, undefined);
  assert.equal(parseToml(null).skipped, 0);
});
