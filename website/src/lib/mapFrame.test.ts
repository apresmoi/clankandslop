import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { mapHeightRatio, sideMapWidthPercent, SIDE_MAP_MAX_HEIGHT_RATIO } from './mapFrame.ts';

const drawnHeightRatio = (cols: number, rows: number) => (sideMapWidthPercent(cols, rows) / 100) * mapHeightRatio(cols, rows);

test('the standard wide raster keeps the full column', () => {
  assert.equal(sideMapWidthPercent(140, 48), 100);
  assert.equal(sideMapWidthPercent(172, 40), 100);
});

test('the 2026-11-29 Taiwan crop is narrowed to the cap', () => {
  assert.ok(mapHeightRatio(84, 48) > 0.9, 'unbounded, it stands nearly as tall as the column is wide');
  assert.equal(sideMapWidthPercent(84, 48), 62.99);
  assert.ok(sideMapWidthPercent(104, 44) < 100, 'a squarish lead re-crop is narrowed too');
  assert.ok(drawnHeightRatio(84, 48) <= SIDE_MAP_MAX_HEIGHT_RATIO + 1e-9);
});

test('no raster shape can exceed the cap', () => {
  for (let cols = 20; cols <= 200; cols += 4)
    for (let rows = 8; rows <= 96; rows += 4)
      assert.ok(drawnHeightRatio(cols, rows) <= SIDE_MAP_MAX_HEIGHT_RATIO + 1e-4, `${cols}x${rows}`);
});

test('every archived map stays inside the cap', () => {
  const editions = resolve(import.meta.dirname, '../../../content/editions');
  let seen = 0;
  for (const edition of readdirSync(editions)) {
    let files: string[] = [];
    try { files = readdirSync(resolve(editions, edition, 'maps')); } catch { continue; }
    for (const file of files.filter((name) => name.endsWith('.json'))) {
      const { cols, rows } = JSON.parse(readFileSync(resolve(editions, edition, 'maps', file), 'utf8'));
      assert.ok(drawnHeightRatio(cols, rows) <= SIDE_MAP_MAX_HEIGHT_RATIO + 1e-4, `${edition}/${file}`);
      seen += 1;
    }
  }
  assert.ok(seen > 100, 'the archive was read');
});

test('a missing size falls back to the full column', () => {
  assert.equal(sideMapWidthPercent(0, 48), 100);
  assert.equal(sideMapWidthPercent(84, Number.NaN), 100);
});
