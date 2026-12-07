import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RECOVERY_MODE, RECOVERY_MODES, recoveryShown, umatanRecovery, umatanDayRecovery, umatanRule, racePointsShown,
} from './recoveryMode.js';
import { summarizeAiDays } from './aiBetPoints.js';
import { summarizeSimulationV2 } from './simulatedRecoveryV2.js';

const here = dirname(fileURLToPath(import.meta.url));
const data = (f) => JSON.parse(readFileSync(join(here, '..', '..', 'data', f), 'utf8'));
const nankan = data('archiveResults.json');
const jra = data('archiveResultsJra.json');

test('既定は B（表示しない）・MK の回答まで変えない（MK 2026-12-07）', () => {
  assert.equal(RECOVERY_MODE, RECOVERY_MODES.HIDDEN);
  assert.equal(recoveryShown(), false);
  assert.equal(umatanRecovery(nankan), null);
  assert.equal(umatanDayRecovery(nankan[0]), null);
  assert.equal(umatanRule(), null);
  assert.equal(racePointsShown(nankan[0].races[0]), null);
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
  // 旧 snapshot（hit・payout）でも数える
  const legacy = [{ date: '2025-10-01', totalRaces: 1, races: [{ hit: true, payout: 5000 }] }];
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
