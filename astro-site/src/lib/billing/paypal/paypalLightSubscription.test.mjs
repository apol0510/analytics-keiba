/**
 * Light 月額の PayPal 受付（2026-12-24・Paddle のアカウント閉鎖・MKD-0204）。
 * 価格・権利は Paddle の Light と同じ（¥4,980・プラン=Light）。有効な有料 Premium を Light へ下げない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE_SUBSCRIPTION_PROVIDER, SUBSCRIPTION_SALES_OPEN, subscriptionProviderGate } from '../cardSales.js';
import {
  PAYPAL_PLAN_IDS, planFromPaypalPlanId, decidePaypalSubscriptionSync, decidePaypalSubscriptionPurchase, buildSubscriptionBody,
} from './paypalSubscriptionCore.js';

const NOW = new Date('2026-12-24T03:00:00Z');
const sub = (over = {}) => ({
  id: 'I-LIGHT000000001', status: 'ACTIVE', paypalPlanId: PAYPAL_PLAN_IDS.live.light, recordId: 'recAAAAAAAAAAAAAA', planId: 'light',
  lastPayment: { currency: 'JPY', amount: 4980, time: NOW }, memberWithdrawal: false, ...over,
});

test('新規の定期課金の受付は PayPal 1 社（Paddle は閉鎖で閉じる）', () => {
  assert.equal(ACTIVE_SUBSCRIPTION_PROVIDER, 'paypal');
  assert.equal(SUBSCRIPTION_SALES_OPEN.paypal, true);
  assert.equal(SUBSCRIPTION_SALES_OPEN.paddle, false);
  assert.deepEqual(subscriptionProviderGate({ provider: 'paypal', mode: 'live', entry: 'monthly' }), { ok: true });
  assert.equal(subscriptionProviderGate({ provider: 'paddle', mode: 'live', entry: 'monthly' }).ok, false);
});

test('Live の Light Plan（¥4,980・毎月）は Light の商品に対応し、Premium にならない', () => {
  assert.equal(PAYPAL_PLAN_IDS.live.light, 'P-337274263H745320LNMV6XPI');
  const plan = planFromPaypalPlanId('P-337274263H745320LNMV6XPI', 'live');
  assert.equal(plan.id, 'light');
  assert.equal(plan.tier, 'Light');
  assert.equal(plan.amountYen, 4980);
  const body = buildSubscriptionBody({ planId: 'light', recordId: 'recAAAAAAAAAAAAAA', origin: 'https://analytics.keiba.link', mode: 'live' });
  assert.equal(body.plan_id, 'P-337274263H745320LNMV6XPI');
  assert.equal(body.custom_id, 'recAAAAAAAAAAAAAA:S');
});

test('無料会員が Light を支払うと プラン=Light・月額・PayPal', () => {
  const d = decidePaypalSubscriptionSync({ fields: { 'プラン': 'Free' }, sub: sub(), mode: 'live', now: NOW });
  assert.equal(d.action, 'write');
  assert.equal(d.fields['プラン'], 'Light');
  assert.equal(d.fields.PlanType, 'Monthly');
  assert.equal(d.fields.PaymentMethod, 'PayPal');
});

test('有効な有料 Premium（年払い）を Light へ下げない（申込前も反映時も）', () => {
  const premium = { 'プラン': 'Premium', PlanType: 'Annual', Status: 'active', '有効期限': '2027-06-30' };
  assert.equal(decidePaypalSubscriptionSync({ fields: premium, sub: sub(), mode: 'live', now: NOW }).reason, 'existing_paid_membership');
  assert.deepEqual(decidePaypalSubscriptionPurchase({ planId: 'light', fields: premium, now: NOW }), { ok: false, code: 'already_premium' });
});

test('期限のない Light（買い切り）を月額に変えない', () => {
  const lifetime = { 'プラン': 'Light', PlanType: 'Lifetime', Status: 'active', '有効期限': '' };
  assert.equal(decidePaypalSubscriptionSync({ fields: lifetime, sub: sub(), mode: 'live', now: NOW }).reason, 'existing_lifetime');
});

test('お支払い済みの Light の日数が残っていれば縮めない（Paddle・銀行振込の Light から移る会員）', () => {
  const paid = { 'プラン': 'Light', PlanType: 'Monthly', Status: 'active', '有効期限': '2027-03-31', PaymentMethod: 'Paddle' };
  const d = decidePaypalSubscriptionSync({ fields: paid, sub: sub(), mode: 'live', now: NOW });
  assert.equal(d.action, 'write');
  assert.equal(d.fields['有効期限'], '2027-03-31');
  assert.equal(d.expiration, '2027-03-31');
});

test('金額が ¥4,980 でなければ反映しない', () => {
  const d = decidePaypalSubscriptionSync({ fields: {}, sub: sub({ lastPayment: { currency: 'JPY', amount: 980, time: NOW } }), mode: 'live', now: NOW });
  assert.equal(d.reason, 'amount_mismatch');
});
