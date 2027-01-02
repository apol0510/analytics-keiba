/**
 * 南関東競馬の検索語がタイトルと説明に残っていることを固定する。
 * 実績表示の文言は fixedMarketingStats.test.mjs が固定する。
 *
 * 画面は 7/31 版（MK 2026-12-07）。検索結果に出る title・description だけは「南関」「中央」の語を入れた形にする
 * （2026-12-30・docs/measurements/SEARCH_DROP_2026_12.md）。/free/nankan/ は 7/31 版に無いので 301 を確かめる。
 * 南関 4 場の語はトップ本文（会場別導線）に残ることを確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../../../${rel}`, import.meta.url)), 'utf8');
const VENUES = ['大井', '船橋', '川崎', '浦和'];

const titleOf = (page) => read(page).match(/title=(?:"|\{`)([^"`]*)/)?.[1] ?? '';

test('src/pages/free-prediction/nankan.astro: title は「南関競馬の無料AI予想」＋当日のレース名、description は「大井競馬競馬」のように重ねない', () => {
  const page = 'src/pages/free-prediction/nankan.astro';
  assert.equal(titleOf(page), '南関競馬の無料AI予想 | ${raceInfo.title}');
  const s = read(page);
  assert.ok(s.includes("${String(raceInfo.track).replace(/競馬$/, '')}競馬 ${raceInfo.raceName}の詳細分析。"));
  assert.ok(!s.includes('${raceInfo.track}競馬'), '「大井競馬」に「競馬」を重ねない');
  assert.ok(s.includes('南関東競馬（大井・船橋・川崎・浦和）'));
});

test('src/pages/free/nankan.astro: 7/31 版に無いページなので /free-prediction/nankan/ へ 301（クエリを引き継ぐ）', () => {
  const s = read('src/pages/free/nankan.astro');
  assert.match(s, /export const prerender = false;/);
  assert.match(s, /return Astro\.redirect\('\/free-prediction\/nankan\/' \+ Astro\.url\.search, 301\);/);
});

test('/free-prediction/: title・説明に中央・南関と 4 場の語がある（見出しは 7/31 版のまま）', () => {
  const s = read('src/pages/free-prediction/index.astro');
  assert.match(s, /const pageTitle = '中央競馬・南関競馬の無料AI予想｜今日の全レース';/);
  assert.match(s, /const pageDescription = '[^']*大井・船橋・川崎・浦和[^']*';/);
  assert.match(s, /<h1 class="page-title">🎁 無料AI予想<\/h1>/);
});

test('トップ: title・説明に中央・南関の語があり、見出しと本文は 7/31 版', () => {
  const page = 'src/pages/index.astro';
  assert.equal(titleOf(page), '中央競馬・南関競馬のAI予想｜無料予想・的中実績');
  assert.match(read(page), /<BaseLayout title="[^"]*" description=\{`[^`]*中央競馬・地方競馬（大井・船橋・川崎・浦和の南関東4場）をAIで分析/);
  const body = read(page);
  assert.match(body, /<h1 class="hero-title">AI競馬予想で投資効率を最大化/, '見出しは 7/31 版');
  assert.ok(body.includes('大井・川崎・船橋・浦和の南関東4場'), '南関東4場');
  for (const v of VENUES) assert.ok(body.includes(v), v);
});

test('BaseLayout: 組織名の別表記を構造化データで示す（7/31 版: WebSite の alternateName に「競馬アナリティクス」）', () => {
  const s = read('src/layouts/BaseLayout.astro');
  assert.match(s, /"@type": "WebSite"/);
  assert.match(s, /"alternateName": SITE_BRAND_JA/);
  assert.match(s, /const SITE_BRAND_JA = '競馬アナリティクス';/);
});
