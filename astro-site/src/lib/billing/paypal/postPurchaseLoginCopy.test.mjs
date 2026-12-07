/**
 * 決済後のログイン案内（2026-11-02 MK 確定）: 利用開始メールは送らない（2026-10-22 仕様）ので、
 * カード（PayPal 定期課金）経路の文言で「決済するとログインリンクが自動で届く」と読める表現を出さない。
 * ログイン画面で入力したときに届くマジックリンク（認証）は従来どおり。
 *
 * MK 2026-12-07: 7/31 版へ回帰。7/31 版の /pricing/ はカード申込（メール入力欄・カードの FAQ）を持たないため、
 *   料金ページの 1 件を「カードの決済でログインリンクが自動送信されると書かない・案内は銀行振込の入金確認後」へ書き換えた。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SUBSCRIPTION_RETURN_GUEST as g } from './subscriptionReturnCopy.js';

const pricing = readFileSync(fileURLToPath(new URL('../../../pages/pricing.astro', import.meta.url)), 'utf8');

// 自動送信を約束していた旧表現（2026-11-02 まで）
const AUTO_SEND = [/ログインリンクをこのアドレスへお送りします/, /ログインはメールでお送りするリンクから/];

test('料金ページ（7/31 版）はカードの決済でログインリンクが自動送信されると書かない・ログインの案内は銀行振込の入金確認後', () => {
  for (const re of AUTO_SEND) assert.doesNotMatch(pricing, re);
  assert.doesNotMatch(pricing, /決済後にメールは自動では届きません/);
  // カード申込のメール入力欄・カードの FAQ は持たない
  assert.doesNotMatch(pricing, /Premium の利用画面へ自動でご案内します|お申し込み後は、このメールアドレスでログインして/);
  // 7/31 版の FAQ: ログイン情報は銀行振込の入金確認の後にメールで届く（入金確認のメール・send-payment-confirmation-auto）
  assert.match(pricing, /振込後、入金確認取れ次第、即時にログイン情報をメールでお送りいたします。/);
  assert.match(pricing, /③入金確認後、ログイン情報をメールでお送りします。/);
});

test('決済完了（未ログイン）の戻り先は、メールが自動では届かないことと入力の手順を出す', () => {
  assert.match(g.activeNext, /メールは自動では届きません/);
  assert.match(g.activeNext, /ログイン画面でお申し込みのメールアドレスを入力/);
  for (const t of [g.activeNext, g.loginRequired.text, g.timeoutText]) {
    for (const re of AUTO_SEND) assert.doesNotMatch(t, re);
    assert.doesNotMatch(t, /(お送りしました|送信しました)/);
  }
});
