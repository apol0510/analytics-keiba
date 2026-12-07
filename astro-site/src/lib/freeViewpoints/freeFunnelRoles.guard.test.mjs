/**
 * freeFunnelRoles.guard.test.mjs — 無料導線のページ役割（2026-09-27 MK 確定 / docs/spec.md 冒頭）。
 *
 *   /free/            = 無料予想本体・無料会員獲得の主入口（流入 → /free/ → /free-signup/）
 *   /free-prediction/ = 有料版プレビュー（主目的は有料転換。無料登録 CTA で有料 CTA と競合させない）
 *
 * 過去（8/20 以前）の「/free-prediction/ = 無料予想」と混同した変更を検知する。
 *
 * MK 2026-12-07: 7/31 版へ回帰。7/31 版は「/free-prediction/{jra,nankan}/ = 無料予想の本体・無料登録の入口
 *   （全頭は無料登録・買い目は有料）」で、/free/ は 7/31 版の無料予想へ 301。ページ役割の 2 件をこの形に書き換えた
 *   （GA4・spec の記述の検査は今のまま）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf-8');
const board = read('src/components/RaceViewpointsBoard.astro');
const markup = board.slice(board.indexOf('<section class="rvb">'), board.indexOf('<script is:inline>'));

test('7/31 版: /free/ は /free-prediction/ の同じ会場へ 301（無料登録の入口は 7/31 版の無料予想が持つ）', () => {
  for (const c of ['jra', 'nankan']) {
    assert.ok(read(`src/pages/free/${c}.astro`).includes(`return Astro.redirect('/free-prediction/${c}/' + Astro.url.search, 301);`),
      `/free/${c}/ が 7/31 版の無料予想へ 301 していない`);
  }
  // 見どころボードの部品は残す（7/31 版の画面では使わない）。部品の登録入口の形は今のまま
  // レースを開かなくても辿れる登録入口がある（アコーディオンの外・一覧の後に 1 つ / 2026-09-27 #600）
  const box = markup.indexOf('class="rvb-signupbox"');
  assert.ok(box > -1, '登録入口が無い');
  assert.match(markup.slice(box, box + 900), /href="\/free-signup\/"/);
});

test('7/31 版: /free-prediction/ は無料予想の本体（全頭は無料登録・買い目は有料の 2 つの導線を分けて持つ）', () => {
  for (const c of ['jra', 'nankan']) {
    const src = read(`src/pages/free-prediction/${c}.astro`);
    assert.ok(src.includes('href="/pricing/"'), `${c}: 有料導線が無い`);
    // 無料登録で解放するのは全頭だけ（買い目は有料）
    const free = src.slice(src.indexOf('<div class="locked-content locked-free">'), src.indexOf('<div class="locked-content locked-paid">'));
    assert.ok(free.includes('href="/free-signup/"') && free.includes('出走全頭をフル解放'), `${c}: 無料登録の入口が全頭解放の枠に無い`);
    assert.equal(free.includes('/pricing/'), false, `${c}: 無料登録の枠に有料導線が混ざっている`);
    const paid = src.slice(src.indexOf('<div class="locked-content locked-paid">'));
    assert.ok(paid.slice(0, 900).includes('href="/pricing/"') && !paid.slice(0, 900).includes('/free-signup/'), `${c}: 買い目の枠が有料導線だけになっていない`);
  }
});

test('GA4 の段: 無料予想は /free/ だけ。/free-prediction/ は有料版プレビューとして別の段', () => {
  const ga4 = read('docs/GA4_CONVERSION_FUNNEL.md');
  assert.equal(ga4.includes('^/free(-prediction)?/'), false, '/free/ と /free-prediction/ を 1 段に数えている');
  assert.ok(ga4.includes('Page path が `^/free/`'), '無料予想の段が /free/ になっていない');
  assert.ok(ga4.includes('有料版プレビュー 到達'), '有料版プレビューの段が無い');
});

test('役割の正本が spec にある', () => {
  const spec = read('../docs/spec.md');
  assert.ok(spec.includes('# 無料導線のページ役割と現在のファネル'), '役割の正本が無い');
  assert.ok(/\/free\/\{jra,nankan\}`\*\* \| \*\*無料予想の本体\*\*/.test(spec), '/free/ の役割が無い');
  assert.ok(spec.includes('**`/free-prediction/` → 無料登録 を主要ファネルとして扱わない。**'));
});
