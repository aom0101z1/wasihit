// The YAML block at the top of SKILL.md, command, subagent and rule files.
// This is a deliberately small reader, not a YAML parser: it understands top-level
// `key: value` pairs, block scalars (`|`, `>`), inline lists (`[a, b]`) and dash lists.
// A key whose value is a nested mapping is reported in `nested` with its raw text, which
// is all the inventory needs (for example, to say "this skill declares hooks").

const FM = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function unquote(v) {
  const t = v.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.at(-1) === '"') || (t[0] === "'" && t.at(-1) === "'"))) return t.slice(1, -1);
  return t;
}

/**
 * @returns {{data: Record<string, string|string[]>, nested: Record<string,string>, body: string, present: boolean}}
 */
export function parseFrontmatter(text) {
  const m = FM.exec(text);
  if (!m) return { data: {}, nested: {}, body: text, present: false };
  const lines = m[1].split(/\r?\n/);
  const data = {};
  const nested = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const kv = /^([A-Za-z0-9_.-]+)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!kv) {
      i += 1;
      continue;
    }
    const key = kv[1];
    const rest = kv[2].replace(/\s+#.*$/, '').trim();
    // Gather the indented continuation lines that belong to this key.
    const block = [];
    let j = i + 1;
    while (j < lines.length && (/^[ \t]+\S/.test(lines[j]) || /^[ \t]*-[ \t]/.test(lines[j]) || lines[j].trim() === '')) {
      // A blank line ends the block only if the next non-blank line is a new key.
      if (lines[j].trim() === '') {
        let k = j + 1;
        while (k < lines.length && lines[k].trim() === '') k++;
        if (k >= lines.length || /^[A-Za-z0-9_.-]+[ \t]*:/.test(lines[k])) break;
      }
      block.push(lines[j]);
      j += 1;
    }
    if (/^[|>][+-]?\d*$/.test(rest)) {
      const joiner = rest[0] === '|' ? '\n' : ' ';
      data[key] = block.map((l) => l.trim()).join(joiner).trim();
    } else if (rest === '' && block.length > 0) {
      const items = block.filter((l) => l.trim() !== '');
      if (items.every((l) => /^[ \t]*-[ \t]/.test(l))) {
        data[key] = items.map((l) => unquote(l.replace(/^[ \t]*-[ \t]+/, '')));
      } else {
        nested[key] = block.join('\n');
      }
    } else if (/^\[.*\]$/.test(rest)) {
      data[key] = rest
        .slice(1, -1)
        .split(',')
        .map((x) => unquote(x))
        .filter((x) => x !== '');
    } else {
      // A plain scalar may continue on indented lines.
      const cont = block.filter((l) => l.trim() !== '').map((l) => l.trim());
      data[key] = unquote([rest, ...cont].join(' '));
    }
    i = j;
  }
  return { data, nested, body: text.slice(m[0].length), present: true };
}
