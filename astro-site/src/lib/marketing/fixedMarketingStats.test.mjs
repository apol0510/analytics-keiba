// fixedMarketingStats.test.mjs — 固定マーケティング表示の代表値（MK 確定 2026-10-06）
// 正本 docs/spec.md「固定マーケティング表示の代表値は 的中率 70%」「回収率の公式算定方式は未確定」
// 2026-11-06 MK 指示で回収率は一時非表示（src/lib/results/recoveryVisibility.js）。
// 再表示は新方式の実装と同じ PR で行う。#870 の revert では戻さない（73% / 173% が復活する）。
//
// 対象: トップ・カード・CTA・バナー・料金導線・無料ページ・Light / Premium 導線・ブログの CTA・共通レイアウト等に
//       ハードコードされている「代表値・平均値・訴求値」。
// 対象外: 日別・月別・年別・レース別など実データから都度計算する実績（src/lib/results/aiBetPoints.js が単一源）。
//
// MK 2026-12-07: 7/31 版へ回帰。7/31 版は的中率をアーカイブの実測値（siteHitRate.js）で出し、カウントアップは小数 1 桁、
// 実績ページはアーカイブの JSON から都度数えて回収率を出さない。その形を確かめるように 4 件を書き換えた
// （回収率を出さない・固定値を置かない・期限切れの文言を置かない性質は維持）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicRate, RECOVERY_RATE_PUBLIC } from '../results/recoveryVisibility.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function walk(dir) {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const p = join(dir, name);
    return statSync(join(root, p)).isDirectory() ? walk(p) : [p];
  });
}

/**
 * 公開マーケティング UI。管理画面と、表示用ではない学習コンテンツ（数値どうしが連動した分析記事。
 * 73% / 70% へ数字だけ置換すると記事内の数値が矛盾するため MK の内容判断待ち・progress に記録）は除く。
 */
const PUBLIC_UI = [...walk('src/pages'), ...walk('src/components'), ...walk('src/layouts')]
  .filter((p) => p.endsWith('.astro'))
  .filter((p) => !/\/admin[/-]|\/admin\.astro|\/beginner\/|\/about\.astro$/.test(p));

const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*(\/\/|\*).*$/gm, '');

test('公開マーケティング UI に旧固定 156% が残らない', () => {
  for (const p of PUBLIC_UI) {
    const s = strip(read(p));
    assert.doesNotMatch(s, /(?<![\d.])156(\.0)?\s*%|data-target="156"/, `${p}: 旧固定 156%`);
  }
});

test('公開マーケティング UI に旧固定 176% が残らない', () => {
  for (const p of PUBLIC_UI) assert.doesNotMatch(strip(read(p)), /(?<![\d.])176(\.0)?\s*%/, `${p}: 旧固定 176%`);
});

test('管理画面ニュースレター / メール配信テンプレートに旧固定回収率 156% / 176% が残らない', () => {
  const MAIL = ['src/pages/admin-newsletter-simple.astro', 'src/lib/email-templates.js',
    ...walk('netlify/functions').filter((p) => /\.(m?js)$/.test(p) && !/\.test\./.test(p))];
  for (const p of MAIL) {
    const s = strip(read(p));
    assert.doesNotMatch(s, /(?<![\d.])(156|176)(\.\d)?\s*%/, `${p}: 旧固定回収率`);
  }
  assert.doesNotMatch(read('src/pages/admin-newsletter-simple.astro'), /回収率73%/);
});

test('旧固定の代表値（87% / 87.3% / 72% / 78% / 89% / 203% / 265% / 平均回収率 120%）が訴求箇所に残らない', () => {
  const legacy = [
    /的中率\s*(<[^>]+>)?\s*(87|72|78)(\.\d)?%/,
    /回収率\s*(<[^>]+>)?\s*(203|176|156)(\.\d)?%/,
    /期待リターン\s*(<[^>]+>)?\s*265%/,
    /馬連率\s*約89%/,
    />\s*(87\.3|156\.0|203|265)%\s*</,
    /data-target="87\.3"/,
    /trust-value">120%</,
  ];
  for (const p of PUBLIC_UI) {
    const s = strip(read(p));
    for (const re of legacy) assert.doesNotMatch(s, re, `${p}: ${re}`);
  }
});

test('回収率の一時非表示中は 73% / 173% の成績を出さず、的中率はアーカイブの実測値を出す（2026-11-06 MK 指示・7/31 版）', () => {
  assert.equal(RECOVERY_RATE_PUBLIC, false);
  assert.equal(publicRate(73), null);
  const STATIC = walk('public').filter((p) => p.endsWith('.html'));
  for (const p of [...PUBLIC_UI, ...STATIC]) {
    const s = strip(read(p));
    assert.doesNotMatch(s, /回収率\s*(<[^>]+>)?\s*(73|173)\s*%|(73|173)%(<[^>]+>|\s)*(平均)?回収率|0\.73倍|data-target="73"|期待リターン/, `${p}: 回収率の成績`);
  }
  // 7/31 版: 的中率は固定値ではなく、アーカイブから数えた実測値（lib/marketing/siteHitRate.js）を出す
  const layout = read('src/layouts/BaseLayout.astro');
  assert.match(layout, /import \{ UMATAN_ALL \} from '\.\.\/lib\/marketing\/siteHitRate\.js';/);
  assert.ok(layout.includes('的中率${UMATAN_ALL.percent}%（全レース実測）'), 'BaseLayout の既定 description');
  const index = read('src/pages/index.astro');
  assert.ok(index.includes('的中率${UMATAN_ALL.percent}%（全レース実測）'), 'トップの meta description');
  assert.ok(index.includes('的中率{UMATAN_ALL.percent}%（全レース実測）'), 'トップの Hero');
  assert.match(index, /data-target=\{UMATAN_ALL\.percent1\} data-suffix="%"/);
  assert.match(read('src/pages/light-predictions.astro'), /metric-value">\{UMATAN_NANKAN\.percent\}%<\/div>\s*<div class="metric-label">平均的中率/, 'Light 南関: 平均的中率');
  assert.match(read('src/pages/light-predictions-jra.astro'), /metric-value">\{UMATAN_JRA\.percent\}%<\/div>\s*<div class="metric-label">平均的中率/, 'Light 中央: 平均的中率');
  // 固定の的中率を直書きしない（デモ・サービス説明も）
  for (const p of ['src/pages/pro-demo.astro', 'src/pages/service-description.astro']) {
    assert.doesNotMatch(strip(read(p)), /的中率[^<\n]{0,12}\d+(\.\d)?\s*%/, `${p}: 固定の的中率`);
  }
});

test('回収率を前提に書いた入門講座は非表示の間だけ転送し、スイッチで戻せる', () => {
  for (const n of ['01', '02', '04', '05', '06', '07']) {
    assert.match(read(`src/pages/beginner/lesson-${n}.astro`), /if \(!RECOVERY_RATE_PUBLIC\) return Astro\.redirect\('\/beginner\/', 302\);/);
  }
  assert.doesNotMatch(read('src/pages/beginner/lesson-03.astro'), /Astro\.redirect/);
});

test('非採用の回収率方式の名称・数値を公開面に出さない（docs/BET_POINT_LOGIC.md「回収率の算定方式の状態」）', () => {
  const BEGINNER = walk('src/pages/beginner').filter((p) => p.endsWith('.astro'));
  const STATIC = walk('public').filter((p) => p.endsWith('.html'));
  const NAMES = /現金回収率|AI選定回収率|AI算定指標|ak-select/;
  const RATES = /回収率\s*(<[^>]+>|[:：])?\s*(66\.8|76\.2|71\.8|66\.5|118\.6|127\.3)\s*%/;
  const BACKDOOR = /87,400|累計収支|TOTAL PROFIT/; // 120 レース × 1,000 円で回収率 173% と同じ意味になる
  for (const p of [...PUBLIC_UI, ...BEGINNER, ...STATIC]) {
    const s = strip(read(p));
    assert.doesNotMatch(s, NAMES, `${p}: 非採用の方式の名称`);
    assert.doesNotMatch(s, RATES, `${p}: 非採用の回収率`);
    assert.doesNotMatch(s, BACKDOOR, `${p}: 回収率に換算できる収支の訴求`);
  }
  // 入門講座は転送中で本文に例があるので、公開中のページだけ見る
  for (const p of [...PUBLIC_UI, ...STATIC]) {
    assert.doesNotMatch(strip(read(p)), /回収率\s*100%\s*(超|以上|を超)|回収率\s*150%|回収率\s*(211\.5|193\.7)\s*%/, `${p}: 回収率の数値目標`);
  }
});

test('旧方式のシミュレーションを公開面へ接続しない', () => {
  const SURFACES = [...PUBLIC_UI, ...walk('src/pages').filter((p) => p.endsWith('.astro')),
    ...walk('netlify/functions').filter((p) => /\.m?js$/.test(p)), 'src/lib/email-templates.js'];
  for (const p of SURFACES) assert.doesNotMatch(read(p), /from\s+['"][^'"]*(legacySimulation|simulatedRecoveryV2)/, `${p}: 事後シミュレーションの import`);
});

test('静的ページに期限切れの固定文言を置かない（連勝・直近の勝敗・過去の締切）', () => {
  // MK 2026-12-07: 7/31 版へ回帰。SEO 記事の上部バナー「今週の南関競馬AI予想を無料公開中」は 7/31 版の文言で、
  //   無料予想を毎開催日公開している限り期限切れにならない（日付・締切・連勝数を含まない）ので許す。
  const EVERGREEN = '今週の南関競馬AI予想を無料公開中';
  const STALE = /\d+連勝|直近(7日間|10戦|30レース)|今週の無料|今週の南関|\d{1,2}\/\d{1,2}まで|\d{1,2}月\d{1,2}日まで/;
  const STATIC = walk('public').filter((p) => p.endsWith('.html'));
  assert.ok(STATIC.length > 30);
  for (const p of STATIC) assert.doesNotMatch(strip(read(p)).split(EVERGREEN).join(''), STALE, `${p}: 期限切れの固定文言`);
  // バナーが言う「無料公開」は実在する（南関の無料予想ページがある）
  assert.ok(walk('src/pages').includes(join('src/pages', 'free-prediction', 'nankan.astro')), '南関の無料予想ページが無い');
});

test('南関アーカイブの基準説明はカード上に置かず、旧基準のバッジと最下部の 1 回だけ（2026-11-06 MK 確定）', () => {
  for (const p of ['src/pages/archive/nankan/index.astro', 'src/pages/archive/nankan/[year]/index.astro']) {
    const s = read(p);
    assert.doesNotMatch(s, /現在の公開買い目基準|card-legacy-note|basis-note/, `${p}: 説明の重複`);
    assert.match(s, /旧基準（参考）/, `${p}: バッジ`);
    assert.equal(s.split('<LegacyBasisNote').length - 1, 1, `${p}: 説明は 1 回だけ`);
    assert.ok(s.indexOf('<LegacyBasisNote') > s.lastIndexOf('class="back-link"'), `${p}: 最下部ではない`);
  }
});

test('正本が公式の回収率を未確定とし、revert や true への切替を再表示の手順にしない', () => {
  const spec = readFileSync(join(root, '..', 'docs', 'spec.md'), 'utf8');
  assert.match(spec, /回収率の公式算定方式は未確定/);
  assert.doesNotMatch(spec, /PR を revert して戻す/);
  assert.doesNotMatch(spec, /代表値は 回収率 73%|\*\*回収率 73% \/ 的中率 70%\*\*/);
  assert.match(read('docs/BET_POINT_LOGIC.md'), /## 回収率の算定方式の状態/);
  assert.doesNotMatch(read('src/lib/results/recoveryVisibility.js'), /再表示するときは true にする/);
});

test('固定値は小数表記にしない（7/31 版: 小数で出すのはアーカイブから数えた実測値だけ）', () => {
  // コース統計の表（例: 複勝率 62.9%）は対象外。訴求ラベル付きの値と data-target だけを見る
  for (const p of PUBLIC_UI) {
    const t = strip(read(p));
    assert.doesNotMatch(t, /(的中率|回収率|精度|リターン)[^<\d]{0,10}(<[^>]+>)?\s*(126|62)\.\d+\s*%/, `${p}: 小数表記`);
    assert.doesNotMatch(t, /data-target="(126|62)\.\d+"/, `${p}: data-target の小数`);
    // 数字を直書きした小数の data-target を置かない（7/31 版の 87.3 等の固定値）
    assert.doesNotMatch(t, /data-target="\d+\.\d+"/, `${p}: 固定の小数 data-target`);
  }
  // MK 2026-12-07: 7/31 版へ回帰。7/31 版のカウントアップは小数 1 桁で描く。小数で出す値はアーカイブの実測（percent1）だけ
  assert.match(read('src/pages/index.astro'), /c\.toFixed\(1\)\+a/);
  assert.match(read('src/lib/marketing/archiveHitRate.js'), /percent1: \(Math\.round\(ratio \* 1000\) \/ 10\)\.toFixed\(1\)/);
});

test('動的な日別 / 月別 / 年別 / レース別の実績は固定値へ置換しない（アーカイブから都度計算・7/31 版）', () => {
  const DYNAMIC = [
    'src/pages/results-showcase/jra.astro', 'src/pages/results-showcase/nankan.astro',
    'src/pages/archive/jra/index.astro', 'src/pages/archive/jra/[year]/index.astro', 'src/pages/archive/jra/[year]/[month]/index.astro',
    'src/pages/archive/nankan/[year]/index.astro', 'src/pages/archive/nankan/[year]/[month]/index.astro',
    'src/components/HomeResultsShowcasePreview.astro', 'src/components/ResultsShowcaseBanner.astro',
  ];
  for (const p of DYNAMIC) {
    const s = strip(read(p));
    assert.doesNotMatch(s, /(?<![\d.{])(126|62)\s*%/, `${p}: 動的実績に固定値が入っている`);
  }
  // MK 2026-12-07: 7/31 版へ回帰。7/31 版の実績ページはアーカイブの JSON から都度数え、回収率は画面に出さない
  for (const p of DYNAMIC.filter((x) => !x.includes('components/'))) {
    const s = read(p);
    assert.match(s, /archiveResults(Jra)?\.json/, `${p}: アーカイブのデータから数えていない`);
    const template = strip(s.slice(s.indexOf('\n---', 3) + 4)).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
    assert.doesNotMatch(template, /回収率/, `${p}: 回収率を画面に出している`);
  }
  assert.match(read('src/lib/archive-utils.js'), /aiBetPoints\.js/, 'archive-utils の回収率が単一源ではない');
  // トップの「昨日の的中結果」も単一源（固定値ではない）・回収率は出さない
  const index = read('src/pages/index.astro');
  assert.match(index, /\.\.\.topHitView\(latestResult\)/);
  assert.match(index, /\.\.\.topHitView\(latestJraResult\)/);
  assert.doesNotMatch(index, /recoveryRate\}/, 'トップに回収率を出している');
});

test('検証対象が空でない（走査漏れの防止）', () => {
  assert.ok(PUBLIC_UI.length > 100, `PUBLIC_UI ${PUBLIC_UI.length}`);
  assert.ok(PUBLIC_UI.some((p) => p.endsWith('light-predictions.astro')));
  assert.ok(PUBLIC_UI.some((p) => p.endsWith('BaseLayout.astro')));
});
