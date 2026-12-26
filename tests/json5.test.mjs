// The JSON5 reader used for OpenClaw's configuration.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJson5 } from '../src/util/json5.mjs';
import { parseJsonLoose } from '../src/util/jsonc.mjs';

test('reads what JSON5 adds to JSON', () => {
  const text = `// a comment
{
  mcp: { servers: { docs: { url: "https://mcp.example.com/mcp", enabled: true, toolFilter: { include: ['search', 'read_*'], }, }, }, },
  /* block */ 'single': 'it\\'s', "double": "a\\u0041\\n", hex: 0x1F, plus: +2, frac: .5, tail: 5., neg: -Infinity, nothing: null,
  multi: 'one \\
two',
}`;
  const v = parseJson5(text);
  assert.equal(v.mcp.servers.docs.url, 'https://mcp.example.com/mcp');
  assert.deepEqual(v.mcp.servers.docs.toolFilter.include, ['search', 'read_*']);
  assert.equal(v.single, "it's");
  assert.equal(v.double, 'aA\n');
  assert.deepEqual([v.hex, v.plus, v.frac, v.tail, v.neg, v.nothing], [31, 2, 0.5, 5, -Infinity, null]);
  assert.equal(v.multi, 'one two');
});

test('plain JSON gives the same result as JSON.parse', () => {
  const doc = { a: [1, 2.5e3, -1, true, false, null, 'x\ty'], b: { c: {} }, d: [] };
  assert.deepEqual(parseJson5(JSON.stringify(doc, null, 2)), doc);
});

test('rejects text that is not JSON5, and code is never run', () => {
  for (const bad of ['{a:1', '{a 1}', '[1 2]', '{a:1} x', 'process.exit(1)', '{a: require("fs")}', "'open", '{a:1,,}', '']) {
    assert.throws(() => parseJson5(bad), SyntaxError, bad);
  }
});

test('a key named __proto__ is ordinary data', () => {
  const v = parseJson5('{ __proto__: { hacked: true }, ok: 1 }');
  assert.equal({}.hacked, undefined);
  assert.equal(v.hacked, undefined);
  assert.equal(Object.keys(v).length, 2);
});

test('the general JSON reader falls back to JSON5', () => {
  assert.deepEqual(parseJsonLoose("{ unquoted: 'yes', // note\n }"), { unquoted: 'yes' });
  assert.throws(() => parseJsonLoose('{ nope'), SyntaxError);
});
