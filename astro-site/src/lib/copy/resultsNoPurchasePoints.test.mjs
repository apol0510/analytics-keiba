/**
 * 公開の実績ページは的中が主役（MK 2026-12-02・共通 A-2）。
 * 「合計購入点数 388点」は 1 レース平均 32 点・配当より多い購入額を読み取らせ、有料会員への転換を妨げる。
 * 購入点数（本線＋抑えの全組）は集計データと算定コード（lib/results/aiBetPoints.js）には残し、公開ページに出さない。
 * 正本: docs/spec.md「実績ページの表示（2026-12-02 MK）」
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (s) => s
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*\*?[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

/** 実績を出す公開ページ（中央・南関の archive 全階層・ショーケース・トップ・Light） */
function resultPages() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const rel = join(dir, name);
      if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
      else if (rel.endsWith('.astro')) out.push(rel);
    }
  };
  walk('src/pages/archive');
  walk('src/pages/results-showcase');
  return [
    ...out,
    'src/pages/index.astro',
    'src/pages/light-predictions.astro',
    'src/pages/light-predictions-jra.astro',
    'src/components/HomeResultsShowcasePreview.astro',
    'src/components/ResultsShowcaseBanner.astro',
    'src/components/CumulativeRecovery.astro',
  ];
}

test('公開の実績ページに日・月の購入点数を出さない', () => {
  const pages = resultPages();
  assert.ok(pages.some((p) => p.includes('archive/nankan')) && pages.some((p) => p.includes('archive/jra')), 'archive を走査している');
  for (const p of pages) {
    const s = stripComments(read(p));
    const rel = relative('.', p);
    assert.ok(!/合計購入点数/.test(s), `${rel}: 合計購入点数`);
    assert.ok(!/class="sc-stat-label">購入点数/.test(s), `${rel}: 購入点数のタイル`);
    assert.ok(!/totalBetPoints\}\s*点/.test(s), `${rel}: totalBetPoints の表示`);
    assert.ok(!/\.points(\.toLocaleString\(\))?\}\s*点/.test(s), `${rel}: 算定点数の表示`);
    assert.ok(!/racePurchasedPoints/.test(s), `${rel}: レースごとの購入点数`);
  }
});

test('archive の日別サマリーとショーケースは合計配当が先頭', () => {
  for (const p of ['src/pages/archive/nankan/[year]/[month]/index.astro', 'src/pages/archive/jra/[year]/[month]/index.astro']) {
    const s = stripComments(read(p));
    const block = s.slice(s.indexOf('<div class="day-summary">'));
    assert.ok(block.indexOf('合計配当') > 0 && block.indexOf('合計配当') < block.indexOf('的中率'), `${p}: 合計配当が的中率より前`);
    const month = s.slice(s.indexOf('month-stats'));
    assert.ok(month.indexOf('月間合計配当') > 0 && month.indexOf('月間合計配当') < month.indexOf('開催日数'), `${p}: 月間合計配当が先頭`);
  }
  for (const p of ['src/pages/results-showcase/nankan.astro', 'src/pages/results-showcase/jra.astro']) {
    const s = stripComments(read(p));
    const block = s.slice(s.indexOf('<div class="sc-summary-stats">'));
    assert.ok(block.indexOf('合計配当') > 0 && block.indexOf('合計配当') < block.indexOf('的中レース'), `${p}: 合計配当が先頭`);
  }
});

test('実績ページの見出し・説明文で不的中を前に出さない（MK 2026-12-02・共通 A-2）', () => {
  for (const p of ['src/pages/archive/nankan/index.astro', 'src/pages/archive/jra/index.astro', 'src/pages/archive/index.astro']) {
    const s = stripComments(read(p));
    const header = s.slice(s.indexOf('page-header'), s.indexOf('page-header') + 800);
    assert.ok(!/不的中|外れ|外し|透明性|正直/.test(header), `${p}: 見出しの説明文`);
  }
});
