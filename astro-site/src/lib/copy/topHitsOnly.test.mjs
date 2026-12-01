/**
 * トップの「的中結果」は的中が主役（MK 2026-11-25・共通 A-2・KAO 事業レビュー c28ac9fb）。
 * 「9/12的中」の分母・的中率・合計購入点数はトップに出さない（全件と算定ルールは /archive/ にだけ置く）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { topHitView } from '../results/topHitView.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (s) => s
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*\*?[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const DAY = {
  date: '2026-11-30', venue: '大井', totalRaces: 12, hitRaces: 3, totalPayout: 11700,
  races: [
    { raceNumber: 1, raceName: 'Ｃ３', isHit: true, betType: '馬単', umatan: { payout: 2020 } },
    { raceNumber: 2, raceName: '２歳', isHit: false, betType: '馬単', umatan: { payout: 15000 } },
    { raceNumber: 3, raceName: 'Ｂ２', isHit: true, betType: '馬単', umatan: { payout: 9210 } },
    { raceNumber: 4, raceName: 'Ｃ１', isHit: true, betType: '馬単', umatan: { payout: 470 } },
  ],
};

test('的中数・的中レース・配当だけを返す（分母・的中率・購入点数を持たない）', () => {
  const v = topHitView(DAY);
  assert.deepEqual(Object.keys(v).sort(), ['bestHit', 'hitCount', 'hitRaceList', 'totalPayout']);
  assert.equal(v.hitCount, 3);
  assert.equal(v.totalPayout, 11700);
  assert.deepEqual(v.hitRaceList.map((r) => [r.raceNumber, r.payout]), [['1R', 2020], ['3R', 9210], ['4R', 470]]);
  assert.deepEqual(v.bestHit, { payout: 9210, label: '3R' });
});

test('現行の形（isHit・umatan.payout）で的中レースを出す（旧 hit・payout も読む）', () => {
  const legacy = { hitRaces: 1, totalPayout: 800, races: [{ raceNumber: '5', hit: true, payout: 800 }, { raceNumber: '6', hit: false, payout: 0 }] };
  const v = topHitView(legacy);
  assert.deepEqual(v.hitRaceList.map((r) => [r.raceNumber, r.payout]), [['5R', 800]]);
  assert.deepEqual(v.bestHit, { payout: 800, label: '5R' });
});

test('中央の複数会場は最高配当に会場名を付ける', () => {
  const jra = { hitRaces: 2, totalPayout: 3000, races: [
    { venue: '東京', raceNumber: 1, isHit: true, umatan: { payout: 1000 } },
    { venue: '京都', raceNumber: 9, isHit: true, umatan: { payout: 2000 } },
  ] };
  assert.deepEqual(topHitView(jra).bestHit, { payout: 2000, label: '京都9R' });
});

test('的中 0 の日は 0 のタイルを出さない（合計配当 0・最高配当なし）', () => {
  const v = topHitView({ hitRaces: 0, totalPayout: 0, races: [{ raceNumber: 1, isHit: false }] });
  assert.equal(v.hitCount, 0);
  assert.equal(v.totalPayout, 0);
  assert.equal(v.bestHit, null);
  assert.deepEqual(v.hitRaceList, []);
  assert.equal(topHitView(null).hitCount, 0);
});

test('トップに分母・的中率・合計購入点数を出さない', () => {
  const src = stripComments(read('src/pages/index.astro'));
  assert.ok(!/hitCount\}\s*\/\s*\{/.test(src), '的中の分母（{hitCount}/{totalCount}）');
  assert.ok(!/totalCount/.test(src), 'totalCount');
  assert.ok(!/Results\.hitRate\}/.test(src), '的中率のタイル');
  assert.ok(!src.includes('合計購入点数'), '合計購入点数');
  assert.ok(!/totalBetPoints/.test(src), 'totalBetPoints');
  assert.ok(!/racePurchasedPoints/.test(src), 'レースごとの購入点数');
});

test('トップの的中数・合計配当は 0 のとき出さない', () => {
  const src = read('src/pages/index.astro');
  for (const v of ['yesterdayResults', 'yesterdayJraResults']) {
    assert.ok(src.includes(`{${v}.hitCount > 0 && (`), `${v}: 的中数のバッジ`);
    assert.ok(src.includes(`{${v}.totalPayout > 0 && (`), `${v}: 合計配当`);
  }
  assert.ok(src.includes('yesterdayResults?.hitRaceList.map('), '南関の的中レース一覧は topHitView から');
});
