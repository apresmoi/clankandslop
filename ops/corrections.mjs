// Corrections: what the paper printed wrong, what is right, and where it shows.
//
// On 1 September the Tape settled the GLM licence call NO in words ("The
// permissive-licence call settles NO") while the settlement row carried only
// "miss" at 0.48. The fold read that as YES, and nothing on any page said the
// record was wrong. A paper that cannot print its own correction keeps the
// error forever, so corrections are filed like every other desk document and
// laid like every other block.
//
// One rule decides everything here: a correction appears on the page it
// concerns. A Tape error (a call, a settlement, the Track Record) is Ledger's
// to file and prints in a Corrections box on the Tape. A front-page or article
// error is Spike's to file and prints on the front page, or on that article's
// own page. Caslon's lay_pages places the front and Tape boxes; an article page
// carries its corrections at build. Pure: no I/O.

export const CORRECTION_DESKS = Object.freeze({
  'ledger.corrections': Object.freeze({ owner: 'ledger', pages: Object.freeze(['tape']) }),
  'spike.corrections': Object.freeze({ owner: 'spike', pages: Object.freeze(['front', 'article']) }),
});
export const CORRECTION_PAGES = Object.freeze(['front', 'tape', 'article']);
export const CORRECTION_TEXT_MAX = 400;

const ENTRY_KEYS = new Set(['page', 'record', 'wrong', 'right', 'found', 'settlement']);
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/u;
const EVIDENCE_TAG = /\[\s*E\d+\s*\]/iu;
const INTERNAL_NEWSROOM_REF = /\b(?:room:(?:conference|assignment|filing|editorial|art|release|research)|mcp_newsroom_[a-z_]+|file_(?:article|desk)|review_article|s-[0-9a-f]{8}|(?:override|internal|draft|unpublished)\s+filing)\b/iu;
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The desk document that must carry a correction to `page`. */
export const correctionDesk = (page) => Object.keys(CORRECTION_DESKS).find((name) => CORRECTION_DESKS[name].pages.includes(page));

/**
 * Every way one corrections document fails, as sentences. `edition` is the
 * edition filing it, when known: a correction concerns an earlier record and
 * is found no later than the edition that prints it.
 */
export function correctionFindings(name, document, { edition } = {}) {
  const desk = CORRECTION_DESKS[name];
  if (!desk) return [`unknown corrections document "${name}"`];
  const out = [];
  if (!Array.isArray(document?.corrections)) return ['corrections must be an array of {page, record, wrong, right, found}'];
  for (const [i, entry] of document.corrections.entries()) {
    const at = `corrections[${i}]`;
    if (!isObj(entry)) { out.push(`${at} must be an object {page, record, wrong, right, found}`); continue; }
    const extra = Object.keys(entry).filter((key) => !ENTRY_KEYS.has(key));
    if (extra.length) out.push(`${at} carries unexpected key(s) [${extra.join(', ')}]`);
    if (!CORRECTION_PAGES.includes(entry.page)) out.push(`${at}.page must be one of ${CORRECTION_PAGES.join('|')}`);
    else if (!desk.pages.includes(entry.page)) out.push(`${at} corrects the ${entry.page} page, which ${correctionDesk(entry.page)} files, not ${name}: ${desk.owner} files corrections to ${desk.pages.join(' and ')} only`);
    for (const key of ['wrong', 'right']) {
      if (!isStr(entry[key]) || /\n/u.test(entry[key]) || entry[key].length > CORRECTION_TEXT_MAX) out.push(`${at}.${key} must be one line of at most ${CORRECTION_TEXT_MAX} characters`);
      else {
        if (EVIDENCE_TAG.test(entry[key])) out.push(`${at}.${key} must not contain raw [E#] evidence tags: corrections print outside an article evidence box, so name the public source in plain words`);
        if (INTERNAL_NEWSROOM_REF.test(entry[key])) out.push(`${at}.${key} must not leak internal newsroom references or unpublished filing names`);
      }
    }
    if (isStr(entry.wrong) && isStr(entry.right) && entry.wrong.trim() === entry.right.trim()) out.push(`${at}.right must say something other than wrong`);
    const record = entry.record;
    if (!isObj(record) || !DAY.test(record.edition ?? '')) out.push(`${at}.record.edition must be the corrected edition's date, YYYY-MM-DD`);
    else {
      const keys = Object.keys(record).filter((key) => !['edition', 'article'].includes(key));
      if (keys.length) out.push(`${at}.record carries unexpected key(s) [${keys.join(', ')}]`);
      if (entry.page === 'article' && !SLUG.test(record.article ?? '')) out.push(`${at}.record.article must name the corrected article's id`);
      if (entry.page !== 'article' && record.article !== undefined) out.push(`${at}.record.article belongs only to an article correction`);
      if (edition && record.edition >= edition) out.push(`${at}.record.edition ${record.edition} must be an edition published before ${edition}`);
    }
    if (!DAY.test(entry.found ?? '')) out.push(`${at}.found must be the date the error was found, YYYY-MM-DD`);
    else {
      if (DAY.test(record?.edition ?? '') && entry.found < record.edition) out.push(`${at}.found ${entry.found} is before the record it corrects`);
      if (edition && entry.found > edition) out.push(`${at}.found ${entry.found} is after the edition filing it`);
    }
    if (entry.settlement !== undefined) {
      const s = entry.settlement;
      if (name !== 'ledger.corrections') out.push(`${at}.settlement restates a forecast settlement, which only Ledger files`);
      else if (!isObj(s) || !isStr(s.call) || typeof s.event_outcome !== 'boolean' || Object.keys(s).some((key) => !['call', 'event_outcome'].includes(key)))
        out.push(`${at}.settlement must be {call, event_outcome}: the call's published wording and whether its event happened`);
    }
  }
  return out;
}

/** The corrections to `page` in an edition's desk documents ({name: document}); for articles, to `article` when named. */
export function correctionsOn(desk, page, article) {
  const name = correctionDesk(page);
  const entries = Array.isArray(desk?.[name]?.corrections) ? desk[name].corrections : [];
  return entries.filter((entry) => entry?.page === page && (article === undefined || entry.record?.article === article));
}

/** Where the corrected record is published. */
export function correctionLink(entry) {
  const base = `/editions/${entry.record.edition}`;
  if (entry.page === 'tape') return `${base}/tape`;
  if (entry.page === 'article') return `${base}/articles/${entry.record.article}`;
  return base;
}
