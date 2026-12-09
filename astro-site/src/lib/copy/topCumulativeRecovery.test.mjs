/**
 * トップ「最新の的中結果」・予想ページ「昨日の的中結果」・実績ショーケース・無料予想の実績バナーの回収率は
 * 「月間累積回収率」（MK 2026-12-09・実績の月ページの日別カードと同じ確定仕様 2026-12-08）。
 * - 値は月初からその開催日までの払戻合計 ÷ 購入金額合計（既存の計算方式・日別の率の平均にしない）
 * - 実績の月ページの同じ日のカード（最新の開催日ならページ上部の月間回収率）と同じ値・同じ桁（南関は整数・中央は小数 1 桁）
 * - 翌月は月初から積み上げ直す
 * 予想・的中判定・買い目・購入点数・回収率の基本の計算方式・実績データは変えない（表示だけ）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildMergedMonthData, dayKeyToInt } from '../archiveMonthlyView.js';
import {
  umatanRecovery, umatanCumulativeRecovery, umatanMonthToDateRecovery, monthToDatePercentShown, RECOVERY_MODES,
} from '../results/recoveryMode.js';
import { buildLatestShowcase } from '../resultsShowcase.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (s) => s
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*\*?[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const NANKAN = () => JSON.parse(read('src/data/archiveResults.json'));
const JRA = () => JSON.parse(read('src/data/archiveResultsJra.json'));
const latestDate = (archive) => archive.map((e) => e.date).sort().at(-1);

/** 実績の月ページと同じ手順で、その月の日別カードの値（日付 → 表示値）を数える */
function nankanMonthCards(archive, y, m) {
  const md = buildMergedMonthData(archive, {}, y, m);
  const asc = Object.keys(md).sort((a, b) => dayKeyToInt(a) - dayKeyToInt(b) || a.localeCompare(b));
  const cum = umatanCumulativeRecovery(asc.map((k) => md[k]));
  return Object.fromEntries(asc.map((k, i) => [`${y}-${m}-${String(dayKeyToInt(k)).padStart(2, '0')}`, cum[i]?.percent ?? null]));
}
function jraMonthCards(archive, y, m) {
  const asc = archive.filter((e) => e.date.startsWith(`${y}-${m}-`)).sort((a, b) => a.date.localeCompare(b.date));
  const cum = umatanCumulativeRecovery(asc);
  return Object.fromEntries(asc.map((e, i) => [e.date, cum[i]?.percent1 ?? null]));
}

test('どの開催日でも、月間累積回収率は実績の月ページの同じ日のカードと同じ値・同じ桁（2026-05 以降の全日）', () => {
  for (const [name, archive, cards, category] of [['南関', NANKAN(), nankanMonthCards, 'nankan'], ['中央', JRA(), jraMonthCards, 'jra']]) {
    const months = [...new Set(archive.map((e) => e.date.slice(0, 7)))].filter((ym) => ym >= '2026-05');
    assert.ok(months.length > 0, `${name}: 月が無い`);
    for (const ym of months) {
      const byDate = cards(archive, ...ym.split('-'));
      for (const [date, shown] of Object.entries(byDate)) {
        assert.equal(monthToDatePercentShown(archive, date, category), shown, `${name} ${date}`);
      }
    }
  }
});

test('最新の開催日の値は、実績の月ページ上部の月間回収率と一致する', () => {
  for (const [name, archive, category, fmt] of [['南関', NANKAN(), 'nankan', 'percent'], ['中央', JRA(), 'jra', 'percent1']]) {
    const d = latestDate(archive);
    const top = umatanRecovery(archive.filter((e) => e.date.startsWith(d.slice(0, 7))));
    assert.ok(top, `${name}: 月間回収率`);
    assert.equal(monthToDatePercentShown(archive, d, category), top[fmt], `${name} ${d}`);
  }
});

test('トップ・予想ページ（archive-utils）・ショーケース・バナーは最新の開催日の月間累積回収率を出す', () => {
  const n = NANKAN(); const j = JRA();
  const nv = monthToDatePercentShown(n, n[0].date, 'nankan');
  const jv = monthToDatePercentShown(j, j[0].date, 'jra');
  // archive-utils は JSON を import 属性なしで読む（Astro 専用）ので、配線を見る
  const utils = stripComments(read('src/lib/archive-utils.js'));
  assert.match(utils, /const recoveryRate = monthToDatePercentShown\(archiveResults, latestData\.date, 'nankan'\);/, '南関の予想ページ');
  assert.match(utils, /const recoveryRate = monthToDatePercentShown\(archiveResultsJra, latestData\.date, 'jra'\);/, '中央の予想ページ');
  assert.equal(buildLatestShowcase(n, { category: 'nankan' }).recoveryRate, nv, '南関のショーケース');
  assert.equal(buildLatestShowcase(j, { category: 'jra' }).recoveryRate, jv, '中央のショーケース');
  const top = stripComments(read('src/pages/index.astro'));
  assert.match(top, /recoveryRate: monthToDatePercentShown\(archiveResults, latestResult\.date, 'nankan'\)/);
  assert.match(top, /recoveryRate: monthToDatePercentShown\(archiveResultsJra, latestJraResult\.date, 'jra'\)/);
  for (const p of ['src/components/ResultsShowcaseBanner.astro', 'src/pages/results-showcase/nankan.astro', 'src/pages/results-showcase/jra.astro']) {
    assert.match(read(p), /buildLatestShowcase\(.*\{ category/, `${p}: category を渡していない`);
  }
  assert.match(read('src/lib/resultsShowcasePreview.js'), /buildLatestShowcase\(archiveArray, \{ category \}\)/);
});

test('見出しは「月間累積回収率」（1 日分の「回収率」の見出しを残さない）', () => {
  const pages = {
    'src/pages/index.astro': 2,
    'src/pages/light-predictions.astro': 1,
    'src/pages/light-predictions-funabashi.astro': 1,
    'src/pages/light-predictions-urawa.astro': 1,
    'src/pages/light-predictions-jra.astro': 1,
  };
  for (const [p, n] of Object.entries(pages)) {
    // ページの glob（'/src/data/*.json'）を /* … */ と取り違えるので、ここは元の文のまま数える
    const s = read(p);
    assert.equal((s.match(/📈 月間累積回収率:/g) || []).length, n, `${p}: 月間累積回収率の見出し`);
    assert.doesNotMatch(s, /📈 回収率:/, `${p}: 1 日分の見出しが残っている`);
  }
  for (const p of ['src/pages/results-showcase/nankan.astro', 'src/pages/results-showcase/jra.astro']) {
    const s = read(p);
    assert.match(s, /<div class="sc-stat-label">月間累積回収率<\/div>/, p);
    assert.match(s, /・月間累積回収率\$\{view\.recoveryRate\}%/, `${p}: description`);
  }
  assert.match(read('src/components/ResultsShowcaseBanner.astro'), /月間累積回収率 <b>\{view\.recoveryRate\}%<\/b>/);
  assert.match(read('src/components/HomeResultsShowcasePreview.astro'), /rsp__sum-label">月間累積回収率</);
  for (const p of ['src/pages/index.astro', 'src/lib/archive-utils.js', 'src/lib/resultsShowcase.js']) {
    assert.doesNotMatch(stripComments(read(p)), /umatanDayRecovery/, `${p}: 1 日分の回収率を数えている`);
  }
});

const day = (date, payout) => ({
  date, venue: '中山', totalRaces: 10, hitRaces: 1,
  races: Array.from({ length: 10 }, (_, i) => ({ raceNumber: i + 1, isHit: i === 0, umatan: { payout: i === 0 ? payout : 0 } })),
});

test('月初からその日まで・後の日と前の月を含まない・並び順に左右されない・日別の率の平均にしない', () => {
  const M = RECOVERY_MODES.SIM_V2;
  const oct = day('2026-10-31', 90000);
  const a = day('2026-11-01', 3000);
  const b = day('2026-11-02', 60000);
  const c = day('2026-11-03', 500);
  const archive = [c, oct, a, b]; // 並びはばらばら
  const rb = umatanMonthToDateRecovery(archive, '2026-11-02', M);
  const ra = umatanRecovery([a], M); const rb1 = umatanRecovery([b], M);
  assert.equal(rb.payout, 63000, '10 月と 11/3 を含まない');
  assert.equal(rb.investment, ra.investment + rb1.investment);
  assert.equal(rb.rate, umatanRecovery([a, b], M).rate);
  assert.notEqual(rb.rate, Math.round(((ra.rate + rb1.rate) / 2) * 10) / 10, '単純平均になっている');
  assert.equal(umatanMonthToDateRecovery(archive, '2026-11-01', M).rate, ra.rate, '月初の日はその日 1 日分（翌月は積み上げ直す）');
  assert.equal(umatanMonthToDateRecovery([...archive, day('2026-11-04', 99999)], '2026-11-02', M).rate, rb.rate, '後の日を足しても前の日の値は変わらない');
  assert.equal(umatanMonthToDateRecovery(archive, 'bad', M), null);
  assert.equal(umatanMonthToDateRecovery(archive, '2026-09-01', M), null, 'その月の日が無ければ出さない');
});
