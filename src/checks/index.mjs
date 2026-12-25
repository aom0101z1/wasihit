// The list of checks: one per campaign in the feed, plus the checks written in code.

import * as agentConfigSecrets from './agent-config-secrets.mjs';
import { runCampaign } from './engine.mjs';
import { loadFeed } from '../feed.mjs';

/**
 * @returns {{checks:{id:string, kind:string, title:string, disclosed:string, summary:string, sources:object[], run:Function}[],
 *            problems:{file:string, problems:string[]}[]}}  newest first
 */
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
  checks.push({ ...agentConfigSecrets.meta, run: agentConfigSecrets.run });
  checks.sort((a, b) => (a.disclosed < b.disclosed ? 1 : a.disclosed > b.disclosed ? -1 : 0));
  return { checks, problems };
}

/** Run the chosen checks (all of them when `only` is empty). A check that throws is reported as unknown, not fatal. */
export function runChecks(ctx, checks, only = []) {
  const wanted = only.length ? checks.filter((c) => only.includes(c.id)) : checks;
  return wanted.map((c) => {
    try {
      return c.run(ctx);
    } catch (err) {
      return {
        id: c.id,
        kind: c.kind,
        title: c.title,
        disclosed: c.disclosed,
        summary: c.summary,
        sources: c.sources,
        status: 'unknown',
        headline: `This check could not finish: ${err && err.message ? err.message : err}`,
        findings: [],
        coverage: [],
        limits: [],
        remediation: [],
      };
    }
  });
}

export const STATUS_ORDER = ['hit', 'exposed', 'note', 'unknown', 'clear'];

/** 0 when nothing needs action, 1 when something was found. */
export function exitCodeFor(results) {
  return results.some((r) => r.status === 'hit' || r.status === 'exposed') ? 1 : 0;
}
