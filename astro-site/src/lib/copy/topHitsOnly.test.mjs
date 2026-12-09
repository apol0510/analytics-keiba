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

test('トップの「昨日の的中結果」は 7/31 版のとおり的中数/レース数・的中率を記録された値から出す・購入点数は表示方式が出すときだけ', () => {
  // MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md §3・§2 で共通原則の「不的中・分母を出さない」より優先）
  const src = stripComments(read('src/pages/index.astro'));
  for (const v of ['yesterdayResults', 'yesterdayJraResults']) {
    assert.ok(src.includes(`{${v}.hitCount}/{${v}.totalCount}`), `${v}: 7/31 版の的中数/レース数`);
    assert.ok(src.includes(`{${v}.totalBetPoints}点`), `${v}: 7/31 版の合計購入点数`);
    // MK 2026-12-07: 記録の 1 レース 5 点は配信の点数と合わないので、点数・回収率は表示方式（recoveryMode.js）が出すときだけ
    assert.ok(src.includes(`{${v}.totalBetPoints != null && (`), `${v}: 購入点数は出すときだけ`);
    assert.ok(src.includes(`{${v}.recoveryRate != null && (`), `${v}: 回収率は出すときだけ`);
  }
  assert.match(src, /umatanDayPointsShown\(latestResult\)/);
  // MK 2026-12-09: 回収率は月間累積回収率（月初からこの開催日まで・実績の月ページの同じ日のカードと同じ値）
  assert.match(src, /recoveryRate: monthToDatePercentShown\(archiveResults, latestResult\.date, 'nankan'\)/);
  assert.match(src, /recoveryRate: monthToDatePercentShown\(archiveResultsJra, latestJraResult\.date, 'jra'\)/);
  assert.match(src, /hitCount: latestResult\.hitRaces/, '的中数はアーカイブの記録値');
  assert.match(src, /totalCount: latestResult\.totalRaces/, 'レース数はアーカイブの記録値');
  assert.ok(!/racePurchasedPoints/.test(src), 'レースごとの購入点数（7/31 版に無い）');
});

test('トップの的中レース一覧は今のデータ（isHit・umatan.payout）を読む・表示の形は 7/31 版のまま（例外 6）', () => {
  // 7/31 版は race.hit で絞っていたが、今のデータは isHit なので一覧が空になっていた
  const src = read('src/pages/index.astro');
  assert.ok(src.includes('{latestResult?.races?.filter(race => race.isHit ?? race.hit).map(race => ('), 'isHit を読む');
  assert.ok(src.includes('Number(race.umatan?.payout ?? race.payout ?? 0).toLocaleString()'), '払戻は umatan.payout');
  assert.ok(src.includes('<div class="yesterday-race-card">'), '7/31 版の表示の形');
  assert.ok(src.includes('{race.betType}{racePointsShown(race) != null && `${racePointsShown(race)}点`}'), '点数は表示方式が出すときだけ');
  const latest = JSON.parse(read('src/data/archiveResults.json'))[0];
  if (latest.hitRaces > 0) assert.ok(latest.races.some((r) => r.isHit ?? r.hit), '最新日の的中レースが一覧に出る');
});

test('トップの合計配当・的中レース一覧はアーカイブの記録値から出す（固定値を書かない）', () => {
  const src = read('src/pages/index.astro');
  assert.match(src, /totalPayout: latestResult\.totalPayout/, '南関の合計配当');
  assert.match(src, /totalPayout: latestJraResult\.totalPayout/, '中央の合計配当');
});
