// A small reader for JSON5, the relaxed JSON that OpenClaw's configuration uses:
// comments, trailing commas, unquoted keys, single-quoted strings, hexadecimal and
// signed numbers. It reads data only; nothing in the text is ever executed.

const ESCAPES = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', 0: '\0' };
const WORDS = { true: true, false: false, null: null, Infinity: Infinity, NaN: NaN };

/** Parse JSON5 text. Throws SyntaxError when the text is not JSON5. */
export function parseJson5(text) {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let i = 0;
  let depth = 0;
  const fail = (what) => {
    throw new SyntaxError(`JSON5: ${what} at position ${i}`);
  };

  const skip = () => {
    for (;;) {
      const c = s[i];
      if (c === '/' && s[i + 1] === '/') {
        while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i += 1;
      } else if (c === '/' && s[i + 1] === '*') {
        const end = s.indexOf('*/', i + 2);
        if (end < 0) fail('unfinished comment');
        i = end + 2;
      } else if (c !== undefined && /[\s\u00a0\ufeff\u2028\u2029]/.test(c)) {
        i += 1;
      } else return;
    }
  };

  const string = () => {
    const quote = s[i];
    i += 1;
    let out = '';
    for (;;) {
      if (i >= s.length) fail('unfinished string');
      const c = s[i];
      i += 1;
      if (c === quote) return out;
      if (c !== '\\') {
        if (c === '\n' || c === '\r') fail('line break in a string');
        out += c;
        continue;
      }
      const e = s[i];
      i += 1;
      if (e === 'u' || e === 'x') {
        const len = e === 'u' ? 4 : 2;
        const hex = s.slice(i, i + len);
        if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) fail('bad escape');
        out += String.fromCharCode(parseInt(hex, 16));
        i += len;
      } else if (e === '\r') {
        if (s[i] === '\n') i += 1; // a backslash before a line break continues the string
      } else if (e === '\n' || e === '\u2028' || e === '\u2029') {
        // line continuation
      } else if (e === '0' && /[0-9]/.test(s[i] ?? '')) {
        fail('bad escape');
      } else out += ESCAPES[e] ?? e;
    }
  };

  const word = () => {
    const m = /^[A-Za-z_$][\w$]*/.exec(s.slice(i, i + 256));
    if (!m) fail('unexpected character');
    i += m[0].length;
    return m[0];
  };

  const number = () => {
    const m = /^[+-]?(?:0[xX][0-9a-fA-F]+|Infinity|NaN|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(s.slice(i, i + 400));
    if (!m) fail('unexpected character');
    i += m[0].length;
    const t = m[0];
    const sign = t[0] === '-' ? -1 : 1;
    const body = t[0] === '-' || t[0] === '+' ? t.slice(1) : t;
    if (body === 'Infinity') return sign * Infinity;
    if (body === 'NaN') return NaN;
    return sign * Number(body);
  };

  const value = () => {
    skip();
    const c = s[i];
    if (c === undefined) fail('unexpected end');
    if (c === '{') {
      if ((depth += 1) > 200) fail('nested too deeply');
      i += 1;
      const obj = {};
      for (;;) {
        skip();
        if (s[i] === '}') break;
        const key = s[i] === '"' || s[i] === "'" ? string() : word();
        skip();
        if (s[i] !== ':') fail('expected ":"');
        i += 1;
        const v = value();
        // Defined as an own property, so a key such as __proto__ cannot change the object's behaviour.
        Object.defineProperty(obj, key, { value: v, enumerable: true, writable: true, configurable: true });
        skip();
        if (s[i] === ',') i += 1;
        else if (s[i] !== '}') fail('expected "," or "}"');
      }
      i += 1;
      depth -= 1;
      return obj;
    }
    if (c === '[') {
      if ((depth += 1) > 200) fail('nested too deeply');
      i += 1;
      const arr = [];
      for (;;) {
        skip();
        if (s[i] === ']') break;
        arr.push(value());
        skip();
        if (s[i] === ',') i += 1;
        else if (s[i] !== ']') fail('expected "," or "]"');
      }
      i += 1;
      depth -= 1;
      return arr;
    }
    if (c === '"' || c === "'") return string();
    if (/[+\-.\d]/.test(c)) return number();
    const w = word();
    if (!Object.hasOwn(WORDS, w)) fail(`unexpected word "${w}"`);
    return WORDS[w];
  };

  const out = value();
  skip();
  if (i < s.length) fail('text after the end of the value');
  return out;
}
