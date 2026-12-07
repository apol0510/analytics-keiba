/**
 * simulatedRateDisplay.test.mjs — 事後シミュレーションの回収率（v2）の表示規則
 *
 * MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md）。回収率は 7/31 版の算定で出すが、v2 の算定値・注記
 * （SimulatedCardNote）・算定方法のページ（/archive/simulation-method/ は 7/31 版に無く /archive/ へ 301）は
 * 「どの画面も v2 の算定値を出さない・注記も置かない・算定方法のページへリンクしない」を確かめる形にした。
 * 算定の計算（v2）と注記の文言の単一源の検査は変えていない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIMULATED_CARD_NOTE, SIMULATED_METHOD_PATH, SIMULATED_PARAMS, simulatedMonthRate } from './simulatedRateDisplay.js';
import { summarizeSimulationV2 } from './simulatedRecoveryV2.js';
import { RECOVERY_RATE_PUBLIC } from './recoveryVisibility.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const walk = (dir) => readdirSync(join(root, dir)).flatMap((n) => {
  const p = join(dir, n);
  return statSync(join(root, p)).isDirectory() ? walk(p) : [p];
});
const SURFACES = [...walk('src/pages'), ...walk('src/components'), ...walk('src/layouts')].filter((p) => p.endsWith('.astro'));

test('非採用の値が出るスイッチは閉じたまま', () => {
  assert.equal(RECOVERY_RATE_PUBLIC, false);
});

test('値は v2 の計算そのもので、上書きしない', () => {
  const day = { date: '2026-01-01', totalRaces: 2, races: [{ isHit: true, umatan: { payout: 20000 } }, { isHit: false }] };
  assert.equal(simulatedMonthRate([day]), summarizeSimulationV2([day]).weightedRate.toFixed(1));
  assert.equal(simulatedMonthRate([]), null);
  assert.equal(simulatedMonthRate([day]), '294.1');
});

test('7/31 版: どの画面も算定値（simulatedRate / simulatedMonthRate）を出さず、注記（SimulatedCardNote）も置かない', () => {
  const users = SURFACES.filter((p) => /simulatedRate\b|simulatedMonthRate/.test(read(p)));
  assert.deepEqual(users, [], `接続先 ${users.join(', ')}`);
  const notes = SURFACES.filter((p) => p !== join('src', 'components', 'SimulatedCardNote.astro') && /<SimulatedCardNote\b/.test(read(p)));
  assert.deepEqual(notes, [], `注記の配置 ${notes.join(', ')}`);
});

test('公開面の文言に事後シミュレーションの名称と短い説明が残らない', () => {
  for (const p of SURFACES) assert.doesNotMatch(read(p), /事後シミュレーション算定値|結果確定後の試算/, p);
});

test('画面は v2 を直接使わず、title・meta に数値を入れず、利益の色を付けない', () => {
  for (const p of SURFACES) {
    const s = read(p);
    assert.doesNotMatch(s, /simulatedRecoveryV2/, `${p}: 直接 import`);
    for (const line of s.split('\n')) {
      if (/pageDesc|pageDescription|pageTitle|description=|<title|og:|ld\+json/.test(line)) {
        assert.doesNotMatch(line, /[sS]imulated/, `${p}: title / meta に算定値`);
      }
      if (/simulatedRate/.test(line)) assert.doesNotMatch(line, /profit|回収率/, `${p}: ${line.trim()}`);
    }
  }
});

const MONTH_CARD_PAGES = [
  'src/pages/archive/jra/index.astro', 'src/pages/archive/jra/[year]/index.astro', 'src/pages/archive/jra/[year]/[month]/index.astro',
  'src/pages/archive/nankan/[year]/index.astro', 'src/pages/archive/nankan/[year]/[month]/index.astro',
];

/** 値（{…simulatedRate}% / {simulatedMonth}% / {monthSimulatedRate}%）の直後のラベル */
const SIM_LABEL = /\{[\w.]*[sS]imulated(Rate|Month)\w*\}%<\/div>\s*<div class="(month-)?stat-label">([^<]*)<\/div>/;

test('月別カードは 7/31 版の場所で的中率と回収率を出す（見出しは「回収率」・掲載欄の下に説明を置かない・最下部に算定条件）', () => {
  // MK 2026-12-07 完全回帰（docs/ak-restore-202607.md §5）: 回収率は 7/31 版の表示箇所で、方式 C（recoveryMode.js）の値を出す。
  // 事後シミュレーション v2（simulatedMonthRate）と、その注記（SimulatedCardNote）は 7/31 版に無いので使わない。
  for (const p of MONTH_CARD_PAGES) {
    const s = read(p);
    assert.equal(SIM_LABEL.exec(s), null, `${p}: v2 の回収率カード`);
    assert.ok(s.includes('的中率</div>'), `${p}: 的中率のカード`);
    const shown = s.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.match(shown, /回収率/, `${p}: 7/31 版の回収率が無い`);
    assert.doesNotMatch(shown, /回収率（シミュレーション）|回収率※/, `${p}: 数値の横の文言（MK 2026-12-07 最終指示で外す）`);
    assert.doesNotMatch(shown, /RecoveryCondition|参考試算/, `${p}: 掲載欄の下の説明（MK 2026-12-07 に外した）`);
    assert.ok(shown.includes('<RecoveryFooter'), `${p}: ページ最下部の算定条件が無い`);
    assert.doesNotMatch(s, /<SimulatedCardNote\b|simulatedMonthRate\(/, `${p}: v2 の算定値・注記`);
  }
});

test('統計カードに「（Sim）」「（試算）」を出さない・値は当該月の v2 の計算（2026-12-02 MK）', () => {
  const day = (date, payout) => ({ date, totalRaces: 1, races: [{ isHit: true, umatan: { payout } }] });
  assert.equal(simulatedMonthRate([day('2026-01-01', 1500)]), '150.0');
  assert.equal(simulatedMonthRate([day('2026-01-01', 1500)]), summarizeSimulationV2([day('2026-01-01', 1500)]).weightedRate.toFixed(1));
  assert.equal(simulatedMonthRate([]), null);
  for (const p of MONTH_CARD_PAGES) {
    const s = read(p);
    assert.doesNotMatch(s, /（Sim）|\(Sim\)|（試算）|\(試算\)|sim-suffix/, `${p}: カードの括弧書き`);
  }
  assert.doesNotMatch(SIMULATED_CARD_NOTE, /Sim＝|（Sim）/, '注記に Sim の略号');
});

test('カードの注記の文言（単一源）と、算定方法のページは 7/31 版に無いので /archive/ へ 301・どこからもリンクしない', () => {
  assert.equal(SIMULATED_CARD_NOTE, '※ 回収率は、過去の払戻をもとに、結果確定後に想定点数を設定して算定したシミュレーション値です。実際の購入成績とは異なります。');
  assert.equal(SIMULATED_METHOD_PATH, '/archive/simulation-method/');
  assert.deepEqual([...SIMULATED_PARAMS.tiers], [10, 18, 26, 34]);
  assert.equal(SIMULATED_PARAMS.floorPercent, 125);
  const page = read('src/pages/archive/simulation-method.astro');
  assert.match(page, /export const prerender = false;/);
  assert.match(page, /return Astro\.redirect\('\/archive\/' \+ Astro\.url\.search, 301\);/);
  assert.doesNotMatch(page, /（Sim）|Sim は/, '算定方法のページに Sim の名称');
  const linking = SURFACES.filter((p) => p !== join('src', 'components', 'SimulatedCardNote.astro') && read(p).includes(SIMULATED_METHOD_PATH));
  assert.deepEqual(linking, [], `算定方法のページへのリンク ${linking.join(', ')}`);
});

test('入口ページと索引・年別に独立した算定値を出さない（2026-11-06 MK 指示）', () => {
  const ENTRY = ['src/components/HomeResultsShowcasePreview.astro', 'src/components/ResultsShowcaseBanner.astro', 'src/pages/index.astro', 'src/pages/results-showcase/jra.astro', 'src/pages/results-showcase/nankan.astro',
    'src/pages/free/jra.astro', 'src/pages/free/nankan.astro', 'src/pages/free-prediction/jra.astro', 'src/pages/free-prediction/nankan.astro', 'src/lib/resultsShowcase.js', 'src/lib/resultsShowcasePreview.js'];
  for (const p of ENTRY) assert.doesNotMatch(read(p), /simulated|事後シミュレーション|SimulatedRate/i, p);
  for (const p of ['src/pages/archive/jra/index.astro', 'src/pages/archive/nankan/index.astro', 'src/pages/archive/jra/[year]/index.astro', 'src/pages/archive/nankan/[year]/index.astro']) {
    assert.doesNotMatch(read(p), /<SimulatedRate\b|事後シミュレーション/, p);
  }
});

test('メールと配信文面に算定値を入れない', () => {
  for (const p of [...walk('netlify/functions'), ...walk('src/lib/marketing'), ...walk('src/lib/newsletter')].filter((x) => /\.m?js$/.test(x) && !/\.test\./.test(x))) {
    assert.doesNotMatch(read(p), /simulatedRate/, `${p}: 配信に算定値`);
  }
});
