// Characters that are invisible to a person reading a file but are read by a model.
// Instruction files (rules, skills, CLAUDE.md, AGENTS.md) are plain text that an agent
// follows, so invisible text in them is a way to give an agent instructions its user
// never sees.

const STRONG = [
  [0x202a, 0x202e, 'bidirectional override'],
  [0x2066, 0x2069, 'bidirectional isolate'],
  [0xe0000, 0xe007f, 'Unicode tag character'],
  [0xe0100, 0xe01ef, 'variation selector (supplement)'],
];

// Common in ordinary text one at a time (and U+200D joins emoji), so these count only in bulk.
const WEAK = new Set([0x200b, 0x200c, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x180e, 0x3164, 0xfeff]);
const WEAK_THRESHOLD = 8;

/**
 * @returns {{count:number, kinds:string[]}|null} null when nothing suspicious was found.
 */
export function hiddenCharacters(text) {
  const kinds = new Map();
  let weak = 0;
  let first = true;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (first) {
      first = false;
      if (cp === 0xfeff) continue; // a byte-order mark at the very start is normal
    }
    if (cp < 0x180e) continue;
    if (WEAK.has(cp)) {
      weak += 1;
      continue;
    }
    for (const [lo, hi, label] of STRONG) {
      if (cp >= lo && cp <= hi) {
        kinds.set(label, (kinds.get(label) ?? 0) + 1);
        break;
      }
    }
  }
  if (weak >= WEAK_THRESHOLD) kinds.set('zero-width character', weak);
  if (kinds.size === 0) return null;
  let count = 0;
  for (const n of kinds.values()) count += n;
  return { count, kinds: [...kinds.keys()] };
}
