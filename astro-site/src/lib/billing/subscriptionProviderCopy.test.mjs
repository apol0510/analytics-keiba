// 料金ページの決済会社別の説明（2026-11-02 MK 確定 Paddle 一本化）。切替前（PayPal）の掲載文を 1 文字も変えない
// MK 2026-12-07: 7/31 版へ回帰。7/31 版の /pricing/ は銀行振込だけで決済会社の説明（providerCopy）を使わないため、
//   料金ページの 2 件を「自動更新・決済会社名・退会方法を出さず、銀行振込の料金と期間だけを出す」形に書き換えた（単一源の行の検査は不変）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SUBSCRIPTION_PROVIDER_COPY, subscriptionProviderCopy } from './subscriptionProviderCopy.js';
import { ACTIVE_SUBSCRIPTION_PROVIDER } from './cardSales.js';

const page = readFileSync(fileURLToPath(new URL('../../pages/pricing.astro', import.meta.url)), 'utf8');

test('PayPal の行は 2026-11-02 までの掲載文と同一', () => {
  const p = SUBSCRIPTION_PROVIDER_COPY.paypal;
  assert.equal(p.label, 'PayPal');
  assert.equal(p.annualTitle, 'カード（PayPal）の年払いは自動更新です。');
  assert.equal(p.flowStep2, '決済画面（PayPal）でお支払いを承認');
});

test('Paddle の行: PayPal の操作を案内しない', () => {
  const p = SUBSCRIPTION_PROVIDER_COPY.paddle;
  assert.equal(p.label, 'Paddle');
  for (const v of Object.values(p)) assert.doesNotMatch(v, /PayPal/);
});

// 2026-11-02 MK 確定: 料金ページで退会・解約の方法を販売の訴求として出さない（決済会社のメール・アカウントでの解約、支払い済み期間までの利用）
test('どの決済会社の行も退会・解約の方法を持たない', () => {
  for (const [k, row] of Object.entries(SUBSCRIPTION_PROVIDER_COPY)) {
    assert.equal('annualStop' in row, false, k);
    for (const v of Object.values(row)) assert.doesNotMatch(v, /解約|退会|停止|支払い済み|確認メール/, k);
  }
});

test('料金ページ（FAQ より前）に退会・解約の方法や支払い済み期間までの利用を出さない', () => {
  const visible = page.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  const beforeFaq = visible.slice(0, visible.indexOf('class="faq-section"'));
  assert.ok(beforeFaq.length > 1000);
  assert.doesNotMatch(beforeFaq, /annualStop|確認メール[^。]*解約|支払い済み[^。]*(終わる|まで)|「退会する」でも止められます/);
  // 7/31 版: 銀行振込だけ（自動更新・継続課金なし）。購入時の料金と期間は出し続ける
  assert.doesNotMatch(beforeFaq, /自動的に更新|自動更新|継続課金/);
  for (const re of [/¥49,800<\/span>\s*<span class="price-period">\/年/, /¥44,820<\/span>\s*<span class="price-period">\/年/, /¥4,980<\/span>\s*<span class="price-period">\/30日/]) {
    assert.match(beforeFaq, re);
  }
});

test('単一源は ACTIVE の行を返す・7/31 版の料金ページは決済会社名を直書きしない（説明の行も使わない）', () => {
  assert.equal(subscriptionProviderCopy(), SUBSCRIPTION_PROVIDER_COPY[ACTIVE_SUBSCRIPTION_PROVIDER]);
  assert.doesNotMatch(page, /providerCopy/);
  const visible = page.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const name of Object.values(SUBSCRIPTION_PROVIDER_COPY).map((r) => r.label)) {
    assert.doesNotMatch(visible, new RegExp(name), `画面に出る文に ${name} を直書きしない`);
  }
});
