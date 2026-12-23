/**
 * 新規の月払いの全面停止（2026-10-11 MK 確定）を固定する。
 * - 月払いは Stripe が復旧しても自動で再開しない（コードの MONTHLY_SALES_OPEN だけが決める・env では開かない）
 * - サーバー側（stripe-create-checkout）が何にも触れずに 410 で拒否する＝URL 直打ち・直 POST で迂回できない
 * - /pricing/ に月額の申込ボタン・Checkout 呼び出しが無い。販売導線は銀行振込の年払い・買い切りだけ
 * - 月額を案内する更新リマインドは月払いが閉じている間は実送信しない
 * - 銀行振込の月払いは引き続き拒否され、案内は年払い・買い切りへ向く
 * - 既存の月額契約者の反映（Webhook）・退会は従来どおり動く（止めない）
 *
 * MK 2026-12-07: 7/31 版へ回帰（commit 236d7e72）。銀行振込の Premium 月払い ¥18,000・Light ¥4,980 は受け付ける。
 *   /pricing/ の 1 件は 7/31 版の画面（カードの月額枠なし・全プラン銀行振込・Premium 月払いのカードは 7/31 版どおり非表示）へ、
 *   銀行振込の 1 件は「受け付ける」へ書き換えた。Stripe 月額の停止（410）・リマインド・既存契約者の検査は変えていない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MONTHLY_SALES_OPEN } from './stripePlans.js';
import { decideBankProductAvailability } from '../payments/discontinuedBankProducts.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('月払いは閉じている（MK の次回明示決定まで）。env や Stripe の状態では開かない', () => {
  assert.equal(MONTHLY_SALES_OPEN, false);
  const src = stripComments(read('./stripePlans.js'));
  assert.match(src, /export const MONTHLY_SALES_OPEN = false;/);
  assert.equal(/MONTHLY_SALES_OPEN\s*=(?!\s*false;)/.test(src), false, 'env 等で切り替えている');
});

test('stripe-create-checkout: 何にも触れる前に 410 monthly_sales_ended（直 POST でも迂回できない）', () => {
  const code = stripComments(read('../../../netlify/functions/stripe-create-checkout.js'));
  const gate = code.indexOf("if (!MONTHLY_SALES_OPEN) return json(410, headers, { error: 'monthly_sales_ended' });");
  assert.ok(gate > 0, '月払い停止のゲートが無い');
  for (const later of ['JSON.parse(event.body', 'getStripe(env)', 'checkStripeLiveSales(env)', 'readSessionRecordId(', 'await airtableGet(', 'stripe.checkout.sessions.create(']) {
    const at = code.indexOf(later);
    assert.ok(at > gate, `${later} が月払い停止のゲートより前にある`);
  }
});

test('/pricing/: Stripe 月額は無い。カードは Light だけ（MKD-0198）・ほかは銀行振込（Premium 月払いのカードは 7/31 版どおり非表示）', () => {
  const page = read('../../pages/pricing.astro');
  const code = page.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/data-checkout=/.test(code), false);
  assert.equal(/stripe-create-checkout/.test(code), false);
  assert.equal(/paypal-create-subscription|paddle-create-checkout|paypal-create-order/.test(code), false, '決済会社ごとの入口を直接呼ばない（共通入口だけ）');
  const cards = code.slice(code.indexOf('<div class="plans-container'), code.indexOf('<!-- FAQ -->'));
  assert.ok(cards.length > 0);
  assert.match(cards, /openBankModal\('Premium Annual', 49800, 'annual'\)/);
  assert.match(cards, /openBankModal\('Premium Annual - Campaign', 44820, 'annual'\)/);
  assert.deepEqual([...cards.matchAll(/data-monthly="([^"]+)"/g)].map((m) => m[1]), ['light']);
  assert.match(cards, /openBankModal\('Premium Lifetime', 78000, 'lifetime'\)/);
  // Premium 月払い ¥18,000 のカードは 7/31 版どおり {false && (...)} の中（画面に出さない・申込はサーバーが受け付ける）
  const hidden = cards.slice(cards.indexOf('{false && ('), cards.indexOf(')}', cards.indexOf('{false && (')));
  assert.match(hidden, /openBankModal\('Premium Monthly', 18000, 'monthly'\)/);
  assert.equal(cards.split("openBankModal('Premium Monthly'").length - 1, 1, 'Premium 月払いの申込ボタンが非表示の枠の外にもある');
});

test('月額を案内する他ページの CTA も無い（dashboard の購入モーダル・premium-upgrade・spring-campaign・Preview）', () => {
  const dash = read('../../pages/dashboard.astro');
  assert.equal(/Premium 月額|¥4,980\/月）へ変更|💳 料金ページで申し込む/.test(dash), false);
  assert.equal(/¥4,980|¥2,980|Premium 月額|月額（カード）/.test(read('../../pages/premium-upgrade.astro')), false);
  assert.equal(/月額プラン<\/div>/.test(read('../../pages/spring-campaign.astro')), false);
  assert.equal(/月額のまま|月額料金だけで/.test(read('../../components/acquisition/PremiumRaceBoard.astro')), false);
});

test('月額を案内する更新リマインドは、月額の申込経路が開いていない間は実送信しない（Stripe の月払いは閉じたまま・判定は monthlySalesChannel）', () => {
  for (const f of ['cron-premium-renewal-reminder.js', 'cron-light-renewal-reminder.js']) {
    const code = stripComments(read(`../../../netlify/functions/${f}`));
    assert.match(code, /const sales = await resolveMonthlySalesChannel\(process\.env\);/, f);
    assert.match(code, /gateModeOnStripeSales\(resolveMode\(process\.env\), sales\)/, f);
  }
  // Stripe の月払いは経路判定の中でも MONTHLY_SALES_OPEN が false の間は見ない（復旧しても再開しない）
  assert.match(read('./monthlySalesChannel.js'), /if \(stripeMonthlyOpen === true\) \{/);
});

test('銀行振込の Premium 月払い ¥18,000・Light ¥4,980 は 7/31 版どおり受け付ける（MK 2026-12-07・236d7e72）', () => {
  for (const [planName, planType, fields] of [['Premium', 'monthly', null], ['Light', 'monthly', {}], ['Light', 'monthly', null], ['Premium', 'annual', null], ['Premium', 'lifetime', null]]) {
    assert.deepEqual(decideBankProductAvailability({ planName, planType, fields }), { ok: true }, `${planName} ${planType}`);
  }
});

test('既存の月額契約者の反映・退会は止めない（Webhook / 退会 / 決済完了画面に月払い停止を入れない）', () => {
  for (const f of ['stripe-webhook.js', 'stripe-withdraw.js', 'stripe-checkout-complete.js', 'stripe-portal.js']) {
    assert.equal(/MONTHLY_SALES_OPEN/.test(read(`../../../netlify/functions/${f}`)), false, f);
  }
});
