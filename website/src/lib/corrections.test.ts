import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { articleCorrectionIndex, pageCorrections } from './corrections.ts';

test('a correction prints on the page it concerns, with what was wrong, what is right, when it was found and the record it links', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'clank-corrections-site-'));
  try {
    const desk = resolve(root, 'editions', '2026-12-12', 'desk');
    mkdirSync(desk, { recursive: true });
    writeFileSync(resolve(desk, 'ledger.corrections.json'), JSON.stringify({ corrections: [{ page: 'tape', record: { edition: '2026-09-01' }, wrong: 'W', right: 'R', found: '2026-12-12' }] }));
    writeFileSync(resolve(desk, 'spike.corrections.json'), JSON.stringify({ corrections: [{ page: 'article', record: { edition: '2026-09-01', article: 'story' }, wrong: 'W2', right: 'R2', found: '2026-12-11' }] }));
    assert.deepEqual(pageCorrections('2026-12-12', 'tape', root), [{ wrong: 'W', right: 'R', found: '2026-12-12', foundLabel: '12 Dec 2026', recordLabel: 'The Tape, 1 Sept 2026', href: '/editions/2026-09-01/tape' }]);
    assert.deepEqual(pageCorrections('2026-12-12', 'front', root), [], 'no box on a page with nothing filed');
    const index = articleCorrectionIndex(['2026-12-12', '2026-12-11'], root);
    assert.deepEqual([...index.keys()], ['2026-09-01/story']);
    assert.equal(index.get('2026-09-01/story')![0].href, '/editions/2026-09-01/articles/story');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
