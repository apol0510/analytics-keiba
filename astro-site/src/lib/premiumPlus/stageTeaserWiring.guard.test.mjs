/**
 * stageTeaserWiring.guard.test.mjs — 三連複ページの導線コンポーネントの構造 guard
 *
 * `PremiumPlusStageTeaser.astro` の `<script is:inline>` は
 * **未ログイン者の HTML にもそのまま載る**。ここに Premium Plus の文言を書くと、
 * ソースを見るだけで商品の存在・停止理由・クーポンの条件が読めてしまう。
 *
 * 固定すること:
 *   - 停止中は `preventDefault()` で**遷移させない**（押す前は普通の導線に見える）
 *   - 停止判定は**サーバー**（`data.paused`）。クライアントで組み立てない
 *   - 案内・クーポンの文言を 1 文字もクライアントへ書かない
 *   - 受け取れたかは**サーバーの応答**で決める（押した瞬間に「取得済み」と言わない）
 *
 * MK 2026-12-07: 7/31 版へ回帰。7/31 版の枠は導線（商品ページへのリンク）だけで、停止中のご案内とクーポンは
 * 商品ページの SSR（renderPauseNoticeHtml）が出す。枠で遷移を止める・クーポンを受け取る形を求める部分を、
 * 「枠は文言をサーバーから読み・商品ページへ進むだけ・停止中の案内は商品ページのサーバー判定」に書き換えた。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = readFileSync(
  fileURLToPath(new URL('../../components/PremiumPlusStageTeaser.astro', import.meta.url)),
  'utf8',
);
const SCRIPT = SRC.slice(SRC.indexOf('<script is:inline>'));

test('7/31 版: 停止中のご案内は商品ページ側（サーバー）で出す（枠は導線だけ）', () => {
  // 7/31 版の枠は押すと商品ページへ進み、停止中の受付休止ページは商品ページの SSR が出す。
  assert.doesNotMatch(SCRIPT, /preventDefault\(\)/, '枠で遷移を止めている（7/31 版は商品ページで案内する）');
  assert.match(SCRIPT, /link\.href = data\.productHref/, '行き先をサーバーの値で決めていない');
  const page = readFileSync(fileURLToPath(new URL('../../pages/premium-plus-v2.astro', import.meta.url)), 'utf8');
  assert.match(page, /ppUpsell\.pauseNotice\?\.showPauseNotice === true/, '商品ページが停止中の判定をサーバーで持っていない');
  assert.match(page, /renderPauseNoticeHtml\(/, '商品ページで停止中のご案内を出していない');
});

test('押す前の見た目は通常の導線のまま（7/31 版: 停止中もラベル・見た目を変えない）', () => {
  const link = SCRIPT.indexOf("link.className = 'pp-stage-link'");
  assert.ok(link > 0, '導線リンクが無い');
  assert.doesNotMatch(SCRIPT, /paused/, '停止中だけ見た目・ラベルを変えている');
  // 導線は商品ページ URL がサーバーから来たときだけ（PHASE 2 は出さない）
  assert.match(SCRIPT, /if \(data\.productHref\) \{/);
});

test('文言をクライアントへ書かない（未ログイン者の HTML に載る）', () => {
  const BANNED = [
    '殺到', 'クーポン', 'Premium Plus', 'プレミアム', '割引', '円OFF', '68,000', '58,000',
    '受け取', '優待', '販売', '停止',
  ];
  for (const w of BANNED) {
    assert.ok(!SCRIPT.includes(w), `inline script に「${w}」が書かれている`);
  }
});

test('文言はすべてサーバー由来の値から読む（7/31 版: teaser.title / teaser.body）', () => {
  for (const k of ['data.teaser.title', 'data.teaser.body']) {
    assert.ok(SCRIPT.includes(k), `${k} を使っていない`);
  }
  // textContent だけを使う（innerHTML でサーバー文字列を注入しない）
  assert.doesNotMatch(SCRIPT, /innerHTML/, 'innerHTML を使っている');
});

test('表示するかはサーバーの応答だけで決める（7/31 版: クーポンの受け取りは枠に置かない）', () => {
  assert.match(SCRIPT, /fetch\('\/api\/premium-plus-stage\.json', \{ credentials: 'same-origin' \}\)/);
  assert.match(SCRIPT, /if \(!res\.ok\) return;/, '404（非会員）でも枠を出している');
  assert.match(SCRIPT, /if \(!data \|\| !data\.teaser\) return;/, 'サーバーが teaser を返さないのに枠を出している');
  assert.doesNotMatch(SCRIPT, /premium-plus-coupon/, '枠からクーポンを取得している');
  assert.doesNotMatch(SCRIPT, /method: 'POST'/, '枠から書き込みをしている');
});

test('この枠から購入・課金を起こさない', () => {
  for (const w of ['stripe', 'checkout', 'order', 'payment', 'confirm-bank']) {
    assert.ok(!SCRIPT.toLowerCase().includes(w), `inline script が ${w} に触れている`);
  }
});
