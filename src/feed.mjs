// Loads the campaign feed that ships inside the package (feed/campaigns/*.json).
// The feed is plain data bundled with each release. Nothing is downloaded at run time.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listDir } from './util/fs.mjs';
import { readJson, isObject } from './util/jsonc.mjs';
import { knownIndicatorTypes } from './checks/engine.mjs';

export const FEED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'feed', 'campaigns');
export const FEED_SCHEMA = 1;

/** Problems with one campaign file, as text. An empty list means it is valid. */
export function validateCampaign(c) {
  const problems = [];
  if (!isObject(c)) return ['not a JSON object'];
  if (c.schema !== FEED_SCHEMA) problems.push(`schema must be ${FEED_SCHEMA}`);
  for (const key of ['id', 'title', 'disclosed', 'summary']) {
    if (typeof c[key] !== 'string' || c[key] === '') problems.push(`"${key}" is required`);
  }
  if (typeof c.id === 'string' && !/^[a-z0-9][a-z0-9-]*$/.test(c.id)) problems.push('"id" must be lower-case letters, digits and hyphens');
  if (typeof c.disclosed === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(c.disclosed)) problems.push('"disclosed" must be a date like 2026-12-21');
  if (c.short !== undefined && (typeof c.short !== 'string' || c.short === '' || c.short.length > 200)) problems.push('"short" must be one sentence of at most 200 characters');
  if (!Array.isArray(c.sources) || c.sources.length === 0) problems.push('at least one source is required: every indicator must be traceable to published research');
  else for (const s of c.sources) if (!isObject(s) || typeof s.url !== 'string' || !/^https:\/\//.test(s.url)) problems.push('each source needs an https url');
  if (!Array.isArray(c.indicators) || c.indicators.length === 0) problems.push('at least one indicator is required');
  else {
    const known = new Set(knownIndicatorTypes());
    const ids = new Set();
    for (const ind of c.indicators) {
      if (!isObject(ind)) {
        problems.push('an indicator is not an object');
        continue;
      }
      if (typeof ind.id !== 'string' || ind.id === '') problems.push('every indicator needs an "id"');
      else if (ids.has(ind.id)) problems.push(`duplicate indicator id "${ind.id}"`);
      else ids.add(ind.id);
      if (!known.has(ind.type)) problems.push(`indicator "${ind.id}": unknown type "${ind.type}"`);
      if (ind.level !== undefined && !['note', 'warning', 'critical'].includes(ind.level)) problems.push(`indicator "${ind.id}": level must be note, warning or critical`);
      if (typeof ind.meaning !== 'string' || ind.meaning === '') problems.push(`indicator "${ind.id}": "meaning" is required, in plain words`);
      if (ind.type === 'mcp-command') {
        const listed = (key) => Array.isArray(ind[key]) && ind[key].length > 0 && ind[key].every((v) => typeof v === 'string' && v !== '');
        if (!listed('commands') && !listed('contains')) problems.push(`indicator "${ind.id}": needs "commands" or "contains"`);
        // The indicator it defers to has to run first, so it has to come earlier in the file.
        if (ind.unlessRead !== undefined) {
          const earlier = c.indicators.slice(0, c.indicators.indexOf(ind)).find((x) => isObject(x) && x.id === ind.unlessRead);
          if (!earlier || earlier.type !== 'file-contains') problems.push(`indicator "${ind.id}": "unlessRead" must name an earlier file-contains indicator`);
        }
      }
    }
  }
  return problems;
}

/**
 * @returns {{campaigns:object[], problems:{file:string, problems:string[]}[]}}
 *          Campaigns newest first. A file that fails validation is reported and skipped.
 */
export function loadFeed(dir = FEED_DIR) {
  const campaigns = [];
  const problems = [];
  for (const e of listDir(dir, null)) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    const file = path.join(dir, e.name);
    const json = readJson(file, null);
    const found = json === undefined ? ['not readable as JSON'] : validateCampaign(json);
    if (found.length) problems.push({ file, problems: found });
    else campaigns.push(json);
  }
  campaigns.sort((a, b) => (a.disclosed < b.disclosed ? 1 : a.disclosed > b.disclosed ? -1 : 0));
  return { campaigns, problems };
}
