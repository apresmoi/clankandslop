// Reads the published editions into the shape ops/open-clocks.mjs folds.
//
// Published editions come from the content volume in a container and from
// content/ in a checkout; publicContentRoot refuses a volume the host has not
// landed rather than letting the ledger come back silently empty.
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { publicContentRoot } from '../agentic-org/scripts/public-content.mjs';
import { NOTE_MIN_WORDS, SETTLE_GRACE_DAYS, carriedCalls, dueCallFindings, ledgerHistory, missingLedgerRows, matchesEvent } from './open-clocks.mjs';
import { callState } from './ledger-states.mjs';
import { readLedgerEdition } from './ledger-inputs.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** `[{date, settlements, articles, calls, corrections}]` for every published edition before `before` (all, if omitted). */
export function archiveLedger(contentRoot = publicContentRoot(), { before } = {}) {
  const dir = resolve(contentRoot, 'editions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => DATE.test(name) && (before === undefined || name < before)).sort().map((date) => readLedgerEdition(resolve(dir, date), date));
}

/**
 * Refuses a `ledger.settlements` filing that drops a call still open from an
 * earlier edition, or leaves a due call unexplained. Settling needs evidence
 * and stays Ledger's judgement; what this forbids is a call vanishing
 * unsettled, as the IEA call did on 5 October, and an overdue call printed as
 * plain "open" with no word on what was checked, as three were on 6 October.
 */
export function assertCarriedRows(edition, document, contentRoot = publicContentRoot()) {
  const history = ledgerHistory(archiveLedger(contentRoot, { before: edition }));
  const missing = missingLedgerRows(history, edition, document);
  if (missing.length > 0)
    throw new Error(`ledger.settlements drops ${missing.length} call(s) still open from earlier editions — a call stays on the ledger until a row settles it hit, miss or cancelled. Add these rows (keep outcome "open" unless a record you can name settles it) and file again: ${JSON.stringify(missing)}`);
  const findings = dueCallFindings(history, edition, document);
  const overdue = findings.filter((f) => f.must_settle);
  if (overdue.length > 0)
    throw new Error(`ledger.settlements keeps ${overdue.length} call(s) open more than ${SETTLE_GRACE_DAYS} days past their deadline — a call that far past its window is settled, not explained: "miss" when the record that would make it a hit is still absent after checking the corpus and the research answer (say what you searched in "note"), "hit" when that record exists (name it in "note"), or "cancelled" with the reason in "note" when no public record could ever decide it as worded. Fix these rows and file again: ${JSON.stringify(overdue.map(({ must_settle, ...f }) => f))}`);
  const due = findings;
  if (due.length > 0)
    throw new Error(`ledger.settlements leaves ${due.length} due call(s) unexplained — each call whose deadline has passed is settled "hit" or "miss" from a record you can name, "cancelled" with the reason in "note", or stays "open" with a "note" of at least ${NOTE_MIN_WORDS} words saying what you checked and why it is still unresolved (e.g. "Checked the day's corpus and research answer ledger-<date>-calls; no IEA schedule found by 16:00 UTC"). Fix these rows and file again: ${JSON.stringify(due)}`);
}

/**
 * The due calls a `ledger.settlements` filing for `edition` keeps "open":
 * deadline passed, nothing on the record settles them yet. These are what
 * Ledger asks the research sensor about. `[{call, deadline}]`.
 */
export function openDueCalls(edition, document, contentRoot = publicContentRoot()) {
  const history = ledgerHistory(archiveLedger(contentRoot, { before: edition }));
  const rows = Array.isArray(document?.resolved_last_edition) ? document.resolved_last_edition : [];
  return carriedCalls(history, edition).filter((entry) => callState(entry, edition) === 'due' && (rows.find(row => matchesEvent(entry, row))?.outcome ?? 'open') === 'open').map(({ call, deadline }) => ({ call, deadline: deadline ?? null }));
}

/**
 * Refuses a corrections document whose entries point at nothing: an edition
 * that was never published, an article that edition did not carry, or a
 * settlement correction naming a call the ledger never settled. Shape and
 * routing are the desk contract's (ops/corrections.mjs); this is the part only
 * the published archive can answer.
 */
export function assertCorrectionTargets(edition, document, contentRoot = publicContentRoot()) {
  const editions = resolve(contentRoot, 'editions');
  const history = ledgerHistory(archiveLedger(contentRoot, { before: edition }), { epoch: '0000-00-00' });
  const out = [];
  for (const [i, entry] of (document?.corrections ?? []).entries()) {
    const record = entry?.record ?? {};
    if (!existsSync(resolve(editions, String(record.edition), 'pages'))) { out.push(`corrections[${i}].record.edition ${record.edition} is not a published edition`); continue; }
    if (entry.page === 'article' && !existsSync(resolve(editions, record.edition, 'articles', `${record.article}.json`))) out.push(`corrections[${i}].record.article "${record.article}" is not an article of ${record.edition}`);
    if (entry.settlement !== undefined) {
      const settled = history.find((candidate) => matchesEvent(candidate, entry.settlement));
      if (!settled || settled.outcome === 'open' || settled.outcome === 'cancelled') out.push(`corrections[${i}].settlement.call names no settled call on the ledger; copy the call's published wording from the settlement row it corrects`);
      else if (settled.settled_on !== record.edition) out.push(`corrections[${i}].record.edition must be ${settled.settled_on}, the edition that settled that call`);
    }
  }
  if (out.length) throw new Error(`corrections refused, nothing was recorded: ${out.join('; ')}`);
}
