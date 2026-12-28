// Guard, part 4: one call from an agent. Text in, text out, an exit code.
//
// Exit codes are the agents', not wasihit's: 0 means "read my answer" (and no answer
// means no objection), 2 means "blocked, the reason is on standard error". The guard is
// set up to fail closed, so anything it cannot read is blocked with a reason, never
// waved through in silence.

import { oneLine } from '../util/format.mjs';
import { readAction, reply } from './adapters.mjs';
import { decide } from './rules.mjs';

const OFF = 'To switch the guard off, remove the wasihit entries from the agent\'s settings file (wasihit guard shows which).';

/**
 * @param {{text:string, complete:boolean}|null} input  standard input
 * @param {{g:object, places:object[], feed:()=>object, real?:(p:string)=>string|null}} G
 * @returns {{stdout:string, stderr:string, code:number}}
 */
export function runHook(input, G) {
  const blocked = (why) => ({ stdout: '', stderr: `wasihit guard: ${why}, so this action is blocked. ${OFF}\n`, code: 2 });
  if (!input || input.text.trim() === '') {
    return { stdout: '', stderr: 'wasihit guard: nothing arrived on standard input. This command is called by a coding agent; run "wasihit guard" to see how to set it up.\n', code: 2 };
  }
  if (!input.complete) return blocked('the action was too large to read in full');
  let parsed;
  try {
    parsed = JSON.parse(input.text);
  } catch {
    return blocked('the action could not be read (it is not valid JSON)');
  }
  let action;
  let verdict;
  try {
    action = readAction(parsed);
    if (!action) return { stdout: '', stderr: '', code: 0 };
    verdict = decide(action, G);
  } catch (err) {
    return blocked(`the guard failed (${oneLine(String(err && err.message ? err.message : err))}). Please report it at github.com/wasihit/wasihit/issues`);
  }
  // The reason quotes the action, and an action can hold anything. The agent shows the
  // reason to a person, so it stays on one line and whatever in it cannot be seen is
  // written as a mark.
  if (typeof verdict.reason === 'string') verdict = { ...verdict, reason: oneLine(verdict.reason) };
  const line = reply(action, verdict);
  return { stdout: line ? `${line}\n` : '', stderr: '', code: 0 };
}
