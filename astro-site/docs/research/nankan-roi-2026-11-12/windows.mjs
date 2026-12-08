#!/usr/bin/env node
/**
 * windows.mjs — 公開の算定（ak-sim-v2・AK の関数をそのまま使う）で、2026-04-15〜11-30 の「続いた 5 開催日」の回収率がどれだけ下がったことがあるか。
 * 12 月（12-01〜12-07 の 5 開催日・97.6%）が過去の幅に入るかを見る。使い方（astro-site で）: node docs/research/nankan-roi-2026-11-12/windows.mjs
 */
import fs from 'fs';
import { summarizeSimulationV2, monthlySimulationV2 } from '../../../src/lib/results/simulatedRecoveryV2.js';
const all = JSON.parse(fs.readFileSync(new URL('../../../src/data/archiveResults.json', import.meta.url)))
  .filter((e) => e.date >= '2026-04-15').sort((a, b) => a.date.localeCompare(b.date));
const hist = all.filter((e) => e.date <= '2026-11-30');
const pay = (r) => (r.isHit ? Number(r?.umatan?.payout) || 0 : 0);
const w = [];
for (let i = 0; i + 5 <= hist.length; i += 1) {
  const d = hist.slice(i, i + 5); const rs = d.flatMap((e) => e.races);
  w.push({ from: d[0].date, to: d[4].date, sim: summarizeSimulationV2(d).weightedRate,
    hitRate: Math.round(rs.filter((r) => r.isHit).length / rs.length * 1000) / 10,
    payoutPerRace: Math.round(rs.reduce((s, r) => s + pay(r), 0) / rs.length),
    hits5000: rs.filter((r) => pay(r) >= 5000).length });
}
const dec = all.filter((e) => e.date >= '2026-12-01');
const decRs = dec.flatMap((e) => e.races);
const q = (arr, p) => [...arr].sort((a, b) => a - b)[Math.floor((arr.length - 1) * p)];
const out = {
  windows: w.length,
  sim: { min: Math.min(...w.map((x) => x.sim)), p5: q(w.map((x) => x.sim), 0.05), median: q(w.map((x) => x.sim), 0.5), below100: w.filter((x) => x.sim < 100).length },
  payoutPerRace: { min: Math.min(...w.map((x) => x.payoutPerRace)), median: q(w.map((x) => x.payoutPerRace), 0.5) },
  hitRate: { min: Math.min(...w.map((x) => x.hitRate)), median: q(w.map((x) => x.hitRate), 0.5), atOrBelowDec: w.filter((x) => x.hitRate <= 66.7).length },
  hits5000: { dist: w.reduce((m, x) => ({ ...m, [x.hits5000]: (m[x.hits5000] || 0) + 1 }), {}), atMost1: w.filter((x) => x.hits5000 <= 1).length },
  worst: [...w].sort((a, b) => a.sim - b.sim).slice(0, 5),
  december: { days: dec.length, sim: summarizeSimulationV2(dec).weightedRate, hitRate: Math.round(decRs.filter((r) => r.isHit).length / decRs.length * 1000) / 10,
    payoutPerRace: Math.round(decRs.reduce((s, r) => s + pay(r), 0) / decRs.length), hits5000: decRs.filter((r) => pay(r) >= 5000).length },
  monthly: monthlySimulationV2(all).map(({ month, days, races, payout, points, weightedRate, pointDays }) => ({ month, days, races, payout, points, rate: weightedRate, pointDays })),
};
console.log(JSON.stringify(out, null, 1));
