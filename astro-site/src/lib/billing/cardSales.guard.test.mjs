/**
 * カード決済（決済会社共通）の販売停止と月払い停止を固定する guard。
 * 2026-10-11 MK 確定: 直近は銀行振込のみ。Paddle（第一）・PayPal（第二）は Sandbox だけ（fincode は 2026-10-15 に削除）。
 * 本番受付は各社が取扱商品を承認したあと、MK の明示決定で cardSales.js を変える PR だけ。
 *
 * MK 2026-12-07: 7/31 版へ回帰。料金ページの 2 件（月額ボタン・クレジット決済の枠）を、7/31 版の
 *   「カードの入口が無く、全プランが銀行振込のモーダルへ進む」画面を期待する形に書き換えた。
 *   販売停止の定数・定期課金の層・権限・計測の検査は変えていない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CARD_SALES_OPEN, resolveCardMode, PRODUCTION_ORIGIN, SUBSCRIPTION_SALES_OPEN, ACTIVE_SUBSCRIPTION_PROVIDER } from './cardSales.js';
import { CARD_PRODUCTS } from './cardOneTime.js';
import { MONTHLY_SALES_OPEN } from './stripePlans.js';
import { subscriptionProviderCopy } from './subscriptionProviderCopy.js';
/** 料金ページの決済会社別の説明（{providerCopy.x}）を受付先（ACTIVE）の値で展開する（2026-11-02・subscriptionProviderCopy.js）*/
const expandProviderCopy = (src) => src.replace(/\{providerCopy\.(\w+)\}/g, (_, k) => subscriptionProviderCopy()[k]);

const root = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const read = (p) => readFileSync(root(p), 'utf8');

test('全決済会社の本番受付は閉じている（コード定数・env では開かない）', () => {
  assert.deepEqual({ ...CARD_SALES_OPEN }, { paddle: false, paypal: false });
  assert.ok(Object.isFrozen(CARD_SALES_OPEN));
  const src = read('src/lib/billing/cardSales.js');
  assert.equal(/process\.env|import\.meta\.env/.test(src), false, '販売可否を env から読まない');
  for (const p of ['paddle', 'paypal']) {
    assert.equal(resolveCardMode({ provider: p, keyMode: 'live', origin: PRODUCTION_ORIGIN }).reason, 'card_sales_not_open', p);
    assert.equal(resolveCardMode({ provider: p, keyMode: 'test', origin: PRODUCTION_ORIGIN }).reason, 'test_key_on_production', p);
  }
});

test('一回払いの層は定期課金を持たない。定期課金は専用の層（PayPal 2026-10-15・Paddle 2026-11-02 MK 確定）・Stripe の新規月払いは閉じたまま', () => {
  assert.equal(MONTHLY_SALES_OPEN, false, 'Stripe の新規月払いは閉じたまま');
  assert.deepEqual(CARD_PRODUCTS.map((p) => p.planType).sort(), ['Annual', 'Annual', 'Lifetime']);
  const libs = ['paddle/paddleCore.js', 'paddle/paddleServer.js', 'paypal/paypalCore.js', 'paypal/paypalServer.js']
    .map((f) => read(`src/lib/billing/${f}`)).join('\n');
  assert.equal(/billing_cycle|\/v1\/billing\/|\/subscriptions/.test(libs), false, '一回払いの層・Paddle は定期課金 API を使わない');
  assert.match(read('src/lib/billing/paypal/paypalSubscriptionServer.js'), /\/v1\/billing\/subscriptions/);
  // Paddle の定期課金は専用の層（paddleSubscriptionCore / paddleSubscriptionServer）と API クライアント（paddleApi）だけ
  assert.match(read('src/lib/billing/paddle/paddleSubscriptionCore.js'), /billing_cycle/);
  assert.match(read('src/lib/billing/paddle/paddleApi.js'), /\/subscriptions\//);
  // 新規の受付は 1 社だけ。切替（ACTIVE_SUBSCRIPTION_PROVIDER と SUBSCRIPTION_SALES_OPEN）は PR でだけ行う
  const open = Object.entries(SUBSCRIPTION_SALES_OPEN).filter(([, v]) => v === true).map(([k]) => k);
  assert.deepEqual(open, [ACTIVE_SUBSCRIPTION_PROVIDER], '新規の定期課金を受ける決済会社は ACTIVE_SUBSCRIPTION_PROVIDER の 1 社だけ');
  assert.ok(['paypal', 'paddle'].includes(ACTIVE_SUBSCRIPTION_PROVIDER));
});

test('会員権限の書き換えは共通層（entitlementLedger）だけ: アダプタは Airtable を直接 PATCH しない', () => {
  for (const f of ['paddle/paddleServer.js', 'paypal/paypalServer.js']) {
    const s = read(`src/lib/billing/${f}`);
    assert.equal(/\.patch\(/.test(s), false, `${f} は at.patch を呼ばない`);
    assert.match(s, /from '\.\.\/entitlementLedger\.js'/, f);
  }
});

test('カード決済の Function はすべて Airtable 計測を入れ、ログにメール・鍵を出さない', () => {
  const dir = root('netlify/functions');
  const files = readdirSync(dir).filter((f) => /^(paddle-|paypal-(create-order|capture|order-webhook)|card-order-status)/.test(f));
  assert.ok(files.length >= 6, files.join(','));
  for (const f of files) {
    const s = readFileSync(`${dir}/${f}`, 'utf8');
    assert.match(s, /installAirtableCallMeter\(\{ source: '/, f);
    assert.equal(/console\.(log|error)\([^)]*(Email|email|_SECRET|_API_KEY)/.test(s), false, f);
  }
});

test('fincode は使わない（2026-10-15 MK 決定）: コード・Function・設定に残さない', () => {
  assert.equal(Object.keys(CARD_SALES_OPEN).includes('fincode'), false);
  assert.equal(readdirSync(root('netlify/functions')).some((f) => /fincode/i.test(f)), false);
  assert.equal(readdirSync(root('src/lib/billing')).some((f) => /fincode/i.test(f)), false);
  for (const f of ['src/lib/billing/cardCheckout.js', 'src/lib/billing/entitlementLedger.js', 'src/lib/billing/cardE2E.js', 'netlify/functions/card-order-status.js', 'src/pages/checkout/card-complete.astro']) {
    assert.equal(/fincode/i.test(read(f)), false, f);
  }
});

// MK 2026-12-23（MKD-0198）: Light ¥4,980 だけクレジットカード。ほかのプランは MK 2026-12-07 の 7/31 版どおり銀行振込。
// MK 2026-12-07: 7/31 版へ回帰。7/31 版の /pricing/ はカード決済の枠を持たず、全プランが銀行振込のモーダルへ進む。
//   下の 2 件は「カードの月額ボタンの反応・枠の文言」から「カードの入口が無く、銀行振込のボタンが押した場で反応する」へ書き換えた。
test('料金ページ: カードのボタンは Light だけ・ほかのプランのボタンは押した場で銀行振込のモーダルを開く', () => {
  const s = read('src/pages/pricing.astro');
  const code = s.replace(/<!--[\s\S]*?-->/g, '');
  assert.deepEqual([...code.matchAll(/data-(?:monthly|subscription)="([^"]+)"/g)].map((m) => m[1]), ['light'], 'カードの入口は Light だけ');
  assert.match(code, /if \(card\) card\.appendChild\(msg\);/, '結果は押したカードの中に出す');
  const buttons = [...code.matchAll(/<button class="plan-button[^"]*"[^>]*onclick="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(buttons.length >= 3, `プランのボタンを読み取れない（${buttons.length} 件）`);
  for (const b of buttons) assert.match(b, /^openBankModal\('[^']+', \d+, '(monthly|annual|lifetime)'\)$/, b);
  // モーダルはインライン script の global 関数（onclick から呼べる）で、金額欄と送信値を同じ引数から作る
  const inline = s.slice(s.indexOf('<script is:inline>'));
  assert.match(inline, /function openBankModal\(planName, amount, planType = 'monthly'\)/);
  assert.match(inline, /document\.getElementById\('transferAmount'\)\.value = amount;/);
  assert.match(inline, /document\.getElementById\('bankModal'\)\.classList\.add\('active'\)/);
});

test('料金ページ: 決済会社名・自動更新の訴求語を出さない・支払い方法は Light がカード、年払いが銀行振込と案内する', () => {
  const s = read('src/pages/pricing.astro');
  const visible = s.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  assert.equal(s.includes('<section class="monthly-section"'), false, 'カード決済の枠が残っている');
  for (const w of ['月額で始める', '毎月自動更新', 'PayPal', 'Paddle', '決済代行']) {
    assert.ok(!visible.includes(w), `料金ページに「${w}」が出ている`);
  }
  assert.match(visible, /<strong>Light<\/strong> はクレジットカードでお申し込みいただけます。/);
  assert.match(visible, /<strong>プレミアム年払い<\/strong>は銀行振込です。/);
  assert.doesNotMatch(visible, /銀行振込のみ対応/);
});
