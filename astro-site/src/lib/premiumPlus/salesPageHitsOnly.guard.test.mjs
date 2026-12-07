/**
 * 販売ページ /premium-plus-v2/ の実績の見せ方。
 * MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md・§2 で 11/25 の「的中が主役」と 12/7 途中の「的中の抜粋」より優先）。
 * 7/31 版はカード（最新 8 件）・帯（最新 14 件）に全件を渡し、不的中も ✅ / × で出す。その形を確かめる。
 * hitResults（的中だけの抜粋）の単体の性質は残す（実績ページ・他の導線で使う）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { hitResults, latestCards } from '../premiumPlusResults.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, '..', '..', rel), 'utf8');

const sample = [
  { date: '2026-11-20', first: [1], second: [2, 3], third: [2, 3, 4], isHit: false, payout: 0 },
  { date: '2026-11-21', first: [5], second: [6], third: [7, 8], isHit: true, payout: 52300 },
  { date: '2026-11-22', first: [3], second: [1], third: [2], payout: 18000 },
  { date: '2026-11-23', first: [4], second: [5], third: [6], isHit: false },
];

test('hitResults は的中だけを最新順で返す（payout > 0 も的中）', () => {
  const r = hitResults(sample);
  assert.deepEqual(r.map((e) => e.date), ['2026-11-22', '2026-11-21']);
  assert.ok(r.every((e) => e.isHit && e.payout > 0));
  assert.deepEqual(hitResults(null), []);
});

test('販売ページのカードは的中した回だけから作る', () => {
  const cards = latestCards(hitResults(sample));
  assert.equal(cards.length, 2);
  assert.ok(cards.every((c) => c.isHit));
});

test('販売ページは 7/31 版のとおり全件（不的中を含む）を記録から渡す・統計は記録から数える', () => {
  const page = read('pages/premium-plus-v2.astro');
  assert.match(page, /const ppCards = latestCards\(ppResultsRaw, \{ limit: 8 \}\)/, '7/31 版のカード');
  assert.match(page, /sortResults\(ppResultsRaw\)\.slice\(0, 14\)/, '7/31 版の帯');
  assert.match(page, /const ppStats = computeStats\(ppResultsRaw\)/, '統計は記録から数える');
  const body = page.split('</style>').slice(1).join('</style>');
  assert.ok(body.includes("e.isHit ? '✅' : '×'"), '7/31 版の帯の結果アイコン');
});

test('全件は実績ページ /results-showcase/premium-plus/ に置く', () => {
  const p = read('pages/results-showcase/premium-plus.astro');
  assert.match(p, /premiumPlusResults\.json/);
  assert.match(p, /normalizeResult/);
  assert.ok(!p.includes('hitResults'), '実績ページは全件（的中だけに絞らない）');
});
