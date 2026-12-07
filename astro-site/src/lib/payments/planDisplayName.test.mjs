/**
 * planDisplayName.test.mjs — お客様向けメールのプラン名は料金ページと同じ日本語（2026-12-07 例外 9）
 *
 * 受付メール・確定のお願い・入金確認メールに `Premium Annual` / お支払い区分 `Annual` が出ていた。
 * 表示だけを変え、申込・昇格が読む productName / プラン / PlanType の値は変えない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { customerProductName, customerPlanName, customerPlanTypeLabel } from './planDisplayName.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url).pathname, 'utf8');

test('商品名: 料金ページの名前へ（価格の部分はそのまま）', () => {
  assert.equal(customerProductName('Premium Annual (¥49,800/年)'), 'プレミアム年払い (¥49,800/年)');
  assert.equal(customerProductName('Premium Annual - Campaign (¥44,820/年)'), 'プレミアム年払い (¥44,820/年)');
  assert.equal(customerProductName('Premium Annual'), 'プレミアム年払い');
  assert.equal(customerProductName('Premium Monthly (¥18,000/30日)'), 'プレミアム月払い (¥18,000/30日)');
  assert.equal(customerProductName('Premium Lifetime (¥78,000・永久アクセス)'), 'プレミアム買い切り (¥78,000・永久アクセス)');
  // 料金ページでもこの名前のもの・別商品は変えない
  assert.equal(customerProductName('Light (¥4,980/30日)'), 'Light (¥4,980/30日)');
  assert.equal(customerProductName('Premium Plus 12月8日分 (¥68,000)'), 'Premium Plus 12月8日分 (¥68,000)');
  assert.equal(customerProductName('Premium Annualx'), 'Premium Annualx');
  assert.equal(customerProductName(null), '');
});

test('入金確認メール: プランとお支払い区分', () => {
  assert.equal(customerPlanName('Premium', 'Annual'), 'プレミアム年払い');
  assert.equal(customerPlanName('Premium', 'Monthly'), 'プレミアム月払い');
  assert.equal(customerPlanName('Premium', 'Lifetime'), 'プレミアム買い切り');
  assert.equal(customerPlanName('Light', 'Monthly'), 'Light');
  assert.equal(customerPlanName('三連複 買い切り', 'Lifetime'), '三連複 買い切り');
  assert.equal(customerPlanTypeLabel('Annual'), '年払い');
  assert.equal(customerPlanTypeLabel('Monthly'), '月払い');
  assert.equal(customerPlanTypeLabel('Lifetime'), '買い切り');
});

test('お客様向けのメールだけが表示名を使い、申込の処理は元の productName のまま', () => {
  const app = read('../../../netlify/functions/bank-transfer-application.js');
  assert.match(app, /subject: `【入金完了報告受付】KEIBA Analytics \$\{customerProductName\(orderProductName\)\}`/);
  assert.match(app, /<li>商品: \$\{escapeHtml\(customerProductName\(productName\)\)\}<\/li>/);
  assert.match(app, /derivePlanFromProductName\(orderProductName\)/, '昇格の判定は元の名前');
  const confirm = read('../../../netlify/functions/confirm-bank-payment.js');
  assert.match(confirm, /\$\{customerPlanName\(plan, planType\)\}/);
  assert.match(confirm, /\$\{customerPlanTypeLabel\(planType\)\}/);
});
