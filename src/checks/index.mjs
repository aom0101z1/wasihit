// The list of checks: one per campaign in the feed, plus the checks written in code.

import * as agentConfigSecrets from './agent-config-secrets.mjs';
import * as agentGuardrails from './agent-guardrails.mjs';
import * as hiddenInstructions from './hidden-instructions.mjs';
import { runCampaign } from './engine.mjs';
import { loadFeed } from '../feed.mjs';
import { oneLine } from '../util/format.mjs';

/**
 * @returns {{checks:{id:string, kind:string, title:string, disclosed?:string, summary:string, sources:object[], run:Function}[],
 *            problems:{file:string, problems:string[]}[]}}  newest first. `kind` is 'campaign' for a
 *            published incident and 'exposure' for a standing check of this machine's own setup;
 *            a standing check that does not follow from one piece of research has no date.
 */
/** The checks written in code. Each module exports meta, page (what it looks at, in plain words) and run. */
export const BUILT_IN = [agentConfigSecrets, hiddenInstructions, agentGuardrails];

export function listChecks(feedDir) {
  const { campaigns, problems } = loadFeed(feedDir);
  const checks = campaigns.map((c) => ({
    id: c.id,
    kind: 'campaign',
    title: c.title,
    disclosed: c.disclosed,
    summary: c.summary,
    sources: c.sources ?? [],
    run: (ctx) => runCampaign(c, ctx),
  }));
  for (const builtIn of BUILT_IN) checks.push({ ...builtIn.meta, run: builtIn.run });
  checks.sort(newestFirst);
  return { checks, problems };
}

/**
 * What a finding says in its title and its evidence is put together from names read on
 * the machine: of an MCP server, a skill, a file. Each is kept to one line, with anything
 * that cannot be seen shown as a mark, so that a name cannot pass itself off as a line of
 * the report.
 */
function tidy(result) {
  if (typeof result.headline === 'string') result.headline = oneLine(result.headline);
  for (const f of result.findings ?? []) {
    if (typeof f.title === 'string') f.title = oneLine(f.title);
    if (Array.isArray(f.evidence)) f.evidence = f.evidence.map((e) => (typeof e === 'string' ? oneLine(e) : e));
  }
  return result;
}

/** Run the chosen checks (all of them when `only` is empty). A check that throws is reported as unknown, not fatal. */
export function runChecks(ctx, checks, only = []) {
  const wanted = only.length ? checks.filter((c) => only.includes(c.id)) : checks;
  return wanted.map((c) => {
    try {
      return tidy(c.run(ctx));
    } catch (err) {
      return {
        id: c.id,
        kind: c.kind,
        title: c.title,
        disclosed: c.disclosed,
        summary: c.summary,
        sources: c.sources,
        status: 'unknown',
        headline: oneLine(`This check could not finish: ${err && err.message ? err.message : err}`),
        findings: [],
        coverage: [],
        limits: [],
        remediation: [],
      };
    }
  });
}

export const STATUS_ORDER = ['hit', 'exposed', 'note', 'unknown', 'clear'];

/** Sort order for checks and results: newest report first, undated standing checks last. */
export function newestFirst(a, b) {
  const x = a.disclosed ?? '';
  const y = b.disclosed ?? '';
  return x < y ? 1 : x > y ? -1 : 0;
}

/** 0 when nothing needs action, 1 when something was found. */
export function exitCodeFor(results) {
  return results.some((r) => r.status === 'hit' || r.status === 'exposed') ? 1 : 0;
}
