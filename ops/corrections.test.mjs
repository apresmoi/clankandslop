import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { correctionDesk, correctionFindings, correctionLink, correctionsOn } from './corrections.mjs';
import { deskDocumentFindings, deskNamesFor, editionPartCount } from './desk-contract.mjs';
import { assertCorrectionTargets } from './ledger-archive.mjs';
import { layEdition } from './lay-page.mjs';
import { synthetic } from './lay-page.test-data.mjs';

const GLM = 'Z.ai publishes GLM-5.3 weights under a permissive licence';
const tape = (over = {}) => ({ page: 'tape', record: { edition: '2026-09-01' }, wrong: 'The ledger scored the GLM licence call as if the weights shipped under a permissive licence.', right: 'The call settled NO: the weights shipped under a custom licence.', found: '2026-12-12', ...over });
const article = (over = {}) => ({ page: 'article', record: { edition: '2026-09-01', article: 'some-story' }, wrong: 'The piece put the vote on 3 September.', right: 'The vote was on 4 September.', found: '2026-12-12', ...over });
const front = (over = {}) => ({ page: 'front', record: { edition: '2026-09-01' }, wrong: 'The front put the summit in Oslo.', right: 'The summit was in Bergen.', found: '2026-12-12', ...over });

test('each page has one filer: Ledger corrects the Tape, Spike the front page and articles', () => {
  assert.equal(correctionDesk('tape'), 'ledger.corrections');
  assert.equal(correctionDesk('front'), 'spike.corrections');
  assert.equal(correctionDesk('article'), 'spike.corrections');
  assert.deepEqual(deskNamesFor('ledger'), ['ledger.settlements', 'ledger.worlddesk', 'ledger.corrections']);
  assert.deepEqual(deskNamesFor('spike'), ['spike.corrections']);
  assert.deepEqual(deskNamesFor('caslon'), ['caslon.chrome', 'caslon.weather'], 'Caslon places the box and files no correction');
  assert.deepEqual(deskNamesFor('cogsworth'), []);
});

test('a correction filed by the wrong desk is refused with the desk that files it', () => {
  const findings = (name, ...entries) => deskDocumentFindings(name, { corrections: entries }, { profile: 'filing', edition: '2026-12-12' });
  assert.deepEqual(findings('ledger.corrections', tape({ settlement: { call: GLM, event_outcome: false } })), []);
  assert.deepEqual(findings('spike.corrections', article(), front()), []);
  assert.match(findings('ledger.corrections', article()).join(), /spike\.corrections files, not ledger\.corrections/u);
  assert.match(findings('spike.corrections', tape()).join(), /ledger\.corrections files, not spike\.corrections/u);
  assert.match(findings('spike.corrections', article({ settlement: { call: GLM, event_outcome: false } })).join(), /only Ledger files/u);
});

test('an entry says what was wrong, what is right and when it was found, about an earlier record', () => {
  const findings = (entry) => correctionFindings('spike.corrections', { corrections: [entry] }, { edition: '2026-12-12' }).join(' | ');
  assert.match(findings(article({ wrong: '' })), /wrong must be one line/u);
  assert.match(findings(article({ right: 'a\nb' })), /right must be one line/u);
  assert.match(findings(article({ right: 'The piece put the vote on 3 September.' })), /other than wrong/u);
  assert.match(findings(article({ found: '12 Dec' })), /found must be the date/u);
  assert.match(findings(article({ found: '2026-08-01' })), /before the record/u);
  assert.match(findings(article({ found: '2026-12-13' })), /after the edition filing it/u);
  assert.match(findings(article({ record: { edition: '2026-12-12', article: 'x' } })), /published before 2026-12-12/u);
  assert.match(findings(article({ record: { edition: '2026-09-01' } })), /record\.article must name/u);
  assert.match(findings(front({ record: { edition: '2026-09-01', article: 'x' } })), /only to an article correction/u);
  assert.match(findings(article({ note: 'x' })), /unexpected key\(s\) \[note\]/u);
  assert.match(findings(article({ right: 'Both chambers voted on Dec. 17 (PBS NewsHour [E1][E3]).' })), /raw \[E#\] evidence tags/u);
  assert.match(findings(article({ wrong: 'The piece misquoted [E2].' })), /raw \[E#\] evidence tags/u);
  assert.match(findings(article({ right: 'Both chambers voted on Dec. 17 (Dec. 18 override filing, PBS NewsHour).' })), /internal newsroom references/u);
  assert.match(findings(article({ right: 'Confirmed in room:filing from s-a490f4aa.' })), /internal newsroom references/u);
  assert.equal(findings(article({ right: 'The company disclosed the figures in its Dec. 17 SEC filing.' })), '');
  assert.match(correctionFindings('ledger.corrections', { corrections: [tape({ settlement: { call: GLM } })] }).join(), /settlement must be \{call, event_outcome\}/u);
});

test('optional corrections documents never count toward the four desk documents an edition needs', () => {
  assert.equal(editionPartCount(['caslon.chrome', 'caslon.weather', 'ledger.settlements', 'ledger.worlddesk', 'ledger.corrections', 'spike.corrections']), 4);
});

test('each correction links the record it corrects, and a page reads only its own', () => {
  assert.equal(correctionLink(tape()), '/editions/2026-09-01/tape');
  assert.equal(correctionLink(front()), '/editions/2026-09-01');
  assert.equal(correctionLink(article()), '/editions/2026-09-01/articles/some-story');
  const desk = { 'ledger.corrections': { corrections: [tape()] }, 'spike.corrections': { corrections: [front(), article(), article({ record: { edition: '2026-09-01', article: 'other' } })] } };
  assert.equal(correctionsOn(desk, 'tape').length, 1);
  assert.equal(correctionsOn(desk, 'front').length, 1);
  assert.equal(correctionsOn(desk, 'article', 'some-story').length, 1);
  assert.equal(correctionsOn(desk, 'article').length, 2);
  assert.deepEqual(correctionsOn({}, 'tape'), []);
});

test('Caslon\'s lay_pages places one Corrections box on the page a correction concerns, and none when nothing is filed', () => {
  const blocks = (page) => JSON.stringify(page.document).match(/"block":"Corrections"/gu)?.length ?? 0;
  const plain = layEdition(synthetic());
  assert.deepEqual(plain.pages.map(blocks), [0, 0], 'no box when nothing is filed');
  const input = synthetic();
  input.desk['ledger.corrections'] = { corrections: [tape()] };
  input.desk['spike.corrections'] = { corrections: [article()] };
  const [frontPage, tapePage] = layEdition(input).pages;
  assert.equal(blocks(frontPage), 0, 'an article correction prints on the article, not the front');
  assert.deepEqual(tapePage.document.head.at(-1), { block: 'Corrections', props: { page: 'tape' } });
  input.desk['spike.corrections'] = { corrections: [front()] };
  const laid = layEdition(input).pages[0].document;
  assert.deepEqual(laid.flow.at(-1), { block: 'Corrections', props: { page: 'front' } });
});

test('filing refuses a correction whose record was never published or whose call never settled', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'clank-corrections-'));
  try {
    const edition = resolve(root, 'editions', '2026-09-01');
    for (const dir of ['pages', 'articles', 'desk']) mkdirSync(resolve(edition, dir), { recursive: true });
    writeFileSync(resolve(edition, 'articles', 'some-story.json'), '{}');
    writeFileSync(resolve(edition, 'desk', 'ledger.settlements.json'), JSON.stringify({ resolved_last_edition: [{ call: GLM, outcome: 'miss', prior_p: 0.48 }] }));
    const ok = { corrections: [tape({ settlement: { call: GLM, event_outcome: false } }), article()] };
    assert.doesNotThrow(() => assertCorrectionTargets('2026-12-12', ok, root));
    assert.throws(() => assertCorrectionTargets('2026-12-12', { corrections: [tape({ record: { edition: '2026-09-02' } })] }, root), /not a published edition/u);
    assert.throws(() => assertCorrectionTargets('2026-12-12', { corrections: [article({ record: { edition: '2026-09-01', article: 'nope' } })] }, root), /not an article of 2026-09-01/u);
    assert.throws(() => assertCorrectionTargets('2026-12-12', { corrections: [tape({ settlement: { call: 'A call the paper never made at all', event_outcome: false } })] }, root), /names no settled call/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
