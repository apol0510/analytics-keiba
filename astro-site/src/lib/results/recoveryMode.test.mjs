import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RECOVERY_MODE, RECOVERY_MODES, recoveryShown, umatanRecovery, umatanDayRecovery, umatanRule, racePointsShown,
  RECOVERY_SUBNOTE, NANKAN_SIM_FROM, simEligible, isNankanEntry,
} from './recoveryMode.js';
import { summarizeAiDays } from './aiBetPoints.js';
import { summarizeSimulationV2 } from './simulatedRecoveryV2.js';

const here = dirname(fileURLToPath(import.meta.url));
const data = (f) => JSON.parse(readFileSync(join(here, '..', '..', 'data', f), 'utf8'));
const nankan = data('archiveResults.json');
const jra = data('archiveResultsJra.json');

test('既定は C（事後シミュレーション ak-sim-v2・MK 2026-12-07）・値は archive から毎回数える', () => {
  assert.equal(RECOVERY_MODE, RECOVERY_MODES.SIM_V2);
  assert.equal(recoveryShown(), true);
  assert.equal(RECOVERY_SUBNOTE, '払戻確定後の参考試算');
  // 南関は v2 の定義どおり 2026-04-15 以降だけ（BET_POINT_LOGIC.md）・中央は全期間
  assert.equal(NANKAN_SIM_FROM, '2026-04-15');
  const n = umatanRecovery(nankan);
  assert.equal(n.rate, summarizeSimulationV2(nankan.filter((e) => e.date >= '2026-04-15')).weightedRate);
  assert.equal(n.from >= '2026-04-15', true);
  assert.equal(umatanRecovery(jra).rate, summarizeSimulationV2(jra).weightedRate);
  // 1 日分は C でもその日の算定値を出す・レースの点数は出さない（配信の点数と違うため）
  const day = nankan.find((e) => e.date >= '2026-04-15');
  assert.equal(umatanDayRecovery(day).rate, summarizeSimulationV2([day]).weightedRate);
  assert.equal(racePointsShown(day.races[0]), null);
});

test('決定時（2026-11-06 のデータ・南関 04-15〜11-05・中央 〜11-01）の 146.2% / 156.9% と同じ計算（期間の切り方）', () => {
  // 今のデータは 11-19 の同着の精算直し（+0.4）と 12-07 の 117R の戻し（−0.5）を含むので、同じ期間で 146.1% / 156.9%
  const nk = umatanRecovery(nankan.filter((e) => e.date <= '2026-11-05'));
  const jr = umatanRecovery(jra.filter((e) => e.date <= '2026-11-01'));
  assert.equal(nk.from, '2026-04-15');
  assert.ok(Math.abs(nk.rate - 146.2) <= 0.2, `南関 ${nk.rate}`);
  assert.ok(Math.abs(jr.rate - 156.9) <= 0.2, `中央 ${jr.rate}`);
});

test('南関の 2026-04-15 より前（旧基準）は数えない・会場の無い旧 snapshot は南関・中央の日は全期間', () => {
  assert.equal(isNankanEntry({ venue: '大井' }), true);
  assert.equal(isNankanEntry({ venue: '東京・京都' }), false);
  assert.equal(isNankanEntry({}), true);
  const before = { date: '2026-04-14', venue: '浦和', totalRaces: 1, races: [{ isHit: true, umatan: { payout: 5000 } }] };
  const after = { date: '2026-04-15', venue: '浦和', totalRaces: 1, races: [{ isHit: true, umatan: { payout: 5000 } }] };
  const jraDay = { date: '2026-02-14', venue: '東京', totalRaces: 1, races: [{ isHit: true, umatan: { payout: 3000 } }] };
  assert.deepEqual(simEligible([before, after, jraDay]).map((e) => e.date), ['2026-04-15', '2026-02-14']);
  assert.equal(umatanRecovery([before]), null);
  assert.equal(umatanRecovery([before, after]).payout, 5000);
});

test('A: 配信した全組（本線＋抑え）を分母にする・aiBetPoints の算定と同じ値', () => {
  for (const entries of [nankan, jra]) {
    const r = umatanRecovery(entries, RECOVERY_MODES.DELIVERED);
    const full = entries.filter((e) => summarizeAiDays([e]).fullDays === 1);
    const s = summarizeAiDays(full);
    assert.equal(r.rate, s.recoveryRate);
    assert.equal(r.investment, s.points * 100);
    assert.ok(r.rate < 100, '配信どおりに買うと 100% 未満（2026-12 時点のデータ）');
  }
  assert.match(umatanRule(RECOVERY_MODES.DELIVERED), /配信した買い目の全組/);
});

test('C: 事後シミュレーション v2 と同じ値・算定条件に「事後に点数を決める」ことを書く', () => {
  // 払戻を umatan.payout に持つ日（2026-04-15 以降の南関・中央の全期間）は v2 の算定そのもの
  for (const entries of [nankan.filter((e) => e.date >= '2026-04-15'), jra]) {
    const r = umatanRecovery(entries, RECOVERY_MODES.SIM_V2);
    assert.equal(r.rate, summarizeSimulationV2(entries).weightedRate);
  }
  assert.match(umatanRule(RECOVERY_MODES.SIM_V2), /結果確定後/);
  // 旧 snapshot の形（hit・payout）でも数える
  const legacy = [{ date: '2026-05-01', venue: '大井', totalRaces: 1, races: [{ hit: true, payout: 5000 }] }];
  assert.ok(umatanRecovery(legacy, RECOVERY_MODES.SIM_V2).payout === 5000);
});

test('どの方式でも 7/31 版の 1 レース 5 点の式を使わない', () => {
  const src = readFileSync(join(here, 'recoveryMode.js'), 'utf8');
  assert.doesNotMatch(src, /totalBetPoints|betPointsPerRace|returnRate/);
  for (const m of Object.values(RECOVERY_MODES)) {
    const r = umatanRecovery(nankan, m);
    if (!r) continue;
    const fivePoint = nankan.reduce((s, e) => s + (e.totalPayout || 0), 0) / nankan.reduce((s, e) => s + (e.totalBetPoints || 0) * 100, 0) * 100;
    assert.notEqual(r.rate, Math.round(fivePoint * 10) / 10);
  }
});
