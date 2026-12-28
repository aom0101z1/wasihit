// Guard, part 2b: the words of a command that are worth judging.
//
// The rules search a command as text, so a word that only mentions a file would count as
// much as a word that opens it. Two kinds of word can be told apart exactly, and are set
// aside here:
//   - what a search looks for:       grep -rn "process\.env" src      (the pattern)
//   - what is only listed or tested: ls -la .env    [ -f .env ]    git check-ignore .env
// Everything else stays: the files a search looks in, where output is sent, every word of
// every other program.
//
// The doubt goes to the cautious side. When a command uses something this reading does not
// follow (a command inside a command, a here-document, an escaped quote), nothing is set
// aside and the whole command is judged as text, as before.

const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'findstr', 'select-string', 'sls']);
/** Programs that show names and dates, or answer yes or no, and never what is inside a file. */
const LISTERS = new Set(['ls', 'dir', 'stat', 'test', '[', '[[', 'gci', 'get-childitem', 'test-path']);
const GIT_LISTERS = new Set(['check-ignore', 'ls-files']);
/**
 * Programs that pass on, order or count what they are handed and open nothing themselves,
 * in a POSIX shell and in PowerShell alike. (`cat` is not here: in PowerShell it opens the
 * files a listing hands it.)
 */
const FILTERS = new Set(['head', 'tail', 'wc', 'sort', 'uniq', 'grep', 'egrep', 'cut', 'tr', 'column', 'nl', 'select-object', 'select', 'sort-object', 'format-table', 'ft', 'format-list', 'fl', 'measure-object', 'measure', 'out-string']);
/** Words that stand before the program in a part of a command. */
const LEADING = new Set(['if', 'elif', 'while', 'until', 'then', 'else', 'do', '!', 'sudo']);

/**
 * A command cut the way a shell cuts it: parts (between | ; & and line ends), each with
 * its words. Where output is sent (> file) is not a word but a target. Null when the
 * command uses something this reading does not follow: a command inside a command, a
 * here-document, an escaped quote or space, or a new meaning given to a program's name.
 * @returns {{words:{start:number,end:number,text:string}[], targets:{text:string,input:boolean}[], piped:boolean}[]|null}
 *          `piped`: this part is handed the output of the part before it
 */
function cut(command) {
  if (/`|\$\(|[<>]\(|<<|\$['"]|\\["'\s]|(?:^|[\s;&|{])(?:function|alias|set-alias|new-alias|sal|nal)\s/i.test(command)) return null;
  const parts = [];
  let part = { words: [], targets: [], piped: false };
  let start = -1; // where the current word began; -1 between words
  let quote = '';
  let target = ''; // '>' or '<': the next word is where output goes or input comes from
  const close = (end) => {
    if (start === -1) return;
    const text = command.slice(start, end).replace(/["']/g, '');
    if (target) part.targets.push({ text, input: target === '<' });
    else part.words.push({ start, end, text });
    target = '';
    start = -1;
  };
  const next = (piped) => {
    parts.push(part);
    part = { words: [], targets: [], piped };
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") {
      if (start === -1) start = i;
      quote = c;
    } else if (c === '(' || c === ')') {
      return null;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      close(i);
    } else if (c === '\n' || c === ';') {
      close(i);
      next(false);
    } else if (c === '|') {
      close(i);
      if (command[i + 1] === '|') {
        i += 1;
        next(false);
      } else {
        if (command[i + 1] === '&') i += 1;
        next(true);
      }
    } else if (c === '&' && command[i + 1] !== '>') {
      close(i);
      if (command[i + 1] === '&') i += 1;
      next(false);
    } else if (c === '&') {
      close(i); // "&>": the ">" that follows does the rest
    } else if (c === '>' || c === '<') {
      // A number right before it (2>) belongs to the redirection, not to the command.
      if (start !== -1 && /^\d+$/.test(command.slice(start, i))) start = -1;
      else close(i);
      while (command[i + 1] === '>' || command[i + 1] === '&' || command[i + 1] === '|') i += 1;
      target = c;
    } else if (start === -1) {
      start = i;
    }
  }
  if (quote) return null;
  close(command.length);
  next(false);
  return parts;
}

/**
 * The program a part runs, and the index of the first word after it. Only a bare name
 * counts: `./ls` is whatever file stands there, not the program everyone knows.
 */
function programOf(part) {
  let at = 0;
  while (at < part.words.length && (LEADING.has(part.words[at].text.toLowerCase()) || /^\w+=/.test(part.words[at].text))) at += 1;
  if (at >= part.words.length) return null;
  let name = part.words[at].text.replace(/\.exe$/i, '').toLowerCase();
  let from = at + 1;
  if (name === 'git' && from < part.words.length) {
    const sub = part.words[from].text.toLowerCase();
    if (sub === 'grep' || GIT_LISTERS.has(sub)) {
      name = sub === 'grep' ? 'grep' : 'ls';
      from += 1;
    }
  }
  return { name, from };
}

/**
 * Which word of a search is what it looks for: its index, or -1 when that cannot be said
 * for certain. A wrong answer here would hide a file from the rules, so every doubt is -1
 * or a word that is certainly not a file to open.
 */
function patternWord(words, from, name) {
  const after = (i) => (i + 1 < words.length ? i + 1 : -1);
  if (name === 'findstr') {
    for (let i = from; i < words.length; i += 1) {
      if (/^\/[cgf]:/i.test(words[i].text)) return -1; // the text or a list comes with the option
      if (!words[i].text.startsWith('/')) return i;
    }
    return -1;
  }
  if (name === 'select-string' || name === 'sls') {
    // "-Pat" could also be the start of "-Path": only "-Patt…" is the pattern for certain.
    const named = words.findIndex((w, i) => i >= from && /^-patt/i.test(w.text));
    if (named !== -1) return after(named);
    return from < words.length && !words[from].text.startsWith('-') ? from : -1;
  }
  for (let i = from; i < words.length; i += 1) {
    const w = words[i].text;
    if (w === '--') return after(i);
    if (w.startsWith('--')) {
      const option = w.slice(2).split('=')[0];
      // --regexp (and its short forms, which grep accepts) carries the pattern; --file names a file of patterns.
      if ((option.length >= 3 && 'regexp'.startsWith(option)) || option === 'match') return w.includes('=') ? i : after(i);
      if (option.length >= 1 && 'file'.startsWith(option)) return -1;
      continue;
    }
    if (w.length > 1 && w.startsWith('-')) {
      const letters = w.slice(1);
      const e = letters.indexOf('e');
      const f = letters.indexOf('f');
      if (f !== -1 && (e === -1 || f < e)) return -1; // -f: a file of patterns
      if (e !== -1) return e === letters.length - 1 ? after(i) : i; // -e PATTERN, or -ePATTERN
      // Options that take a value of their own: a number of lines, or for rg a filter.
      const last = letters[letters.length - 1];
      if (i + 1 < words.length && (('ABCm'.includes(last) && /^\d+$/.test(words[i + 1].text)) || (name === 'rg' && 'gtTj'.includes(last)))) i += 1;
      continue;
    }
    return i;
  }
  return -1;
}

/** Is what part `k` prints only ever shown, passed on, ordered or counted, and kept nowhere? */
function onlyShown(parts, k) {
  // Names saved to a file or a variable can be handed to another program later on.
  if (!parts[k].targets.every((t) => !t.input && /^(?:\/dev\/null|\$null|nul|\d+)$/i.test(t.text))) return false;
  if (parts[k].words.some((w) => /^-(?:ov|outv|pv|pipelinev)/i.test(w.text))) return false;
  for (let j = k + 1; j < parts.length && parts[j].piped; j += 1) {
    const program = programOf(parts[j]);
    if (!program || !FILTERS.has(program.name) || parts[j].words.some((w) => /[{}]/.test(w.text))) return false;
  }
  return true;
}

/**
 * The command with the words that are only text, or only names, blanked out. The result
 * has the same length, so a position in it is a position in the command.
 * @param {string} command
 */
export function setAside(command) {
  const parts = cut(String(command));
  if (!parts) return command;
  const spans = [];
  parts.forEach((part, k) => {
    const program = programOf(part);
    if (!program) return;
    if (SEARCHERS.has(program.name)) {
      const i = patternWord(part.words, program.from, program.name);
      if (i !== -1) spans.push(part.words[i]);
    } else if (LISTERS.has(program.name) && onlyShown(parts, k)) {
      spans.push(...part.words.slice(program.from));
    }
  });
  let out = command;
  for (const { start, end } of spans) out = out.slice(0, start) + ' '.repeat(end - start) + out.slice(end);
  return out;
}
