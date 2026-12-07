/**
 * accessControlMemberDenied.guard.test.mjs — ログイン済みの会員に「会員登録が必要です」「ログイン」を出さない
 *
 * ## 2026-12-07 顧客視点の最終検査（復元仕様 §8.1 例外 9）
 *
 * - 7/31 版の拒否画面は、ログイン済みの会員にも「会員登録が必要です」「ログイン」を出していた。
 * - 三連複のページは、三連複を買える Premium 会員を、三連複の無い料金ページへ送っていた（行き止まり）。
 *   → マイページの「三連複を追加」（/dashboard/#add-sanrenpuku で購入の画面が開く）へ送る。
 * - ゲストの表示（7/31 版の文言・料金プランを見る / ログイン）は変えない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url).pathname, 'utf8');
const ac = read('../../components/AccessControl.astro');
const dash = read('../../pages/dashboard.astro');

test('ゲスト向けは 7/31 版のまま（会員登録が必要です・料金プランを見る・ログイン）', () => {
  assert.match(ac, /'このコンテンツをご覧いただくには会員登録が必要です'/);
  assert.match(ac, /'料金プランを見る'/);
  assert.match(ac, /\{!deniedSignedIn && <a href="\/login\/" class="upgrade-btn secondary denied-login">ログイン<\/a>\}/);
  assert.match(ac, /'より詳細な予想をご覧いただくには、会員登録とプランのアップグレードが必要です。'/);
});

test('ログイン済みの会員: サーバー描画の時点でログイン・会員登録の案内を出さない', () => {
  assert.match(ac, /\{deniedSignedIn \? memberTitle : 'このコンテンツをご覧いただくには会員登録が必要です'\}/);
  assert.match(ac, /\{deniedSignedIn \? 'プランをアップグレード' : '料金プランを見る'\}/);
});

test('ログイン済みの会員: クライアントの拒否も showMemberDenied（ログインのボタンを外す）を通る', () => {
  const calls = ac.match(/showMemberDenied\(accessDenied, requiredPlan, plan\)/g) || [];
  assert.ok(calls.length >= 3, 'サーバー拒否（有料の権利なし・無料会員）とクライアント拒否');
  // 無料会員・期限切れ・退会（サーバーのセッションなし・この端末ではログイン済み）も会員向けの案内。セッション切れの有料会員は 7/31 版（ログイン）のまま
  assert.match(ac, /if \(user && displayEffectivePlan\(plan\) === 'Free'\) showMemberDenied\(accessDenied, requiredPlan, plan\);/);
  assert.match(ac, /if \(login\) login\.remove\(\);/);
  assert.doesNotMatch(ac, /以上のプランが必要です/);
});

test('三連複のページ: Premium（馬単）会員はマイページの「三連複を追加」へ。それ以外は料金ページ', () => {
  assert.match(ac, /requiredPlan === 'Premium Sanrenpuku' && \(effective === 'Premium' \|\| effective === 'Premium Predictions'\)/);
  assert.match(ac, /primary\.setAttribute\('href', '\/dashboard\/#add-sanrenpuku'\)/);
  assert.match(ac, /primary\.setAttribute\('href', '\/pricing\/'\)/);
  // マイページ側: 三連複を買える会員のときだけ、ハッシュで購入の画面を開く
  const i = dash.indexOf("location.hash === '#add-sanrenpuku'");
  assert.ok(i > 0, 'マイページがハッシュを受けていない');
  const before = dash.slice(Math.max(0, i - 600), i);
  assert.match(before, /getClientView\(\)\.showPurchaseCta/, '購入資格の分岐の内側で開く');
});
