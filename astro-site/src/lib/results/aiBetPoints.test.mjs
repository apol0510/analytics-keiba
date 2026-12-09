// aiBetPoints.test.mjs — 実績の購入点数は AI レース別算定（MK 確定仕様 2026-10-06・本番反映は Preview 目視後）
// 正本 docs/BET_POINT_LOGIC.md「MK確定仕様: 実績の購入点数は AI レース別算定」
// MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md §5）。実績ページ・トップ・Light は 7/31 版のとおり回収率を出す。
// 値は 7/31 版の算定（合計配当 ÷ 記録された購入点数 × 100 円・今は 1 レース 5 点）で今のデータから数え、
// 算定条件はページ最下部（RecoveryFooter）の 1 か所に置くことを確かめる形にした（見出し・数値の横・掲載欄の下には置かない）。
// AI レース別算定（aiBetPoints.js）の単体の性質は下の各 test のまま確かめる（画面にはつながない）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expandUmatanLine, extraCount, aiPointBasis, buildAiBet, raceAiResult, summarizeAiDay, summarizeAiDays,
  EXTRA_MIN, EXTRA_MAX, AI_POINTS_NOTE, AI_RECOVERY_DISCLOSURE, summarizeCumulative, AI_BET_VERSION,
} from './aiBetPoints.js';
import { narrowUmatan } from '../acquisition/predictionContent.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const H = (n, role, pt, ci = 80) => ({ horseNumber: n, role, pt, computerIndex: ci });
const field = [
  H(1, '本命', 180, 88), H(2, '対抗', 150), H(3, '単穴', 140), H(4, '連下最上位', 130),
  H(5, '連下', 120), H(6, '連下', 110), H(7, '補欠', 90), H(8, '無', 50), H(9, '無', 40), H(10, '無', 30),
];
const normalLines = ['1↔2.3.4.5.6', '2↔1.3.4.5.6'];
const mainLines = ['1→2.3.4.5.6(抑え7)'];

test('馬単 1 行の展開: → は一方向、↔ は双方向、抑えは含めない', () => {
  assert.deepEqual(expandUmatanLine('1→2.3(抑え7)'), ['1-2', '1-3']);
  assert.deepEqual(expandUmatanLine('1↔2.3'), ['1-2', '2-1', '1-3', '3-1']);
  assert.deepEqual(expandUmatanLine(''), []);
});

test('通常レース: 購入点数 = 少ない買い目（6 組）＋通常買い目を参照した 2〜6 組', () => {
  const basis = aiPointBasis(field, normalLines, { cat: 'nankan' });
  const nar = expandUmatanLine(narrowUmatan(field, normalLines).line);
  const normal = normalLines.flatMap(expandUmatanLine);
  assert.equal(nar.length, 6);
  for (const c of nar) assert.ok(basis.includes(c), '少ない買い目は必ず含む');
  for (const c of basis) assert.ok(normal.includes(c), '通常買い目に無い組を作らない（第 3 の買い目を作らない）');
  const extra = basis.length - 6;
  assert.ok(extra >= EXTRA_MIN && extra <= EXTRA_MAX, `追加 ${extra} 組`);
});

test('AI が算定・保存するのは購入点数だけ（組の一覧を保存しない）', () => {
  const ai = buildAiBet(field, normalLines, { cat: 'nankan' });
  assert.deepEqual(Object.keys(ai).sort(), ['points', 'v']);
  assert.equal(ai.v, AI_BET_VERSION);
  assert.equal(ai.points, aiPointBasis(field, normalLines, { cat: 'nankan' }).length);
});

test('メインレース: 通常買い目（5 点）を超えない', () => {
  const ai = buildAiBet(field, mainLines, { cat: 'nankan' });
  assert.ok(ai.points <= 5 && ai.points >= 3);
  for (const c of aiPointBasis(field, mainLines, { cat: 'nankan' })) assert.ok(expandUmatanLine(mainLines[0]).includes(c));
});

test('追加組数はレース前のデータで変わる（毎レース同じ点数に固定しない）', () => {
  const strong = [H(1, '本命', 200, 92), H(2, '対抗', 150), ...field.slice(2)];
  const tight = [H(1, '本命', 152, 70), H(2, '対抗', 150), ...field.slice(2)];
  const a = extraCount(strong, { cat: 'nankan', horseCount: 10 });
  const b = extraCount(tight, { cat: 'nankan', horseCount: 16 });
  assert.ok(a < b, `堅い ${a} < 混戦 ${b}`);
  assert.ok(a >= EXTRA_MIN && b <= EXTRA_MAX);
});

test('的中なら記録された払戻をそのまま使い、点数は本線＋抑えの全組で数える', () => {
  // 勝ち組がどの組でも（少ない買い目の外でも）、的中していれば払戻を 0 にしない
  const race = { isHit: true, umatan: { combination: '6-2', payout: 3000 }, bettingLines: ['6→1.2.3.4(抑え5.7.8.9)'], aiBet: { v: 2, points: 3 } };
  const r = raceAiResult(race);
  assert.equal(r.hit, true, '的中');
  assert.equal(r.payout, 3000, '記録された払戻をそのまま使う');
  assert.equal(r.points, 8);
  assert.equal('covered' in r, false, 'AI 内部の組に当たりが含まれるかを判定しない');
  // 旧 v1（組の一覧つき）のデータでも、組の一覧で払戻を絞らない
  const legacy = raceAiResult({ ...race, aiBet: { v: 1, points: 8, combos: ['1-2', '2-1'] } });
  assert.equal(legacy.payout, 3000);
  // 不的中は払戻 0
  assert.equal(raceAiResult({ ...race, isHit: false }).payout, 0);
});

test('回収率 = 払戻 ÷（本線＋抑えの全組の点数 × 100 円）。分母に aiBet を使わない', () => {
  const lines = (n) => [`1→${Array.from({ length: n }, (_, i) => i + 2).join('.')}`];
  const day = { races: [
    { isHit: true, umatan: { combination: '6-2', payout: 3000 }, bettingLines: lines(10), aiBet: { v: 2, points: 1 } },
    { isHit: false, umatan: { combination: '1-2', payout: 900 }, bettingLines: lines(12), aiBet: { v: 2, points: 1 } },
    { isHit: true, umatan: { combination: '1-3', payout: 450 }, bettingLines: lines(5), aiBet: { v: 2, points: 1 } },
  ] };
  const d = summarizeAiDay(day);
  assert.equal(d.points, 27);
  assert.equal(d.investment, 2700);
  assert.equal(d.payout, 3450);
  assert.equal(d.recoveryRate, Math.round((3450 / 2700) * 1000) / 10);
  const s = summarizeAiDays([day, day]);
  assert.equal(s.points, 54);
  assert.equal(s.payout, 6900);
  assert.equal(s.recoveryRate, d.recoveryRate);
});

test('買い目行の無いレースがある日は購入点数・回収率を出さない（推測で埋めない）', () => {
  const d = summarizeAiDay({ races: [{ isHit: true, umatan: { combination: '1-2', payout: 500 }, bettingLines: ['1→2'] }, { isHit: false }] });
  assert.equal(d.complete, false);
  assert.equal(d.points, null);
  assert.equal(d.recoveryRate, null);
  assert.equal(d.hitRaces, 1);
});

test('実データ: 全レース 5 点固定にならず、点数はレースごとに変わり、保存は点数だけ', () => {
  for (const f of ['src/data/archiveResults.json', 'src/data/archiveResultsJra.json']) {
    const arr = JSON.parse(read(f));
    const races = arr.flatMap((e) => e.races || []).filter((r) => r.aiBet);
    assert.ok(races.length > 500, `${f}: aiBet ${races.length}`);
    const pts = new Set(races.map((r) => r.aiBet.points));
    assert.ok(pts.size >= 4, `${f}: 点数の種類 ${[...pts]}`);
    assert.ok(races.filter((r) => r.aiBet.points === 5).length < races.length * 0.2, `${f}: 5 点に偏っている`);
    for (const r of races) {
      assert.deepEqual(Object.keys(r.aiBet).sort(), ['points', 'v'], `${f}: aiBet は点数だけ`);
      const normal = new Set((r.bettingLines || []).flatMap(expandUmatanLine));
      assert.ok(r.aiBet.points >= 1 && r.aiBet.points <= normal.size, `${f}: 点数が通常買い目の点数を超える`);
    }
    const s = summarizeAiDays(arr);
    assert.ok(s.points > 0 && s.recoveryRate != null);
    // 払戻は通常買い目で記録された払戻（算定のそろった日の的中レースの umatan.payout の合計）と一致する
    const full = arr.filter((e) => summarizeAiDay(e).complete);
    const recorded = full.flatMap((e) => e.races).reduce((t, r) => t + ((r.isHit ?? r.hit) ? Number(r.umatan?.payout ?? r.payout) || 0 : 0), 0);
    assert.equal(s.payout, recorded, `${f}: 払戻が通常買い目の記録と一致しない`);
  }
});

const RESULT_PAGES = [
  'src/pages/results-showcase/jra.astro',
  'src/pages/results-showcase/nankan.astro',
  'src/pages/archive/jra/index.astro',
  'src/pages/archive/jra/[year]/index.astro',
  'src/pages/archive/jra/[year]/[month]/index.astro',
  'src/pages/archive/nankan/[year]/index.astro',
  'src/pages/archive/nankan/[year]/[month]/index.astro',
  'src/pages/index.astro',
  'src/components/HomeResultsShowcasePreview.astro',
  'src/components/ResultsShowcaseBanner.astro',
  'src/lib/resultsShowcase.js',
];
/** 実績ページ以外で同じ実績値（昨日の回収率等）を出す箇所。予想本文（Light の既存買い目表示）は対象外 */
const SAME_VALUE_PAGES = [
  'src/lib/archive-utils.js',
  'src/pages/light-predictions.astro',
  'src/pages/light-predictions-jra.astro',
];

/** 7/31 版の実績ページ・トップ・Light（7/31 版のとおり回収率を出す） */
const NO_RATE_PAGES = [
  'src/pages/archive/jra/index.astro', 'src/pages/archive/jra/[year]/index.astro',
  'src/pages/archive/jra/[year]/[month]/index.astro', 'src/pages/archive/nankan/index.astro', 'src/pages/archive/nankan/[year]/index.astro',
  'src/pages/archive/nankan/[year]/[month]/index.astro', 'src/pages/index.astro',
  'src/pages/light-predictions.astro', 'src/pages/light-predictions-jra.astro',
];
/** frontmatter とコメントを除いた、画面に出るテンプレート部分 */
const templateOf = (s) => s.replace(/^---[\s\S]*?^---/m, '')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');

test('実績ページ（7/31 版）は回収率を出すとき見出しは「回収率」のまま・掲載欄の下に説明を置かない・最下部に算定条件・値は表示方式（recoveryMode.js）から出す', () => {
  for (const p of NO_RATE_PAGES) {
    const t = templateOf(read(p));
    if (!/回収率/.test(t)) continue; // 7/31 版で回収率を出していないページ（南関アーカイブの入口）
    assert.doesNotMatch(t, /回収率（シミュレーション）|回収率※/, `${p}: 回収率の横の文言（MK 2026-12-07 最終指示で外す）`);
    assert.doesNotMatch(t, /RecoveryCondition|参考試算/, `${p}: 掲載欄の下の説明（MK 2026-12-07 に外した）`);
    assert.ok(t.includes('<RecoveryFooter'), `${p}: ページ最下部の算定条件が無い`);
  }
  for (const p of ['src/pages/archive/nankan/[year]/[month]/index.astro', 'src/pages/archive/jra/[year]/[month]/index.astro']) {
    assert.match(templateOf(read(p)), /回収率/, `${p}: 7/31 版の月間回収率が無い`);
  }
  // MK 2026-12-07: 7/31 版の「1 レース 5 点」の記録値（returnRate・totalBetPoints）は配信の買い目の点数と合わないので使わない。
  //   値は表示方式の切り替え（results/recoveryMode.js）だけから出す（lib から aiBetPoints を直接つながない）
  for (const p of ['src/lib/resultsShowcase.js', 'src/lib/archive-utils.js']) {
    const all = read(p);
    // 馬単の部分（archive-utils の三連複の関数は SANRENPUKU_RECOVERY_SHOWN で止める）
    const s = all.includes('export function getLatestSanrenpukuDayData(') ? all.slice(0, all.indexOf('export function getLatestSanrenpukuDayData(')) : all;
    assert.doesNotMatch(s, /results\/aiBetPoints\.js/, `${p}: 切り替えを通らずに算定を画面につないでいる`);
    assert.match(all, /results\/recoveryMode\.js/, `${p}: 表示方式の切り替えを通っていない`);
    assert.doesNotMatch(s, /(latestData|dayEntry)\.(returnRate|recoveryRate)/, `${p}: 5 点の記録値の回収率を読んでいる`);
  }
  for (const p of NO_RATE_PAGES) {
    assert.doesNotMatch(read(p), /\.(returnRate|recoveryRate) \?\?|betAmount|r\.betPoints\)|race\.betPoints\)/, `${p}: 5 点の記録値で回収率を数えている`);
  }
});

test('第 3 の買い目に見せない: 算定した組を画面に出さず、「厳選」「AI選定買い目」等を使わない', () => {
  for (const p of RESULT_PAGES) {
    const s = read(p);
    assert.doesNotMatch(s, /aiBet\??\.combos/, `${p}: 算定した組を表示している`);
    assert.doesNotMatch(s, /厳選|AI選定|AI推奨|AI買い目/, `${p}: 第 3 の買い目に見える語`);
  }
  assert.doesNotMatch(AI_POINTS_NOTE, /厳選|買い目/);
  assert.equal(AI_POINTS_NOTE, '的中は本線＋抑えで判定・購入点数は本線＋抑えの全組');
});

test('回収率の色分けは 7/31 版のとおり（100% 以上を profit・未満を loss）', () => {
  for (const p of ['src/pages/archive/jra/index.astro', 'src/pages/archive/jra/[year]/index.astro']) {
    assert.match(read(p), /parseFloat\([\w.]*returnRate\) >= 100 \? 'profit' : 'loss'/, `${p}: 7/31 版の色分けが無い`);
  }
});

test('ショーケース・「昨日の結果」の回収率は月間累積回収率・購入点数は表示方式（recoveryMode.js）の値と一致する（既定は出さない）', async () => {
  const { buildShowcaseDay } = await import('../resultsShowcase.js');
  const { monthToDatePercentShown, umatanDayPointsShown, RECOVERY_MODE, RECOVERY_MODES } = await import('./recoveryMode.js');
  for (const [f, category] of [['src/data/archiveResults.json', 'nankan'], ['src/data/archiveResultsJra.json', 'jra']]) {
    const archive = JSON.parse(read(f));
    for (const day of archive.slice(0, 10)) {
      const sd = buildShowcaseDay(day, { archive, category });
      if (!sd) continue;
      assert.equal(sd.recoveryRate, monthToDatePercentShown(archive, day.date, category), `${f} ${day.date}: 月間累積回収率`);
      assert.equal(sd.totalBetPoints, umatanDayPointsShown(day), `${f} ${day.date}: 購入点数`);
      if (RECOVERY_MODE === RECOVERY_MODES.HIDDEN) {
        assert.equal(sd.recoveryRate, null);
        assert.equal(sd.totalBetPoints, null);
      }
    }
  }
  const utils = read('src/lib/archive-utils.js');
  const yesterday = utils.slice(utils.indexOf('export function convertToYesterdayResults('), utils.indexOf('export function getLatestSanrenpukuDayData('));
  assert.equal((yesterday.match(/monthToDatePercentShown\(archiveResults(Jra)?, latestData\.date, '(nankan|jra)'\)/g) || []).length, 2, '南関・中央の両方で月間累積回収率を使う');
});

test('メインレースの「馬単 N点」は表示方式が点数を出すときだけ（記録の 5 点を出さない・固定値を書かない）', () => {
  for (const p of ['src/pages/results-showcase/jra.astro', 'src/pages/results-showcase/nankan.astro']) {
    const src = read(p);
    assert.ok(src.includes('馬単{g.mainRace.betPoints != null && ` ${g.mainRace.betPoints}点`}'), `${p}: 7/31 版の表記（点数は出すときだけ）`);
    assert.doesNotMatch(src, /馬単 \d+点/, `${p}: 点数の直書き`);
  }
  assert.match(read('src/lib/resultsShowcase.js'), /betPoints: racePointsShown\(race\)/);
});

test('Premium の少ない買い目・通常買い目は実績算定に引きずられない・第 3 の買い目を足さない', () => {
  // 予想表示側は aiBetPoints を参照しない（実績専用）
  for (const p of ['src/lib/acquisition/predictionContent.js', 'src/utils/mainRaceBetting.js',
    'src/components/acquisition/AcquiredPredictionBody.astro']) {
    assert.doesNotMatch(read(p), /aiBetPoints|aiBet\b/, `${p}: Premium 側が実績算定を参照している`);
  }
  // 絞った買い目の仕様（本命軸×上位 3 頭・通常 ↔ = 6 点 / メイン → = 3 点）は不変
  assert.equal(narrowUmatan(field, normalLines).points, 6);
  assert.equal(narrowUmatan(field, mainLines).points, 3);
});

test('通算表示: 全期間と最新開催日から 3 か月を分けて数える', () => {
  const day = (date, payout) => ({ date, races: [{ isHit: true, umatan: { payout }, bettingLines: ['1→2.3.4.5.6.7.8.9.10.11'] }] });
  const c = summarizeCumulative([day('2026-11-05', 2000), day('2026-08-05', 1000), day('2026-08-04', 4000)]);
  assert.equal(c.from, '2026-08-04');
  assert.equal(c.to, '2026-11-05');
  assert.equal(c.overall.recoveryRate, 233.3);
  assert.equal(c.recent.days, 2);
  assert.equal(c.recent.recoveryRate, 150);
});

test('通算表示: 月末の開催日でも 3 か月前の日付が繰り上がらない', () => {
  const day = (date) => ({ date, races: [{ isHit: false, bettingLines: ['1→2'] }] });
  const c = summarizeCumulative([day('2026-05-31'), day('2026-03-01'), day('2026-02-28'), day('2026-02-27')]);
  assert.equal(c.recent.days, 3);
});

test('通算表示: データが無ければ出さない', () => {
  assert.equal(summarizeCumulative([]), null);
  assert.equal(summarizeCumulative([{ races: [] }]), null);
});

test('回収率の説明は抑えを含む判定と全組購入の分母を伝える', () => {
  assert.match(AI_RECOVERY_DISCLOSURE, /本線に抑えを含めて判定/);
  assert.match(AI_RECOVERY_DISCLOSURE, /本線＋抑えの全組を各100円で購入した金額/);
  assert.match(AI_RECOVERY_DISCLOSURE, /抑えを表示する前のレースは、抑えの馬を含めて再集計した値/);
});

test('実データ: 2026-11-05 船橋 10R・12R は抑えの買い目で的中、分母はその全組', () => {
  const day = JSON.parse(read('src/data/archiveResults.json')).find((e) => e.date === '2026-11-05');
  const pick = (n) => day.races.find((r) => r.raceNumber === n);
  assert.equal(pick(10).isHit, true);
  assert.equal(pick(12).isHit, true);
  const d = summarizeAiDay(day);
  assert.equal(d.hitRaces, 6);
  assert.equal(d.payout, 36630);
  assert.equal(d.points, 349);
  assert.equal(d.recoveryRate, 105);
});
