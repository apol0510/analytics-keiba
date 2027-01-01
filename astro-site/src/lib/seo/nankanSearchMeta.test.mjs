/**
 * 南関東競馬の検索語がタイトルと説明に残っていることを固定する。
 * 実績表示の文言は fixedMarketingStats.test.mjs が固定する。
 *
 * MK 2026-12-07: 7/31 版へ回帰。title・description は 7/31 版の文言（無料予想は当日のメインレース名・会場から組み立てる・
 * トップは「AI競馬予想で投資効率を最大化」）を期待する形にした。/free/nankan/ は 7/31 版に無いので 301 を確かめる。
 * 南関 4 場の語はトップ本文（会場別導線）に残ることを確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../../../${rel}`, import.meta.url)), 'utf8');
const VENUES = ['大井', '船橋', '川崎', '浦和'];

const titleOf = (page) => read(page).match(/title=(?:"|\{`)([^"`]*)/)?.[1] ?? '';

test('src/pages/free-prediction/nankan.astro: title・description は当日のレース名と会場（南関の競馬場名）から作る（7/31 版）', () => {
  const page = 'src/pages/free-prediction/nankan.astro';
  assert.equal(titleOf(page), 'AI予想分析 | ${raceInfo.title}');
  assert.match(read(page), /description=\{`AI技術による\$\{raceInfo\.track\}競馬\$\{raceInfo\.raceName\}の詳細分析。/);
});

test('src/pages/free/nankan.astro: 7/31 版に無いページなので /free-prediction/nankan/ へ 301（クエリを引き継ぐ）', () => {
  const s = read('src/pages/free/nankan.astro');
  assert.match(s, /export const prerender = false;/);
  assert.match(s, /return Astro\.redirect\('\/free-prediction\/nankan\/' \+ Astro\.url\.search, 301\);/);
});

test('トップ: title・説明は 7/31 版、本文の会場別導線に南関東 4 場を含む', () => {
  const page = 'src/pages/index.astro';
  assert.equal(titleOf(page), 'AI競馬予想で投資効率を最大化');
  assert.match(read(page), /<BaseLayout title="[^"]*" description=\{`[^`]*中央競馬・地方競馬をAIで分析/);
  const body = read(page);
  assert.ok(body.includes('大井・川崎・船橋・浦和の南関東4場'), '南関東4場');
  for (const v of VENUES) assert.ok(body.includes(v), v);
});

test('BaseLayout: 組織名の別表記・運営元は organizationSchema.mjs の構造化データで示す', () => {
  const s = read('src/layouts/BaseLayout.astro');
  assert.match(s, /JSON\.stringify\(buildWebSiteSchema\(description\)\)/);
  assert.match(s, /JSON\.stringify\(buildOrganizationSchema\(\)\)/);
  assert.match(s, /const SITE_BRAND_JA = '競馬アナリティクス';/);
});
