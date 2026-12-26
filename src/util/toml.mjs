// A small TOML reader, enough for agent configuration files such as Codex's config.toml:
// tables, arrays of tables, dotted and quoted keys, strings of all four kinds, numbers,
// booleans, arrays and inline tables. Dates are kept as text. It is forgiving on purpose:
// a line it cannot read is skipped and counted, so one odd line does not hide the rest of
// a file from the inventory.

const BARE_KEY = /^[A-Za-z0-9_-]+/;

function unescape(s) {
  return s.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (m, c) => {
    if (c[0] === 'u' || c[0] === 'U') {
      const code = parseInt(c.slice(1), 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }[c] ?? m;
  });
}

class Reader {
  constructor(text) {
    this.s = text.replace(/\r\n?/g, '\n');
    this.i = 0;
  }

  peek(n = 1) {
    return this.s.substr(this.i, n);
  }

  /** Skip spaces and tabs; with `lines`, also newlines and comments. */
  skip(lines = false) {
    for (;;) {
      const c = this.s[this.i];
      if (c === ' ' || c === '\t') this.i += 1;
      else if (lines && c === '\n') this.i += 1;
      else if (lines && c === '#') this.toLineEnd();
      else return;
    }
  }

  toLineEnd() {
    const nl = this.s.indexOf('\n', this.i);
    this.i = nl === -1 ? this.s.length : nl;
  }

  /** After a value or header only a comment may follow on the line. */
  endOfLine() {
    this.skip();
    if (this.s[this.i] === '#') this.toLineEnd();
    if (this.i >= this.s.length) return true;
    if (this.s[this.i] === '\n') {
      this.i += 1;
      return true;
    }
    return false;
  }

  string() {
    const q = this.s[this.i];
    const triple = this.peek(3) === q.repeat(3);
    if (triple) {
      this.i += 3;
      if (this.s[this.i] === '\n') this.i += 1;
      let end = this.s.indexOf(q.repeat(3), this.i);
      if (end === -1) throw new Error('unterminated string');
      // Up to two quote characters may sit directly before the closing three.
      while (this.s[end + 3] === q) end += 1;
      let body = this.s.slice(this.i, end);
      this.i = end + 3;
      if (q === '"') body = unescape(body.replace(/\\[ \t]*\n\s*/g, ''));
      return body;
    }
    this.i += 1;
    let out = '';
    for (;;) {
      const c = this.s[this.i];
      if (c === undefined || c === '\n') throw new Error('unterminated string');
      if (c === q) {
        this.i += 1;
        return q === '"' ? unescape(out) : out;
      }
      if (c === '\\' && q === '"') {
        out += c + (this.s[this.i + 1] ?? '');
        this.i += 2;
      } else {
        out += c;
        this.i += 1;
      }
    }
  }

  key() {
    const parts = [];
    for (;;) {
      this.skip();
      const c = this.s[this.i];
      if (c === '"' || c === "'") parts.push(this.string());
      else {
        const m = BARE_KEY.exec(this.s.slice(this.i, this.i + 200));
        if (!m) throw new Error('expected a key');
        parts.push(m[0]);
        this.i += m[0].length;
      }
      this.skip();
      if (this.s[this.i] !== '.') return parts;
      this.i += 1;
    }
  }

  value() {
    this.skip();
    const c = this.s[this.i];
    if (c === '"' || c === "'") return this.string();
    if (c === '[') {
      this.i += 1;
      const out = [];
      for (;;) {
        this.skip(true);
        if (this.s[this.i] === ']') break;
        out.push(this.value());
        this.skip(true);
        if (this.s[this.i] === ',') this.i += 1;
        else if (this.s[this.i] !== ']') throw new Error('expected , or ]');
      }
      this.i += 1;
      return out;
    }
    if (c === '{') {
      this.i += 1;
      const out = {};
      for (;;) {
        this.skip(true);
        if (this.s[this.i] === '}') break;
        const k = this.key();
        if (this.s[this.i] !== '=') throw new Error('expected =');
        this.i += 1;
        assign(out, k, this.value());
        this.skip(true);
        if (this.s[this.i] === ',') this.i += 1;
        else if (this.s[this.i] !== '}') throw new Error('expected , or }');
      }
      this.i += 1;
      return out;
    }
    const m = /^[^\s,\]}#]+(?: [0-9][^\s,\]}#]*)?/.exec(this.s.slice(this.i, this.i + 80));
    if (!m) throw new Error('expected a value');
    this.i += m[0].length;
    const word = m[0];
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (/^[+-]?(?:inf|nan)$/.test(word)) return word;
    const plain = word.replace(/_/g, '');
    if (/^[+-]?(?:0x[0-9a-fA-F]+|0o[0-7]+|0b[01]+)$/.test(plain)) return Number(plain.replace(/^\+/, ''));
    if (/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(plain)) return Number(plain);
    if (/^\d{4}-\d{2}-\d{2}|^\d{2}:\d{2}/.test(word)) return word; // a date or time, kept as written
    throw new Error(`unexpected value ${word}`);
  }
}

const isTable = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The table a dotted path leads to, created on the way. The last element of an array of tables stands for it. */
function descend(root, parts) {
  let t = root;
  for (const p of parts) {
    if (p === '__proto__') throw new Error('unsupported key');
    let next = Object.hasOwn(t, p) ? t[p] : undefined;
    if (Array.isArray(next) && next.length && isTable(next[next.length - 1])) next = next[next.length - 1];
    if (!isTable(next)) {
      next = {};
      t[p] = next;
    }
    t = next;
  }
  return t;
}

function assign(table, parts, value) {
  const last = parts[parts.length - 1];
  if (last === '__proto__') throw new Error('unsupported key');
  descend(table, parts.slice(0, -1))[last] = value;
}

/**
 * @param {string} text
 * @returns {{data: object, skipped: number}}  `skipped` counts lines that could not be read
 */
export function parseToml(text) {
  const r = new Reader(String(text ?? ''));
  const data = {};
  let current = data;
  let skipped = 0;
  for (;;) {
    r.skip(true);
    if (r.i >= r.s.length) break;
    try {
      if (r.peek(2) === '[[') {
        r.i += 2;
        const parts = r.key();
        if (r.peek(2) !== ']]') throw new Error('expected ]]');
        r.i += 2;
        const parent = descend(data, parts.slice(0, -1));
        const name = parts[parts.length - 1];
        if (name === '__proto__') throw new Error('unsupported key');
        if (!Array.isArray(parent[name])) parent[name] = [];
        current = {};
        parent[name].push(current);
      } else if (r.peek() === '[') {
        r.i += 1;
        const parts = r.key();
        if (r.peek() !== ']') throw new Error('expected ]');
        r.i += 1;
        current = descend(data, parts);
      } else {
        const parts = r.key();
        if (r.peek() !== '=') throw new Error('expected =');
        r.i += 1;
        assign(current, parts, r.value());
      }
      if (!r.endOfLine()) throw new Error('unexpected text after the value');
    } catch {
      skipped += 1;
      r.toLineEnd();
    }
  }
  return { data, skipped };
}
