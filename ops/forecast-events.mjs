import { createHash } from 'node:crypto';
import { callDeadline } from './ledger-states.mjs';

export const wordingKey = (call) => String(call ?? '').toLowerCase().replace(/\s+/gu, ' ').trim();
const thirdPerson = verb => /^have$/iu.test(verb) ? 'has' : /(?:s|sh|ch|x|z|o)$/iu.test(verb) ? `${verb}es` : /[^aeiou]y$/iu.test(verb) ? `${verb.slice(0, -1)}ies` : `${verb}s`;

export function forecastEvent(call, opened, metadata = {}) {
  const published = String(call).trim();
  const clause = published.replace(/^yes if\s+/iu, '').split(/;\s*(?:no if|otherwise no|no otherwise)\b/iu)[0].replace(/[.]$/u, '');
  let negative = false;
  const affirmative = clause
    .replace(/^no\s+/iu, () => { negative = true; return ''; })
    .replace(/\b(does|do)(?: not|n't)\s+([a-z]+)\b/iu, (match, auxiliary, verb, offset) => {
      if (/[,;]|\b(?:that|which|who|and|or|if)\b/iu.test(clause.slice(0, offset))) return match;
      negative = true;
      return auxiliary.toLowerCase() === 'does' ? thirdPerson(verb) : verb;
    })
    .replace(/\b(is|are|will)(?: not|n't)\b/iu, (match, auxiliary, offset) => {
      if (/[,;]|\b(?:that|which|who|and|or|if)\b/iu.test(clause.slice(0, offset))) return match;
      negative = true; return auxiliary;
    })
    .replace(/^(?:a|an)\s+/iu, '');
  const negated = metadata.negated ?? negative;
  if (negative && !negated) throw new Error('Negative forecast wording conflicts with explicit affirmative polarity');
  // Explicit links can orient paraphrases whose grammar is not recognized.
  const canonical = negated && !negative ? `the following condition is false: “${clause}”` : affirmative;
  const deadline = callDeadline(call, opened);
  const identity = `${wordingKey(canonical)}|${deadline ?? ''}`;
  return {
    event_id: metadata.event_id ?? `event-${createHash('sha256').update(identity).digest('hex').slice(0, 24)}`,
    negated,
    deadline,
    call: negated ? `Yes if ${canonical}; no if that event does not occur by that deadline.` : published,
  };
}

export const orientedProbability = (p, negated) => negated ? Math.round((1 - p) * 1e12) / 1e12 : p;
export const directionalOutcome = (p, eventOutcome) => (p >= 0.5) === eventOutcome ? 'hit' : 'miss';
// The legacy reading of a bare hit/miss row: it assumes the paper's direction
// was the probability's. Row-level displays of what an edition printed use it;
// the ledger fold uses observedAnswer, which refuses to assume.
export const eventHappened = (entry) => typeof entry.event_outcome === 'boolean' ? entry.event_outcome : (entry.prior_p >= 0.5) === (entry.outcome === 'hit');

const pct = (p) => `${Math.round(p * 100)}%`;

/**
 * What a settlement row says happened, kept apart from whether the call was
 * right. `published` is the direction ('YES'|'NO') the paper last printed
 * beside the call, when a page recorded one.
 *
 * An explicit `event_outcome` is the record. A row from before that field
 * carries only hit/miss, which is relative to a direction the row never
 * names. The answer is read off it only when the printed direction and the
 * probability agree; when they disagree the same row means opposite things
 * (the GLM licence call printed YES at 48% and was settled NO in words, so
 * "miss" read against 48% said YES). Then there is no answer to score, only a
 * conflict: `{conflict}`, and the call is quarantined until a correction
 * states what happened. Returns `{event_outcome, observed_from}` otherwise.
 */
export function observedAnswer(row, published) {
  if (typeof row?.event_outcome === 'boolean') return { event_outcome: row.event_outcome, observed_from: 'record' };
  const leaning = row.prior_p >= 0.5 ? 'YES' : 'NO';
  if ((published === 'YES' || published === 'NO') && published !== leaning)
    return { conflict: `the page printed the call ${published} at ${pct(row.prior_p)}, which leans ${leaning}, and the "${row.outcome}" row does not say whether the event happened` };
  return { event_outcome: (leaning === 'YES') === (row.outcome === 'hit'), observed_from: 'inferred' };
}
