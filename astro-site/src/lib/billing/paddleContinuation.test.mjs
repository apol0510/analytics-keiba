import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { paddleContinuationPlanId } from './paddleContinuation.js';
import { subscriptionPlanById } from './paypal/paypalSubscriptionCore.js';

test('Paddle の会員は今と同じ商品（同じ価格）で PayPal へ続ける', () => {
  assert.equal(paddleContinuationPlanId({ plan: 'Light', planType: 'Monthly' }), 'light');
  assert.equal(paddleContinuationPlanId({ plan: 'Premium', planType: 'Monthly' }), 'premium');
  assert.equal(paddleContinuationPlanId({ plan: 'Premium', planType: 'Monthly', venue: 'jra' }), 'premium-jra');
  assert.equal(paddleContinuationPlanId({ plan: 'Premium', planType: 'Monthly', venue: 'nankan' }), 'premium-nankan');
  assert.equal(paddleContinuationPlanId({ plan: 'Premium', planType: 'Annual' }), 'premium-annual');
  assert.equal(subscriptionPlanById('premium').amountYen, 4980);
  assert.equal(subscriptionPlanById('light').amountYen, 4980);
});

test('買い切り・無料・不明は対象外（null）', () => {
  assert.equal(paddleContinuationPlanId({ plan: 'Premium', planType: 'Lifetime' }), null);
  assert.equal(paddleContinuationPlanId({ plan: 'Free', planType: 'Monthly' }), null);
  assert.equal(paddleContinuationPlanId({}), null);
});

test('マイページ: Paddle の会員だけに、今の商品で共通入口へ申し込むボタンを出す（料金ページには出さない）', () => {
  const page = readFileSync(fileURLToPath(new URL('../../pages/dashboard.astro', import.meta.url)), 'utf8');
  assert.match(page, /paddleContinuePlan: viewer\.isMember && viewer\.profile\?\.billing === 'paddle'/);
  assert.match(page, /id="paddle-continue-btn"/);
  assert.match(page, /monthly-create-checkout/);
  const pricing = readFileSync(fileURLToPath(new URL('../../pages/pricing.astro', import.meta.url)), 'utf8');
  assert.doesNotMatch(pricing, /paddle-continue/);
});
