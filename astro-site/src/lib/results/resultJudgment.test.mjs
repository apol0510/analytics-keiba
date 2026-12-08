/**
 * resultJudgment.test.mjs — 結果判定（的中判定）の規則と、実績データの判定の一致（2026-12-08 MK 指示の監査）
 *
 * 正本: docs/MAIN_RACE_BETTING.md（買い目の形）・docs/BET_POINT_LOGIC.md（判定: 本線＋抑え・同着は払戻表）
 *   - 通常レース: 「本命↔相手(抑え…)」「対抗↔相手(抑え…)」の 2 行。↔ は表裏（軸→相手・相手→軸）
 *   - メインレース: 「本命→相手(抑え…)」の 1 行。→ は軸→相手だけ（裏目は買っていない＝外れ）
 *   - 括弧内の抑えも相手として数える（2026-11-06 MK）。軸を含まない組・買い目に無い馬（不要馬）の組は外れ
 *   - 同着は確定払戻表に載った組で判定し、払戻は買っていた組の合計
 * LIVE（無料ページの ✅・freeBoardLive.judgeHit）・実績（importResults*.js の settleUmatanRace）・
 * 取得した予想（acquiredResults.umatanLineHits）が同じ判定になることも固定する。
 *   node --test src/lib/results/resultJudgment.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkUmatanHitWithOsae } from './umatanHit.js';
import { settleUmatanRace, settleUmatanByPayout, settleSanrenpukuByPayout } from './payoutHit.js';
import { umatanDayRecovery } from './recoveryMode.js';
import { judgeHit } from '../freeBoardLive.js';
import { umatanLineHits, sanrenpukuLineHits } from '../acquisition/acquiredResults.js';
import { buildRaceSanrenpuku } from '../../utils/sanrenpukuBetting.js';

const here = dirname(fileURLToPath(import.meta.url));
const DATA = join(here, '..', '..', 'data');
const ROOT = join(here, '..', '..', '..', '..');
const load = (f) => JSON.parse(readFileSync(join(DATA, f), 'utf-8'));
const rn = (v) => parseInt(String(v).replace(/\D/g, ''), 10);

/** 実績の取込と同じ経路（払戻表 1 組）で判定 */
const settle = (lines, a, b) => settleUmatanRace(lines, {
  results: [{ number: a }, { number: b }],
  payouts: { umatan: [{ combination: `${a}-${b}`, payout: 1000 }] },
}, checkUmatanHitWithOsae);

/** 3 経路（実績・LIVE・取得した予想）が同じ答えを返すことを確かめてから返す */
function hit(lines, a, b) {
  const archive = settle(lines, a, b).isHit;
  assert.equal(judgeHit(lines, { first: a, second: b }), archive, `LIVE と実績が違う: ${lines} ${a}-${b}`);
  assert.equal(lines.some((l) => umatanLineHits(l, a, b)), archive, `取得した予想と実績が違う: ${lines} ${a}-${b}`);
  return archive;
}

// 本命9・対抗12・単穴1,2・連下3,6・抑え5,8,11・不要馬 4,7,10（MAIN_RACE_BETTING.md の例）
const NORMAL = ['9↔1.2.3.6.12(抑え5.8.11)', '12↔1.2.3.6.9(抑え5.8.11)'];
// メイン: 本命3・相手5,7,8,10,12・抑え9,14・不要馬 1,2
const MAIN = ['3→5.7.8.10.12(抑え9.14)'];

test('通常レース: 本命・対抗の着順が入れ替わってもどちらも的中', () => {
  assert.equal(hit(NORMAL, 9, 12), true, '本命1着・対抗2着');
  assert.equal(hit(NORMAL, 12, 9), true, '対抗1着・本命2着');
});

test('通常レース: 軸と相手の組は表裏とも的中（本命軸・対抗軸の両方）', () => {
  for (const p of [1, 2, 3, 6]) {
    for (const axis of [9, 12]) {
      assert.equal(hit(NORMAL, axis, p), true, `${axis}-${p}`);
      assert.equal(hit(NORMAL, p, axis), true, `${p}-${axis}`);
    }
  }
});

test('通常レース: 抑えが 1 着・2 着に入っても軸との組なら的中', () => {
  for (const o of [5, 8, 11]) {
    for (const axis of [9, 12]) {
      assert.equal(hit(NORMAL, axis, o), true, `${axis}-${o}（軸→抑え）`);
      assert.equal(hit(NORMAL, o, axis), true, `${o}-${axis}（抑え→軸）`);
    }
  }
});

test('通常レース: 軸を含まない組・不要馬の組は外れ', () => {
  assert.equal(hit(NORMAL, 1, 2), false, '相手どうし');
  assert.equal(hit(NORMAL, 5, 8), false, '抑えどうし');
  assert.equal(hit(NORMAL, 3, 5), false, '相手と抑え');
  for (const u of [4, 7, 10]) {
    assert.equal(hit(NORMAL, 9, u), false, `本命-不要馬${u}`);
    assert.equal(hit(NORMAL, u, 12), false, `不要馬${u}-対抗`);
  }
});

test('メインレース: 本命→相手・本命→抑えは的中、裏目と軸なし・不要馬は外れ（一方向・MAIN_RACE_BETTING.md）', () => {
  for (const p of [5, 7, 8, 10, 12, 9, 14]) assert.equal(hit(MAIN, 3, p), true, `3-${p}`);
  for (const p of [5, 7, 8, 10, 12, 9, 14]) assert.equal(hit(MAIN, p, 3), false, `${p}-3（裏目）`);
  assert.equal(hit(MAIN, 5, 7), false, '相手どうし');
  assert.equal(hit(MAIN, 3, 1), false, '本命-不要馬');
  assert.equal(hit(MAIN, 1, 3), false, '不要馬-本命');
});

test('同着: 払戻表に載った組で判定し、払戻は買っていた組の合計（結果の着順から馬が落ちていても漏らさない）', () => {
  // 2 着同着（6 と 7）。結果の results からは 7 が落ちている（keiba-data-shared の癖）
  const race = {
    results: [{ number: 9 }, { number: 6 }],
    payouts: { umatan: [{ combination: '9-6', payout: 1500 }, { combination: '9-7', payout: 2400 }] },
  };
  const s = settleUmatanRace(['9↔1.7(抑え6)'], race, checkUmatanHitWithOsae);
  assert.equal(s.isHit, true);
  assert.equal(s.umatan.payout, 3900, '抑えの 9-6 と本線の 9-7 の両方を合算');
  const onlyDropped = settleUmatanRace(['9↔1.7'], race, checkUmatanHitWithOsae);
  assert.equal(onlyDropped.isHit, true, '着順から落ちた同着の馬（7）との組も的中');
  assert.equal(onlyDropped.umatan.payout, 2400);
  assert.equal(settleUmatanByPayout(['9↔1.2'], race.payouts.umatan).isHit, false, '買っていない組は外れ');
});

test('三連複: 本命軸・対抗軸の形と抑え（3 列目）、不要馬・軸なしは外れ、同着は払戻表の組', () => {
  const horses = [
    { horseNumber: 1, role: '本命' }, { horseNumber: 2, role: '対抗' }, { horseNumber: 3, role: '単穴' },
    { horseNumber: 4, role: '連下最上位' }, { horseNumber: 5, role: '連下' }, { horseNumber: 6, role: '連下' },
    { horseNumber: 7, role: '補欠', computerIndex: 50 }, { horseNumber: 8, role: '補欠', computerIndex: 40 },
    { horseNumber: 9, role: '無' },
  ];
  const b = buildRaceSanrenpuku(horses);
  const lines = [...b.normalHonmeiAxis.lines, ...b.normalTaikouAxis.lines];
  const pay = (c) => [{ combination: c, payout: 1000 }];
  const s = (c) => settleSanrenpukuByPayout(lines, pay(c)).hit;
  assert.equal(s('1-2-5'), true, '本命・対抗・連下');
  assert.equal(s('1-3-7'), true, '本命・単穴・抑え（3 列目）');
  assert.equal(s('2-4-7'), true, '対抗軸・連下最上位・抑え');
  assert.equal(s('1-5-6'), false, '本命と連下 2 頭（2 列目が対抗・単穴・連下最上位でない）');
  assert.equal(s('1-2-8'), false, '指数 45 未満の補欠は不要馬');
  assert.equal(s('1-2-9'), false, '不要馬');
  assert.equal(s('3-4-5'), false, '軸（本命・対抗）を含まない');
  const dh = settleSanrenpukuByPayout(lines, [{ combination: '1-2-9', payout: 900 }, { combination: '1-2-5', payout: 1200 }]);
  assert.deepEqual([dh.hit, dh.payout], [true, 1200], '3 着同着は買っていた組だけ');
  // 取得した予想の判定（保存行）と同じ答え
  const fmt = (spec) => `${spec.axis} - ${spec.c2pool.join('.')} - ${spec.c3pool.filter((n) => !spec.osae.includes(n)).join('.')}${spec.osae.length ? `(抑え${spec.osae.join('.')})` : ''}`;
  for (const c of ['1-2-5', '1-3-7', '2-4-7', '1-5-6', '1-2-8', '3-4-5']) {
    const top3 = c.split('-').map(Number);
    assert.equal([b.normalHonmeiAxis, b.normalTaikouAxis].some((sp) => sanrenpukuLineHits(fmt(sp), top3)), s(c), c);
  }
});

test('2026-12-07 船橋 全 12 レース: 公開時点の買い目と確定払戻で 6 的中・払戻 9,950 円・回収率 83%', () => {
  const day = load('archiveResults.json').find((e) => e.date === '2026-12-07');
  assert.ok(day, '2026-12-07 の実績がある');
  const expected = {
    1: ['8↔1.2.4.5.12(抑え3.6.7.10)', 8, 6, true, 2830], // 本命→抑え
    2: ['2↔1.3.6.9.12(抑え4.5.11)', 2, 3, true, 2410],
    3: ['3↔1.6.7.8.9(抑え5)', 8, 9, false, 0], // 相手どうし
    4: ['10↔3.4.6.7.8(抑え1.2.11.12)', 8, 4, false, 0],
    5: ['10↔2.4.5.9.11(抑え3.6.8.12)', 6, 5, false, 0],
    6: ['7↔2.4.8.10.11(抑え1.5.6.9)', 10, 5, false, 0],
    7: ['10↔2.3.4.5.6(抑え1.7.8.12)', 10, 6, true, 960], // 本命1着・対抗2着
    8: ['5↔1.2.4.10.11(抑え3.6.8.9.12)', 10, 1, true, 960], // 相手1着・対抗2着（対抗軸の裏）
    9: ['4↔1.5.7.10.12(抑え2.3.8)', 10, 2, false, 0],
    10: ['3↔2.4.6.11.13(抑え7.12.14)', 3, 2, true, 420], // 本命1着・対抗2着
    11: ['10→2.3.11.12.14(抑え1.4.7.9.13)', 14, 10, false, 0], // メイン: 相手1着・本命2着は裏目＝外れ
    12: ['9↔1.3.5.10.14(抑え4.6.8.13)', 9, 5, true, 2370],
  };
  assert.equal(day.races.length, 12);
  for (const r of day.races) {
    const [line0, a, b, isHit, payout] = expected[rn(r.raceNumber)];
    assert.equal(r.bettingLines[0], line0, `${r.raceNumber}R の買い目は公開時点のまま`);
    assert.deepEqual([r.result.first.number, r.result.second.number], [a, b], `${r.raceNumber}R 着順`);
    assert.equal(r.isHit, isHit, `${r.raceNumber}R 判定`);
    assert.equal(hit(r.bettingLines, a, b), isHit, `${r.raceNumber}R 再判定`);
    if (isHit) assert.equal(r.umatan.payout, payout, `${r.raceNumber}R 払戻`);
  }
  assert.equal(day.hitRaces, 6);
  assert.equal(day.totalPayout, 9950);
  assert.equal(umatanDayRecovery(day).percent, 83, '9,950 ÷（12R × 10 点 × 100 円）');
});

/** 馬単の実績（南関・中央）の全レース: 保存した買い目と着順（同着は払戻表）から判定し直して保存値と一致。LIVE も同じ答え */
for (const [label, file] of [['南関', 'archiveResults.json'], ['中央', 'archiveResultsJra.json']]) {
  test(`馬単 ${label}: 実績の全レースで保存した的中・払戻が、保存した買い目と確定着順の再判定と一致し、LIVE の判定とも一致`, () => {
    let checked = 0;
    for (const e of load(file)) {
      for (const r of e.races || []) {
        if (!Array.isArray(r.bettingLines) || r.bettingLines.length === 0 || !r.result?.first || !r.result?.second) continue;
        const key = `${e.date} ${r.venue} ${r.raceNumber}`;
        const a = r.result.first.number; const b = r.result.second.number;
        if (r.umatan?.payoutTable) {
          const s = settleUmatanByPayout(r.bettingLines, r.umatan.payoutTable);
          assert.equal(s.isHit, r.isHit, `${key} 同着の判定`);
          if (s.isHit) assert.equal(s.payout, r.umatan.payout, `${key} 同着の払戻`);
        } else {
          const recomputed = r.bettingLines.some((l) => checkUmatanHitWithOsae(l, { results: [{ number: a }, { number: b }] }));
          assert.equal(recomputed, r.isHit, `${key} 判定（${r.bettingLines.join(' / ')}・${a}-${b}）`);
          assert.equal(judgeHit(r.bettingLines, { first: a, second: b }), r.isHit, `${key} LIVE`);
          if (r.isHit) assert.equal(r.umatan?.combination, `${a}-${b}`, `${key} 的中の組`);
        }
        checked += 1;
      }
    }
    assert.ok(checked > 1000, `${label} ${checked} レース`);
  });
}

/** 保存した三連複の行 "軸 - 2列目 - 3列目(抑え…)" を組へ展開（抑えは 3 列目） */
function expandSanrenpuku(line) {
  if (!line) return [];
  const nums = (s) => String(s || '').split('.').map(Number).filter(Number.isFinite).filter((n) => n > 0);
  const osae = nums((String(line).match(/[(（]抑え([^)）]*)[)）]/) || [])[1]);
  const [a, b, c] = String(line).replace(/[(（]抑え[^)）]*[)）]/g, '').split(/\s*-\s*/).map(nums);
  const out = new Set();
  for (const x of a) for (const y of b) for (const z of [...c, ...osae]) {
    if (x !== y && y !== z && x !== z) out.add([x, y, z].sort((p, q) => p - q).join('-'));
  }
  return [...out];
}

/** 三連複の実績: 馬単の実績の確定 3 着までが保存した買い目に入っていれば、必ず的中として保存されている（的中漏れが無い） */
for (const [label, sFile, uFile] of [['南関', 'archiveSanrenpukuResults.json', 'archiveResults.json'], ['中央', 'archiveSanrenpukuResultsJra.json', 'archiveResultsJra.json']]) {
  test(`三連複 ${label}: 確定 3 着までの組が買い目にあるレースは全部的中として保存（結果の訂正の取込漏れ・判定漏れが無い）`, () => {
    const top3 = new Map();
    for (const e of load(uFile)) for (const r of e.races || []) {
      const t = ['first', 'second', 'third'].map((k) => r.result?.[k]?.number);
      if (t.every(Number.isFinite)) top3.set(`${e.date}|${r.venue || e.venue}|${rn(r.raceNumber)}`, t.sort((p, q) => p - q).join('-'));
    }
    let checked = 0;
    for (const [y, ms] of Object.entries(load(sFile))) for (const [m, ds] of Object.entries(ms)) for (const [d, v] of Object.entries(ds)) {
      for (const day of Array.isArray(v) ? v : [v]) for (const r of day.races || []) {
        const combos = [...expandSanrenpuku(r.normalHonmeiAxis?.line), ...expandSanrenpuku(r.normalTaikouAxis?.line)];
        const t = top3.get(`${y}-${m}-${d}|${r.venue || day.venue}|${rn(r.raceNumber)}`);
        if (!combos.length || !t) continue;
        if (combos.includes(t)) assert.equal(r.hit, true, `${y}-${m}-${d} ${r.venue} ${r.raceNumber}: ${t} は買い目にあるのに外れ`);
        if (!r.hit) assert.equal(Number(r.payout) || 0, 0, `${y}-${m}-${d} ${r.venue} ${r.raceNumber}: 外れなのに払戻`);
        checked += 1;
      }
    }
    assert.ok(checked > 1000, `${label} ${checked} レース`);
  });
}

test('結果の訂正の取込（南関 dispatch）は馬単と三連複を同じ日で取り込み直し、両方を commit する', () => {
  const wf = readFileSync(join(ROOT, '.github', 'workflows', 'import-results-on-dispatch.yml'), 'utf-8');
  assert.match(wf, /node scripts\/importResultsSanrenpuku\.js --date "\$d" --venue "\$slug" --venueCode "\$code"/);
  assert.match(wf, /import_nankan_day\(\) \{\s*npm run import:results -- --date "\$1"\s*import_sanrenpuku_day "\$1"/);
  assert.doesNotMatch(wf, /\n\s*npm run import:results -- --date "\$(NORMALIZED_DATE|TODAY)"/, '馬単だけの取込を残さない');
  assert.match(wf, /git add src\/data\/archiveResults\.json src\/data\/archiveSanrenpukuResults\.json/);
  assert.match(wf, /cp \/tmp\/archiveSanrenpukuResults\.json\.backup src\/data\/archiveSanrenpukuResults\.json/);
});
