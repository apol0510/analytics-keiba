/**
 * 公開の実績ページの購入点数・並び・見出し。
 * MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md・§2 で 12/2 の実績ページの方針より優先）。
 * 7/31 版の実績ページは日別に「合計購入点数」を出し（値は記録された購入点数・1 レース 5 点）、日別サマリーは的中率が先頭、
 * 見出しの説明は「パーフェクト的中の日も、不的中の日も、すべて公開。」。その形と、点数を固定値で書かないことを確かめる。
 * 算定した組（lib/results/aiBetPoints.js の本線＋抑えの全組）は 7/31 版に無いので、画面に出さない性質は維持する。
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

test('公開の実績ページの購入点数は 7/31 版のとおり記録された値から出す（固定値・算定した組の点数を出さない）', () => {
  const pages = resultPages();
  assert.ok(pages.some((p) => p.includes('archive/nankan')) && pages.some((p) => p.includes('archive/jra')), 'archive を走査している');
  for (const p of pages) {
    const s = stripComments(read(p));
    const rel = relative('.', p);
    for (const m of s.matchAll(/合計購入点数[\s\S]{0,260}?点</g)) {
      assert.match(m[0], /\{[^}]*[bB]etPoints[^}]*\}点/, `${rel}: 合計購入点数が記録された値でない: ${m[0]}`);
    }
    assert.ok(!/\.points(\.toLocaleString\(\))?\}\s*点/.test(s), `${rel}: 算定点数の表示`);
    assert.ok(!/racePurchasedPoints/.test(s), `${rel}: レースごとの購入点数`);
  }
  for (const p of ['src/pages/archive/nankan/[year]/[month]/index.astro', 'src/pages/archive/jra/[year]/[month]/index.astro']) {
    assert.match(stripComments(read(p)), /合計購入点数/, `${p}: 7/31 版の合計購入点数`);
  }
});

test('archive の日別サマリーは 7/31 版の並び（的中率 → 合計配当）', () => {
  for (const p of ['src/pages/archive/nankan/[year]/[month]/index.astro', 'src/pages/archive/jra/[year]/[month]/index.astro']) {
    const s = stripComments(read(p));
    const block = s.slice(s.indexOf('<div class="day-summary">'));
    assert.ok(block.indexOf('的中率') > 0 && block.indexOf('的中率') < block.indexOf('合計配当'), `${p}: 7/31 版の並び`);
  }
});

test('実績ページの見出しは的中記録が主役（自己評価の説明文を置かない・復元仕様 §8.1 MK 2026-12-07）', () => {
  for (const p of ['src/pages/archive/nankan/index.astro', 'src/pages/archive/jra/index.astro']) {
    const s = stripComments(read(p));
    const header = s.slice(s.indexOf('page-header'), s.indexOf('page-header') + 800);
    assert.match(header, /<p class="subtitle">(南関競馬の全的中記録|中央競馬（JRA）すべての的中記録)<\/p>/, `${p}: 見出しの副題`);
    assert.doesNotMatch(header, /すべて公開|完全公開|透明性|信頼性|不的中の日も/, `${p}: MK が外した説明文`);
  }
  const top = stripComments(read('src/pages/archive/index.astro'));
  assert.ok(top.includes('月別・日別の予想結果と配当をすべてアーカイブしています。'), 'archive/index: 7/31 版の説明');
});
