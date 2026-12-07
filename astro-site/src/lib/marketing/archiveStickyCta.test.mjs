// archiveStickyCta.test.mjs — 的中実績アーカイブの下部固定 CTA（有料版へ）
// MK 2026-12-05「/archive/jra の下部固定の有料版への CTA を設置して。南関はあります」
// 中央・南関のアーカイブ全ページ（トップ・年別・月別）が共通部品 ArchiveStickyCta を、正しい market で置く。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const PAGES = {
  'src/pages/archive/jra/index.astro': 'jra',
  'src/pages/archive/jra/[year]/index.astro': 'jra',
  'src/pages/archive/jra/[year]/[month]/index.astro': 'jra',
  'src/pages/archive/nankan/index.astro': 'nankan',
  'src/pages/archive/nankan/[year]/index.astro': 'nankan',
  'src/pages/archive/nankan/[year]/[month]/index.astro': 'nankan',
};

// MK 2026-12-07: 7/31 版へ回帰。7/31 版で下部固定 CTA を持つのは南関の月別ページ（インライン実装）だけ。
//   他のアーカイブは本文の有料版リンク（/pricing/）で有料版へ導く。共通部品 ArchiveStickyCta は 7/31 版のページでは使わない。
const STICKY_PAGE = 'src/pages/archive/nankan/[year]/[month]/index.astro';

for (const [page, market] of Object.entries(PAGES)) {
  if (page === STICKY_PAGE) {
    test(`${page} は下部固定の有料版 CTA（${market}・7/31 版のインライン）を置く`, () => {
      const s = read(page);
      const i = s.indexOf('<div class="sticky-cta">');
      assert.ok(i > 0, '下部固定 CTA が無い');
      const block = s.slice(i, s.indexOf('</BaseLayout>', i));
      assert.ok(block.includes('href="/pricing/"'), '有料プランへの導線が無い');
      assert.ok(block.includes('href="/free-prediction/nankan/"'), '南関の無料予想への導線が無い');
      assert.match(s, /\.sticky-cta \{\s*position: fixed;\s*bottom: 0;/);
      // 共通部品と二重にならない
      assert.doesNotMatch(s, /<ArchiveStickyCta/);
    });
  } else {
    test(`${page} は本文から有料版（/pricing/）へ導く（${market}・7/31 版は下部固定 CTA なし）`, () => {
      const s = read(page);
      assert.ok(s.includes('href="/pricing/"'), '有料版への導線が無い');
      assert.doesNotMatch(s, /<ArchiveStickyCta/);
      assert.doesNotMatch(s, /class="sticky-cta"/);
    });
  }
}

test('CTA は有料プランと市場別の無料予想へ導く', () => {
  const s = read('src/components/ArchiveStickyCta.astro');
  assert.ok(s.includes('href="/pricing/"'));
  assert.ok(s.includes("'/free/jra/'"));
  assert.ok(s.includes("'/free/nankan/'"));
  assert.match(s, /position: fixed;\s*bottom: 0;/);
});
