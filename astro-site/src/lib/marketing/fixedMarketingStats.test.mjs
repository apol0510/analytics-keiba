// fixedMarketingStats.test.mjs — 固定マーケティング表示の代表値（MK 確定 2026-10-06）
// 正本 docs/spec.md「固定マーケティング表示の代表値は 的中率 70%」「回収率の公式算定方式は未確定」
// 2026-11-06 MK 指示で回収率は一時非表示（src/lib/results/recoveryVisibility.js）。
// 再表示は新方式の実装と同じ PR で行う。#870 の revert では戻さない（73% / 173% が復活する）。
//
// 対象: トップ・カード・CTA・バナー・料金導線・無料ページ・Light / Premium 導線・ブログの CTA・共通レイアウト等に
//       ハードコードされている「代表値・平均値・訴求値」。
// 対象外: 日別・月別・年別・レース別など実データから都度計算する実績（src/lib/results/aiBetPoints.js が単一源）。
//
// MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md）。7/31 版は的中率・回収率・収支をアーカイブから数えた値で出し
// （回収率・収支は 7/31 版の算定・シミュレーションの区別と算定条件を同じページに置く・§5）、カウントアップは小数 1 桁。
// その形を確かめるように書き換えた（旧固定値を置かない・期限切れの文言を置かない性質は維持）。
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

test('回収率・期待リターンは旧固定値（73% / 173%）を出さず、データから数えた値をシミュレーションの区別つきで出す・的中率はアーカイブの実測値（7/31 版）', () => {
  // RECOVERY_RATE_PUBLIC は AI レース別算定（aiBetPoints.js・7/31 版に無い方式）を画面につなぐスイッチ。7/31 版の回収率はこれを使わない
  assert.equal(RECOVERY_RATE_PUBLIC, false);
  assert.equal(publicRate(73), null);
  const STATIC = walk('public').filter((p) => p.endsWith('.html'));
  for (const p of [...PUBLIC_UI, ...STATIC]) {
    const s = strip(read(p));
    assert.doesNotMatch(s, /回収率\s*(<[^>]+>)?\s*(73|173)\s*%|(73|173)%(<[^>]+>|\s)*(平均)?回収率|0\.73倍|data-target="73"/, `${p}: 旧固定の回収率`);
    // 期待リターンは Premium Plus の記録から数えた値（ppStats）だけ・シミュレーションの区別つき
    for (const m of s.matchAll(/期待リターン[\s\S]{0,200}/g)) {
      assert.match(m[0], /シミュレーション/, `${p}: 期待リターンにシミュレーションの区別が無い`);
      assert.match(m[0], /\{[^}]*(roi|Roi|ROI)[^}]*\}/, `${p}: 期待リターンが計算値でない`);
    }
  }
  // 7/31 版: 的中率・回収率は固定値ではなく、アーカイブから数えた値（lib/marketing/siteHitRate.js）を出す
  const layout = read('src/layouts/BaseLayout.astro');
  assert.match(layout, /import \{ UMATAN_ALL, RECOVERY_ALL \} from '\.\.\/lib\/marketing\/siteHitRate\.js';/);
  assert.ok(layout.includes('的中率${UMATAN_ALL.percent}%、回収率${RECOVERY_ALL.percent}%（シミュレーション）'), 'BaseLayout の既定 description');
  const index = read('src/pages/index.astro');
  assert.ok(index.includes('的中率${UMATAN_ALL.percent}%、回収率${RECOVERY_ALL.percent}%（シミュレーション）'), 'トップの meta description');
  assert.match(index, /data-target=\{UMATAN_ALL\.percent1\} data-suffix="%"/);
  assert.match(read('src/pages/light-predictions.astro'), /metric-value">\{UMATAN_NANKAN\.percent\}%<\/div>\s*<div class="metric-label">平均的中率/, 'Light 南関: 平均的中率');
  assert.match(read('src/pages/light-predictions-jra.astro'), /metric-value">\{UMATAN_JRA\.percent\}%<\/div>\s*<div class="metric-label">平均的中率/, 'Light 中央: 平均的中率');
  // 固定の的中率を直書きしない（デモ・サービス説明も）
  for (const p of ['src/pages/pro-demo.astro', 'src/pages/service-description.astro']) {
    assert.doesNotMatch(strip(read(p)), /的中率[^<\n{]{0,12}\d+(\.\d)?\s*%/, `${p}: 固定の的中率`);
  }
});

test('入門講座は 7/31 版のとおり公開し、旧固定の 193.9% 前提の数値を置かない（値はアーカイブから数えた値）', () => {
  for (const n of ['01', '02', '03', '04', '05', '06', '07']) {
    const src = read(`src/pages/beginner/lesson-${n}.astro`);
    assert.doesNotMatch(src, /Astro\.redirect/, `lesson-${n}: 7/31 版に無い転送`);
    assert.doesNotMatch(strip(src), /193\.9\s*%/, `lesson-${n}: 旧固定の回収率`);
  }
});

test('非採用の回収率方式の名称・数値を公開面に出さない（docs/BET_POINT_LOGIC.md「回収率の算定方式の状態」）', () => {
  const BEGINNER = walk('src/pages/beginner').filter((p) => p.endsWith('.astro'));
  const STATIC = walk('public').filter((p) => p.endsWith('.html'));
  const NAMES = /現金回収率|AI選定回収率|AI算定指標|ak-select/;
  const RATES = /回収率\s*(<[^>]+>|[:：])?\s*(66\.8|76\.2|71\.8|66\.5|118\.6|127\.3)\s*%/;
  const BACKDOOR = /87,400/; // 7/31 版の旧固定の収支（120 レース × 1,000 円で回収率 173% と同じ意味）
  for (const p of [...PUBLIC_UI, ...BEGINNER, ...STATIC]) {
    const s = strip(read(p));
    assert.doesNotMatch(s, NAMES, `${p}: 非採用の方式の名称`);
    assert.doesNotMatch(s, RATES, `${p}: 非採用の回収率`);
    assert.doesNotMatch(s, BACKDOOR, `${p}: 旧固定の収支`);
    // 収支はデータから数えた値だけ・シミュレーションの区別つき（§5）
    for (const m of s.matchAll(/累計収支[^\n]{0,60}/g)) {
      assert.match(m[0], /シミュレーション/, `${p}: 収支にシミュレーションの区別が無い: ${m[0]}`);
    }
  }
  // 非採用の方式の回収率（211.5% / 193.7%）を置かない。7/31 版の記事の見出し（「回収率150%を目指す」）と口コミ・FAQ の
  // 「初月から回収率100%超え」（お客様の事例）は §3 のとおり 7/31 版のまま残す
  for (const p of [...PUBLIC_UI, ...STATIC]) {
    assert.doesNotMatch(strip(read(p)), /回収率\s*(211\.5|193\.7)\s*%/, `${p}: 非採用の方式の回収率`);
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
  //   7/31 版の勝敗・連勝の訴求は、期間を書いた値（例: 2026年1〜3月 65連勝）なら残す（例外 1・2）。今を指す言い方は置かない。
  const EVERGREEN = '今週の南関競馬AI予想を無料公開中';
  const STALE = /\d+連勝中|現在\d+連勝|直近(7日間|10戦|30レース)|今週の無料|今週の南関|\d{1,2}\/\d{1,2}まで|\d{1,2}月\d{1,2}日まで/;
  const STATIC = walk('public').filter((p) => p.endsWith('.html'));
  assert.ok(STATIC.length > 30);
  for (const p of STATIC) assert.doesNotMatch(strip(read(p)).split(EVERGREEN).join(''), STALE, `${p}: 期限切れの固定文言`);
  // バナーが言う「無料公開」は実在する（南関の無料予想ページがある）
  assert.ok(walk('src/pages').includes(join('src/pages', 'free-prediction', 'nankan.astro')), '南関の無料予想ページが無い');
});

test('南関アーカイブの基準説明は 7/31 版のとおり（上部の説明・カードの旧基準バッジと注記）・7/31 版に無い最下部の注記は置かない', () => {
  for (const p of ['src/pages/archive/nankan/index.astro', 'src/pages/archive/nankan/[year]/index.astro']) {
    const s = read(p);
    assert.match(s, /現在の公開買い目基準による実績は、\{CURRENT_BASIS_START_LABEL\}以降を集計しています。/, `${p}: 7/31 版の説明`);
    assert.match(s, /旧基準（参考）/, `${p}: バッジ`);
    assert.match(s, /card-legacy-note/, `${p}: 7/31 版のカードの注記`);
    assert.doesNotMatch(s, /<LegacyBasisNote/, `${p}: 7/31 版に無い注記`);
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
  // MK 2026-12-07: 7/31 版へ完全回帰。7/31 版の実績ページはアーカイブの JSON から都度数え、回収率を出す。
  // 回収率にはシミュレーションの区別（「（シミュレーション）」か「※」）と算定条件（RecoveryCondition）を同じページに置く（§5）
  for (const p of DYNAMIC.filter((x) => !x.includes('components/'))) {
    const s = read(p);
    assert.match(s, /archiveResults(Jra)?\.json/, `${p}: アーカイブのデータから数えていない`);
    const template = strip(s.slice(s.indexOf('\n---', 3) + 4)).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
    assert.match(template, /回収率（シミュレーション）|回収率※/, `${p}: 回収率にシミュレーションの区別が無い`);
    assert.ok(template.includes('<RecoveryCondition'), `${p}: 算定条件が同じページに無い`);
  }
  // トップの「昨日の的中結果」も固定値ではなくアーカイブの値（7/31 版）・回収率には算定条件
  const index = read('src/pages/index.astro');
  assert.match(index, /latestResult\.totalPayout/);
  assert.ok(index.includes('<RecoveryCondition'), 'トップの回収率に算定条件が無い');
});

test('検証対象が空でない（走査漏れの防止）', () => {
  assert.ok(PUBLIC_UI.length > 100, `PUBLIC_UI ${PUBLIC_UI.length}`);
  assert.ok(PUBLIC_UI.some((p) => p.endsWith('light-predictions.astro')));
  assert.ok(PUBLIC_UI.some((p) => p.endsWith('BaseLayout.astro')));
});
