// The Corrections box's data: what each filed correction says and where its
// record lives. The rules (who files what, which page prints it) are
// ops/corrections.mjs; this only reads the filed desk documents.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { contentRoot, listEditionDates } from './edition.ts';
import { CORRECTION_DESKS, correctionLink, correctionsOn } from '../../../ops/corrections.mjs';

export type CorrectionPage = 'front' | 'tape' | 'article';
export interface Correction { page: CorrectionPage; record: { edition: string; article?: string }; wrong: string; right: string; found: string }
export interface CorrectionView { wrong: string; right: string; found: string; foundLabel: string; recordLabel: string; href: string }

const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const PAGE_LABEL: Record<CorrectionPage, string> = { front: 'Front page', tape: 'The Tape', article: 'Article' };

/** The corrections desk documents an edition filed, by name. */
export function correctionDesk(date: string, root: string = contentRoot): Record<string, { corrections: Correction[] }> {
  const out: Record<string, { corrections: Correction[] }> = {};
  for (const name of Object.keys(CORRECTION_DESKS)) {
    const file = resolve(root, 'editions', date, 'desk', `${name}.json`);
    if (existsSync(file)) out[name] = JSON.parse(readFileSync(file, 'utf-8'));
  }
  return out;
}

export const correctionView = (entry: Correction): CorrectionView => ({
  wrong: entry.wrong, right: entry.right, found: entry.found, foundLabel: day(entry.found),
  recordLabel: `${PAGE_LABEL[entry.page]}, ${day(entry.record.edition)}`, href: correctionLink(entry),
});

/** What the front or the Tape of `date` prints: the corrections that edition filed for that page. */
export function pageCorrections(date: string, page: 'front' | 'tape', root: string = contentRoot): CorrectionView[] {
  return (correctionsOn(correctionDesk(date, root), page) as Correction[]).map(correctionView);
}

/** Every article correction filed in `dates`, keyed by the corrected `<edition>/<article>`. */
export function articleCorrectionIndex(dates: string[], root: string = contentRoot): Map<string, CorrectionView[]> {
  const index = new Map<string, CorrectionView[]>();
  for (const date of [...dates].sort())
    for (const entry of correctionsOn(correctionDesk(date, root), 'article') as Correction[]) {
      if (entry.record.edition >= date) continue;
      const key = `${entry.record.edition}/${entry.record.article}`;
      index.set(key, [...(index.get(key) ?? []), correctionView(entry)]);
    }
  return index;
}

let built: Map<string, CorrectionView[]> | undefined;
/** The corrections later editions filed against the article `slug` of `date`. */
export function articleCorrections(date: string, slug: string): CorrectionView[] {
  built ??= articleCorrectionIndex(listEditionDates());
  return built.get(`${date}/${slug}`) ?? [];
}
