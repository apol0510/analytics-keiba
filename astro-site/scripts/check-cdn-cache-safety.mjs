#!/usr/bin/env node
/**
 * check-cdn-cache-safety.mjs — CDN キャッシュを**個人化されたページに掛けていない**ことを検査する
 *
 * ── なぜ要るか ────────────────────────────────────────────────
 * `Netlify-CDN-Cache-Control` はエッジに応答を保持させる。Cookie で内容が変わるページ
 * （会員向け予想・認証・管理画面）に掛けると、**ある利用者向けの HTML を
 * 別の利用者へ配信し得る**。対象は人が選ぶので、条件を機械で固定する。
 *
 * ── 何を検査するか ────────────────────────────────────────────
 * 1. `setPublicCdnCache(` / `publicLiveJsonHeaders(` を呼ぶ `src/pages` 配下の
 *    ページ・API（.astro / .js / .mjs / .ts）が、
 *    `Astro.cookies` / `ak_session` / `gatePaidPage` / `verifyPlanAccess` /
 *    `requireAuth` / `AccessControl` / `SessionKeepAlive` / `credentials: 'include'`
 *    を**1つも使っていない**こと。
 * 2. `Netlify-CDN-Cache-Control` を **`src/lib/cdnCache.mjs` 以外で直接書いていない**こと
 *    （検査を迂回して個別に書かれると 1 の検査が意味を失う）。
 * 3. `netlify.toml` に `Netlify-CDN-Cache-Control` を書いていないこと。
 *    ⚠️ **netlify.toml の [[headers]] は SSR 応答に効かない**（2026-08-31 に deploy preview で実測。
 *    毎回 `cache-status: "Netlify Edge"; fwd=miss` のままだった）。効かない指定を残すと
 *    「キャッシュしているつもり」で判断を誤る。
 *
 * exit 0 … 安全  /  exit 1 … 条件違反（＝ CI を落とす）
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ASTRO_SITE = join(__dirname, '..');
const REPO_ROOT = join(ASTRO_SITE, '..');
const PAGES = join(ASTRO_SITE, 'src', 'pages');
const HELPER = join(ASTRO_SITE, 'src', 'lib', 'cdnCache.mjs');

/** 個人化の痕跡。1つでもあれば CDN キャッシュ禁止。 */
const PERSONALIZED = [
  'Astro.cookies',
  'ak_session',
  'gatePaidPage',
  'verifyPlanAccess',
  'requireAuth',
  'AccessControl',
  'SessionKeepAlive',
  "credentials: 'include'",
  // API ルート（2026-12-02 追加）: context.cookies / Cookie ヘッダの直読み
  'cookies.get',
  'cookies.has',
  "get('cookie')",
  'get("cookie")',
];

/** CDN に載せる helper の呼び出し（いずれかがあれば検査対象） */
const CACHE_CALLS = ['setPublicCdnCache(', 'publicLiveJsonHeaders('];
const SOURCE_EXTS = ['.astro', '.js', '.mjs', '.ts'];

let failed = false;
function fail(msg) {
  console.error(`❌ ${msg}`);
  failed = true;
}

function walk(dir, ext) {
  const exts = Array.isArray(ext) ? ext : [ext];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => name.endsWith(e)) && !/\.test\.m?[jt]s$/.test(name)) out.push(p);
  }
  return out;
}

// ── 1. helper を呼ぶページが個人化されていないか ──────────────────
const pages = existsSync(PAGES) ? walk(PAGES, SOURCE_EXTS) : [];
const cached = pages.filter((p) => {
  const src = readFileSync(p, 'utf-8');
  return CACHE_CALLS.some((c) => src.includes(c));
});

console.log(`🔍 CDN キャッシュを掛けているページ: ${cached.length} 件`);
if (cached.length === 0) {
  console.log('ℹ️  対象なし');
}
for (const f of cached) {
  const src = readFileSync(f, 'utf-8');
  const hits = PERSONALIZED.filter((k) => src.includes(k));
  const rel = relative(PAGES, f).replace(/\\/g, '/');
  if (hits.length) {
    fail(`${rel} は個人化されているので CDN キャッシュ禁止 → ${hits.join(', ')}`);
    continue;
  }
  // 1b. ページが読むクエリは、すべてキャッシュの鍵（Netlify-Vary の query）に入れる（2026-12-02）。
  //     入れ忘れると ?date=A の応答が ?date=B にも返る。
  const read = [...src.matchAll(/searchParams\.get\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  const declared = [...src.matchAll(/query:\s*\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]));
  const missing = [...new Set(read.filter((q) => !declared.includes(q)))];
  if (/searchParams\.(getAll|entries|keys|values|forEach|toString)\b|Astro\.url\.search\b|url\.search\b/.test(src)) {
    fail(`${rel} がクエリを名前を決めずに読んでいる。CDN キャッシュの鍵を決められないので、名前を決めて searchParams.get('x') と query: ['x'] で読むこと`);
  } else if (missing.length) {
    fail(`${rel} が読むクエリ ${missing.join(', ')} を setPublicCdnCache の query に入れていない（別のクエリの応答を返し得る）`);
  } else {
    console.log(`✅ ${rel}${read.length ? `（query: ${[...new Set(read)].join(', ')}）` : ''}`);
  }
}

// ── 2. helper を経由しない直書きを禁止 ────────────────────────────
// 2026-12-02: .js / .ts も対象に（/api/free-board/live.json.js が直書きしていて検査を素通りしていた）
const sources = walk(join(ASTRO_SITE, 'src'), SOURCE_EXTS);
for (const f of sources) {
  if (f === HELPER) continue;
  if (readFileSync(f, 'utf-8').includes('Netlify-CDN-Cache-Control')) {
    fail(
      `${relative(ASTRO_SITE, f)} が Netlify-CDN-Cache-Control を直接書いている。` +
        ` src/lib/cdnCache.mjs の setPublicCdnCache() を使うこと（検査を迂回させない）`
    );
  }
}

// ── 3. netlify.toml に書かない（SSR 応答に効かないため）──────────
const tomlPath = join(REPO_ROOT, 'netlify.toml');
if (existsSync(tomlPath)) {
  const toml = readFileSync(tomlPath, 'utf-8')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  if (/Netlify-CDN-Cache-Control\s*=/.test(toml)) {
    fail(
      'netlify.toml に Netlify-CDN-Cache-Control がある。[[headers]] は SSR 応答に効かないため' +
        '（2026-08-31 実測）、ページ側の setPublicCdnCache() を使うこと'
    );
  }
}

// ── 4. 全エッジ共有（durable）を外さない ────────────────────────
// 無いとエッジ拠点ごとに SSR Function が起動し、Functions 無料枠 125,000/月 を超えて
// 請求に $25 が乗る（2026-08・09 に発生。2026-10-01 に durable を追加して対策）。
const helper = await import(pathToFileURL(HELPER).href);
const isDurable = (v) => /(^|,\s*)durable(\s*,|$)/.test(String(v || ''));
const { PUBLIC_CDN_CACHE } = helper;
if (!isDurable(PUBLIC_CDN_CACHE)) {
  fail(`PUBLIC_CDN_CACHE に durable が無い（"${PUBLIC_CDN_CACHE}"）。拠点ごとに Function が起動し請求が増える`);
} else {
  console.log('✅ PUBLIC_CDN_CACHE は durable（全エッジで共有）');
}
// 実際に付ける値（日中・0 時直前）も durable（JST 12:00 / 23:30 の値で確かめる）
for (const at of ['2026-12-02T12:00:00+09:00', '2026-12-02T23:30:00+09:00']) {
  const t = Date.parse(at);
  for (const [name, v] of [
    ['setPublicCdnCache', helper.cdnCacheWithinJstDay(t, helper.PUBLIC_PAGE_CACHE)],
    ['publicLiveJsonHeaders', helper.publicLiveJsonHeaders(t)['Netlify-CDN-Cache-Control']],
    ['publicLiveJsonHeaders(final)', helper.publicLiveJsonHeaders(t, { final: true })['Netlify-CDN-Cache-Control']],
  ]) {
    if (!isDurable(v)) fail(`${name} の値に durable が無い（${at}: "${v}"）`);
  }
}
console.log('✅ setPublicCdnCache / publicLiveJsonHeaders の値は durable');

if (failed) {
  console.error('\n❌ CDN キャッシュの安全条件を満たしていない');
  process.exit(1);
}
console.log('\n✅ CDN キャッシュはすべて非個人化ページのみ・helper 経由');
