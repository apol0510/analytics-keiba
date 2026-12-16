/**
 * seoTechnical.test.mjs — 2026-09-28 の技術 SEO 監査で直したものが戻らないよう固定する
 *   node --test src/lib/seo/*.test.mjs
 *
 * MK 2026-12-07: 7/31 版へ回帰。トップの title は 7/31 版（「AI競馬予想で投資効率を最大化」）、南関無料予想から
 * 過去予想一覧へのリンクは 7/31 版の /free-prediction/archive/（ページ自身の 301 で開催日別一覧へ）を期待する形にした。
 * コース攻略ページの canonical（末尾スラッシュ）は URL の正しさの検査なので変えていない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFullTitle, stripTrailingBrand } from './pageTitle.mjs';
import { isSitemapExcluded } from './sitemapPolicy.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, 'utf8');

test('タイトル: ページ側の末尾ブランドを落として二重にしない', () => {
  assert.equal(
    buildFullTitle('2026-09-20 中央競馬 AI予想 - KEIBA Analytics'),
    '2026-09-20 中央競馬 AI予想｜KEIBA Analytics｜競馬アナリティクス',
  );
  assert.equal(buildFullTitle('ログイン | KEIBA Analytics'), 'ログイン｜KEIBA Analytics｜競馬アナリティクス');
  assert.equal(buildFullTitle('ブログ | KEIBA Analytics｜KEIBA Analytics'), 'ブログ｜KEIBA Analytics｜競馬アナリティクス');
  assert.equal(buildFullTitle('料金プラン'), '料金プラン｜KEIBA Analytics｜競馬アナリティクス');
  assert.equal(buildFullTitle(''), 'KEIBA Analytics｜競馬アナリティクス');
  // 文中のブランドは消さない
  assert.equal(stripTrailingBrand('KEIBA Analytics の使い方'), 'KEIBA Analytics の使い方');
});

test('サイトマップ: 301/302・noindex・会員限定・個人向けは載せない', () => {
  for (const u of [
    '/results/', '/results-jra/', '/today/', '/offer/', '/login/', '/dashboard/', '/welcome/',
    '/free-prediction/archive/', '/premium-prediction/nankan/', '/premium-prediction/jra/',
    '/archive-sanrenpuku/2026/', '/auth/verify/', '/premium-plus/', '/admin/x/',
  ]) assert.equal(isSitemapExcluded(`https://analytics.keiba.link${u}`), true, u);
});

test('サイトマップ: 必ず別の URL へ 301 するだけのページ（src/pages）は載せない', () => {
  const walk = (dir) => readdirSync(`${ROOT}${dir}`, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.astro') ? [`${dir}/${e.name}`] : []));
  // frontmatter の行頭（条件分岐の外）で return Astro.redirect するページ = 常に転送
  // 旧 URL（ハイフン・複数形）は astro.config の LEGACY_EXCLUDES が落とす
  const legacy = /^src\/pages\/(premium-predictions|free-prediction-|prediction-jra)/;
  const always = walk('src/pages').filter((p) => !p.includes('[') && !legacy.test(p) && /^return Astro\.redirect\(/m.test(read(p)));
  assert.ok(always.length >= 11, `対象 ${always.length} 件`);
  for (const p of always) {
    const url = p.replace(/^src\/pages/, '').replace(/(\/index)?\.astro$/, '/');
    assert.equal(isSitemapExcluded(`https://analytics.keiba.link${url}`), true, url);
  }
});

test('コース記事: 参照する /course_data/ の画像がすべて存在する', () => {
  const dir = 'src/pages/blog/course/';
  for (const f of readdirSync(`${ROOT}${dir}`).filter((x) => x.endsWith('.astro'))) {
    for (const [, img] of read(`${dir}${f}`).matchAll(/src="\/course_data\/([^"]+)"/g)) {
      assert.ok(readdirSync(`${ROOT}public/course_data`).includes(img), `${f}: ${img} が無い`);
    }
  }
});

test('サイトマップ: 正規の公開ページは消さない（前方一致の巻き込み防止）', () => {
  for (const u of [
    '/', '/free-prediction/', '/free-prediction/nankan/', '/free-prediction/jra/',
    '/free-prediction/jra/2026-09-20/', '/free-prediction/jra/archive/', '/results-showcase/nankan/',
    '/archive/', '/archive/nankan/', '/archive/jra/', '/pricing/', '/blog/course/ooi-1650m/', '/course/',
  ]) assert.equal(isSitemapExcluded(`https://analytics.keiba.link${u}`), false, u);
});

test('astro.config: サイトマップ方針を読み、lastmod を毎ビルド「今」にしない', () => {
  const cfg = read('astro.config.mjs');
  assert.match(cfg, /isSitemapExcluded\(page\)/);
  assert.equal(/^\s*lastmod:\s*new Date\(\)/m.test(cfg), false);
  assert.equal(cfg.includes("'https://analytics.keiba.link/free-prediction/archive/'"), false);
});

test('コース攻略ページ: canonical / og:url / @id は末尾スラッシュ付きの自分自身', () => {
  const dir = 'src/pages/blog/course/';
  const files = readdirSync(`${ROOT}${dir}`).filter((f) => f.endsWith('.astro'));
  assert.ok(files.length >= 20);
  for (const f of files) {
    const slug = f.replace(/\.astro$/, '');
    const src = read(`${dir}${f}`);
    assert.equal(src.includes('example.com'), false, `${f}: example.com が残っている`);
    const urls = [...src.matchAll(/https:\/\/analytics\.keiba\.link\/blog\/course\/([a-z0-9-]+)(\/?)(?=["'])/g)];
    for (const m of urls) {
      assert.equal(m[2], '/', `${f}: 末尾スラッシュ無しの URL ${m[0]}`);
    }
    const canon = [...src.matchAll(/rel="canonical"\s+href="([^"]+)"/g)].map((m) => m[1]);
    for (const c of canon) assert.equal(c, `https://analytics.keiba.link/blog/course/${slug}/`, `${f}: canonical が自分ではない`);
    const constCanon = src.match(/const canonical = "([^"]+)"/);
    if (constCanon) assert.equal(constCanon[1], `https://analytics.keiba.link/blog/course/${slug}/`, f);
  }
});

test('/dark-horse-picks/ の canonical は末尾スラッシュ付き', () => {
  const src = read('src/pages/dark-horse-picks.astro');
  assert.match(src, /rel="canonical" href="https:\/\/analytics\.keiba\.link\/dark-horse-picks\/"/);
});

test('/free-prediction/[...slug] は SSR で 500 にせず 404 を返す', () => {
  const src = read('src/pages/free-prediction/[...slug].astro');
  const guard = src.indexOf("if (!allRacesData)");
  const thrower = src.indexOf("throw new Error('メインレースが見つかりません");
  assert.ok(guard > 0, '404 ガードが無い');
  assert.ok(guard < thrower, '404 ガードが throw より後ろにある');
  assert.match(src.slice(guard, guard + 300), /status:\s*404/);
});

test('旧 南関無料予想アーカイブは後継の開催日別一覧へ 301（7/31 版の内部リンクはこの 301 を経由して届く）', () => {
  const src = read('src/pages/free-prediction/archive.astro');
  // netlify.toml の force 301 は SSR 関数（path:/* + preferStatic）配下の静的ファイルに負けるので、ページ自身が SSR で返す
  assert.match(src, /export const prerender = false;/);
  assert.match(src, /return Astro\.redirect\('\/free-prediction\/nankan\/archive\/', 301\)/);
  // 7/31 版の南関無料予想ページの「過去の予想を見る」は旧 URL のまま（上の 301 で一覧へ届く）
  assert.equal(read('src/pages/free-prediction/nankan.astro').includes('href="/free-prediction/archive/"'), true);
  // 301 の行き先が実在する
  assert.match(read('src/pages/free-prediction/nankan/archive.astro'), /export const prerender = true;/);
});

test('トップの title・説明は 7/31 版（「AI競馬予想で投資効率を最大化」・説明に中央競馬・地方競馬・AI）', () => {
  // 7/31 版の title に戻す（2026-09-28 の検索語寄せの title は 7/31 版に無い）。説明文には検索語を残す
  const m = read('src/pages/index.astro').match(/<BaseLayout title="([^"]+)" description=\{`([^`]+)`\}/);
  assert.ok(m);
  assert.equal(m[1], 'AI競馬予想で投資効率を最大化');
  for (const w of ['中央競馬', '地方競馬', 'AI', '的中率']) assert.ok(m[2].includes(w), w);
  // MK 2026-12-07 完全回帰: 7/31 版の説明は「的中率87%、回収率156%を実現」。的中率はアーカイブから数える。
  //   回収率は表示方式（lib/results/recoveryMode.js・MK の回答待ち）の句で、既定（出さない）では入らない
  assert.ok(m[2].includes('的中率${UMATAN_ALL.percent}%${RECOVERY_ALL_PHRASE}を実現'), '7/31 版の説明（計算値）');
});
