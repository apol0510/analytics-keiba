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

for (const [page, market] of Object.entries(PAGES)) {
  test(`${page} は下部固定の有料版 CTA（${market}）を置く`, () => {
    const s = read(page);
    assert.match(s, /import ArchiveStickyCta from '(\.\.\/)+components\/ArchiveStickyCta\.astro';/);
    assert.ok(s.includes(`<ArchiveStickyCta market="${market}" />`));
    // 旧インライン実装（南関月別）と二重にならない
    assert.doesNotMatch(s, /class="sticky-cta"/);
  });
}

test('CTA は有料プランと市場別の無料予想へ導く', () => {
  const s = read('src/components/ArchiveStickyCta.astro');
  assert.ok(s.includes('href="/pricing/"'));
  assert.ok(s.includes("'/free/jra/'"));
  assert.ok(s.includes("'/free/nankan/'"));
  assert.match(s, /position: fixed;\s*bottom: 0;/);
});
