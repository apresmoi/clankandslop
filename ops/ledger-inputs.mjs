// One published edition as the ledger fold reads it. Shared by Ledger's
// filing gate (ops/ledger-archive.mjs) and the site's Track Record and
// /method (website/src/lib/track-record.ts), so the two cannot fold different
// records. Depends on nothing outside ops/: the site build copies only
// website/, ops/ and content/.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const readIf = (file, fallback) => (existsSync(file) ? readJson(file) : fallback);

/** Every `{question, call}` direction a page's Forecast Ledger printed. */
export function printedCalls(page) {
  const out = [];
  const walk = (value) => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (value === null || typeof value !== 'object') return;
    if (value.block === 'ForecastLedger' && Array.isArray(value.props?.open_calls))
      for (const row of value.props.open_calls) if (typeof row?.question === 'string') out.push({ question: row.question, call: row.call });
    Object.values(value).forEach(walk);
  };
  walk(page);
  return out;
}

/** `{date, settlements, articles, calls, corrections}` for the edition directory `dir`. */
export function readLedgerEdition(dir, date) {
  const articlesDir = resolve(dir, 'articles');
  const articles = existsSync(articlesDir) ? readdirSync(articlesDir).filter((f) => f.endsWith('.json')).sort().map((f) => readJson(resolve(articlesDir, f))) : [];
  return {
    date,
    settlements: readIf(resolve(dir, 'desk', 'ledger.settlements.json'), { resolved_last_edition: [] }),
    articles,
    calls: printedCalls(readIf(resolve(dir, 'pages', 'tape.json'), null)),
    corrections: readIf(resolve(dir, 'desk', 'ledger.corrections.json'), { corrections: [] }).corrections ?? [],
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** `[{date, settlements, articles, calls, corrections}]` for every edition under `contentRoot` before `before` (all, if omitted). */
export function readLedgerArchive(contentRoot, { before } = {}) {
  const dir = resolve(contentRoot, 'editions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => DATE.test(name) && (before === undefined || name < before)).sort().map((date) => readLedgerEdition(resolve(dir, date), date));
}
