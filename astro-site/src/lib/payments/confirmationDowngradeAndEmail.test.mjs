/**
 * 2026-12-07 の 2 件の不具合の再発防止。
 *  1. 三連複 買い切り（¥78,000）の入金確認メールが「プラン undefined／お支払い区分 undefined／null まで」になる
 *  2. 有効な Premium 会員が Light ¥4,980 を申し込むと、入金確認で Light に下がり期限も延びない
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  buildConfirmationFields,
  confirmationEmailView,
  isLowerThanActivePlan,
  SANRENPUKU_LIFETIME_EMAIL_PLAN,
} from './bankPaymentFlow.js';
import { buildV2ConfirmationFields } from './promotionV2.js';
import { resolveDuplicatePurchase, DUPLICATE_PURCHASE } from './duplicatePurchase.js';

const here = dirname(fileURLToPath(import.meta.url));
const APPLICATION = readFileSync(join(here, '../../../netlify/functions/bank-transfer-application.js'), 'utf8');
const CONFIRM = readFileSync(join(here, '../../../netlify/functions/confirm-bank-payment.js'), 'utf8');

const confirmedAt = new Date('2026-12-07T03:00:00Z'); // JST 2026-12-07 12:00

// ── 1. 三連複 買い切りの入金確認メール ─────────────────────────────

test('三連複 買い切り: メールは商品名と「永久アクセス」（Lifetime）を出す・undefined / null を出さない', () => {
  const c = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku', requestedPlanType: 'Lifetime', confirmedAt });
  const v = confirmationEmailView(c);
  assert.equal(v.plan, SANRENPUKU_LIFETIME_EMAIL_PLAN);
  assert.equal(v.plan, '三連複 買い切り');
  assert.equal(v.planType, 'Lifetime'); // confirmationEmailHtml は Lifetime を「永久アクセス」と表示する
  for (const value of Object.values(v)) assert.notEqual(value, undefined);
});

test('三連複 買い切り: v2 経路（sanrenpuku の印が落ちる）でも同じ表示になる', () => {
  const c = buildV2ConfirmationFields({
    requestedPlan: 'Premium Sanrenpuku', requestedPlanType: 'Lifetime', confirmedAt, recordId: 'recTEST',
  });
  assert.ok(c);
  assert.equal(confirmationEmailView(c).plan, '三連複 買い切り');
  assert.equal(confirmationEmailView(c).planType, 'Lifetime');
});

test('三連複 買い切り: 書き込むフィールドは従来どおり（プラン / PlanType / 有効期限 / Status を書かない）', () => {
  const c = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku', requestedPlanType: 'Lifetime', confirmedAt });
  for (const k of ['プラン', 'PlanType', '有効期限', 'Status', 'PaymentEmailSent']) {
    assert.equal(Object.hasOwn(c.fields, k), false, k);
  }
});

test('通常の Light / Premium: メールは書き込んだプラン・PlanType・有効期限のまま', () => {
  const c = buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Monthly', confirmedAt });
  assert.deepEqual(confirmationEmailView(c), { plan: 'Premium', planType: 'Monthly', expiration: c.expiration });
});

test('confirm-bank-payment: 入金確認メールは confirmationEmailView を通す', () => {
  assert.match(CONFIRM, /confirmationEmailHtml\(\{\s*fullName,\s*\.\.\.confirmationEmailView\(confirmation\),?\s*\}\)/);
  assert.match(CONFIRM, /planType === 'Lifetime' \? '永久アクセス'/);
});

// ── 2. 有効な上位プランを下位プランで上書きしない ───────────────────

const activePremium = { status: 'active', plan: 'Premium', expiration: '2027-03-01' };

test('入金確認: 有効な Premium 会員の Light 申込は昇格しない（null → 管理者へ通知）', () => {
  assert.equal(isLowerThanActivePlan({ requestedPlan: 'Light', confirmedAt, current: activePremium }), true);
  assert.equal(
    buildConfirmationFields({ requestedPlan: 'Light', requestedPlanType: 'Monthly', confirmedAt, current: activePremium }),
    null,
  );
  assert.equal(
    buildV2ConfirmationFields({
      requestedPlan: 'Light', requestedPlanType: 'Monthly', confirmedAt, recordId: 'recTEST', current: activePremium,
    }),
    null,
  );
});

test('入金確認: 期限が空・永久の有効 Premium / Premium Plus も下げない', () => {
  for (const current of [
    { status: 'active', plan: 'Premium', expiration: null },
    { status: 'active', plan: 'Premium', expiration: '2099-12-31' },
    { status: 'active', plan: 'Premium Plus', expiration: '2027-01-01' },
    { status: 'Active', plan: 'premium', expiration: '2026-12-07' }, // 当日まで有効
  ]) {
    assert.equal(isLowerThanActivePlan({ requestedPlan: 'Light', confirmedAt, current }), true, JSON.stringify(current));
  }
});

test('入金確認: 期限切れ・非 active の Premium、Light 会員の更新、Premium の申込は従来どおり昇格する', () => {
  const cases = [
    { requestedPlan: 'Light', current: { status: 'active', plan: 'Premium', expiration: '2026-12-06' } },
    { requestedPlan: 'Light', current: { status: 'pending', plan: 'Premium', expiration: '2027-03-01' } },
    { requestedPlan: 'Light', current: { status: 'active', plan: 'Light', expiration: '2026-12-20' } },
    { requestedPlan: 'Light', current: null },
    { requestedPlan: 'Premium', current: activePremium },
    { requestedPlan: 'Premium', current: { status: 'active', plan: 'Light', expiration: '2026-12-20' } },
  ];
  for (const c of cases) {
    assert.equal(isLowerThanActivePlan({ ...c, confirmedAt }), false, JSON.stringify(c));
    const r = buildConfirmationFields({ requestedPlan: c.requestedPlan, requestedPlanType: 'Monthly', confirmedAt, current: c.current });
    assert.ok(r, JSON.stringify(c));
    assert.equal(r.fields['プラン'], c.requestedPlan);
  }
});

// ── 3. Premium 買い切りの会員を月額・年払いで下げない（2026-12-07 確認用サイトの検証で発見）──────
const lifetimePremium = { status: 'active', plan: 'Premium', planType: 'Lifetime', expiration: '2099-12-31' };

test('入金確認: Premium 買い切りの会員の Premium 月額・年払い・Light の申込は昇格しない（買い切りを残す）', () => {
  for (const [plan, type] of [['Premium', 'Monthly'], ['Premium', 'Annual'], ['Light', 'Monthly']]) {
    assert.equal(isLowerThanActivePlan({ requestedPlan: plan, requestedPlanType: type, confirmedAt, current: lifetimePremium }), true, plan + type);
    assert.equal(buildConfirmationFields({ requestedPlan: plan, requestedPlanType: type, confirmedAt, current: lifetimePremium }), null, plan + type);
    assert.equal(buildV2ConfirmationFields({
      requestedPlan: plan, requestedPlanType: type, confirmedAt, recordId: 'recTEST', current: lifetimePremium,
    }), null, plan + type);
  }
});

// 本番の買い切り会員の形: PlanType は Monthly のまま、有効期限 2099-12-31 だけで買い切りを表す（2026-12-07 本番の読み取り確認・#977 と同じ判定）
const legacyLifetimePremium = { status: 'active', plan: 'Premium', planType: 'Monthly', expiration: '2099-12-31' };

test('入金確認: 本番の形の買い切り会員（Monthly・2099-12-31）も Premium 月額・年払い・Light で下げない', () => {
  for (const [plan, type] of [['Premium', 'Monthly'], ['Premium', 'Annual'], ['Light', 'Monthly']]) {
    assert.equal(isLowerThanActivePlan({ requestedPlan: plan, requestedPlanType: type, confirmedAt, current: legacyLifetimePremium }), true, plan + type);
    assert.equal(buildConfirmationFields({ requestedPlan: plan, requestedPlanType: type, confirmedAt, current: legacyLifetimePremium }), null, plan + type);
    assert.equal(buildV2ConfirmationFields({
      requestedPlan: plan, requestedPlanType: type, confirmedAt, recordId: 'recTEST', current: legacyLifetimePremium,
    }), null, plan + type);
  }
  // 年払いの会員（Monthly・1 年後）は買い切りではない: Premium の更新は従来どおり昇格する
  const annualShaped = { status: 'active', plan: 'Premium', planType: 'Monthly', expiration: '2027-12-07' };
  assert.equal(isLowerThanActivePlan({ requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt, current: annualShaped }), false);
});

test('入金確認: 月額・年払いの Premium 会員の Premium 更新、買い切り会員の三連複、期限切れの買い切りでない会員は従来どおり', () => {
  const monthly = { status: 'active', plan: 'Premium', planType: 'Monthly', expiration: '2027-01-10' };
  assert.equal(isLowerThanActivePlan({ requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt, current: monthly }), false);
  const r = buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt, current: monthly });
  assert.equal(r.fields['PlanType'], 'Annual');
  assert.equal(isLowerThanActivePlan({ requestedPlan: 'Premium', requestedPlanType: 'Lifetime', confirmedAt, current: monthly }), false);
  const s = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku', requestedPlanType: 'Lifetime', confirmedAt, current: lifetimePremium });
  assert.equal(s.fields['LifetimeSanrenpuku'], true);
});

test('confirm-bank-payment: 今の PlanType と申込の PlanType を判定に渡す', () => {
  assert.equal((CONFIRM.match(/planType: fields\['PlanType'\]/g) || []).length, 3);
  assert.match(CONFIRM, /requestedPlanType: fields\['RequestedPlanType'\],\s*confirmedAt,\s*current: \{/);
});

test('申込: 有料の Premium 買い切りの会員の Premium 申込（月額・年払い・買い切り）は 409 の理由で止める', () => {
  for (const planType of ['Monthly', 'Annual', 'Lifetime']) {
    const r = resolveDuplicatePurchase({ planName: 'Premium', planType, entitlements: { paidPremiumActive: true }, currentPlanType: 'Lifetime' });
    assert.equal(r.blocked, true, planType);
    assert.equal(r.reason, DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE);
  }
  // 無料特典の Premium・買い切りでない会員・三連複の追加は止めない
  assert.equal(resolveDuplicatePurchase({ planName: 'Premium', planType: 'Annual', entitlements: { paidPremiumActive: false, canViewPremium: true }, currentPlanType: 'Lifetime' }).blocked, false);
  assert.equal(resolveDuplicatePurchase({ planName: 'Premium', planType: 'Annual', entitlements: { paidPremiumActive: true }, currentPlanType: 'Monthly' }).blocked, false);
  assert.equal(resolveDuplicatePurchase({ planName: 'Premium Sanrenpuku', planType: 'Lifetime', entitlements: { paidPremiumActive: true }, currentPlanType: 'Lifetime' }).blocked, false);
  // 申込 Function の 3 か所とも今の PlanType を渡す
  assert.equal((APPLICATION.match(/currentPlanType:/g) || []).length, 3);
});

test('confirm-bank-payment: 上書きを止めたときは理由を分けて管理者へ通知する', () => {
  assert.match(CONFIRM, /isLowerThanActivePlan\(/);
  assert.match(CONFIRM, /上書きしないため、昇格を止めました/);
});

test('申込: 有料 Premium（両会場・会場限定）の会員の Light 申込は 409 の理由で止める', () => {
  for (const entitlements of [{ paidPremiumActive: true }, { paidPremiumVenueActive: true }]) {
    const r = resolveDuplicatePurchase({ planName: 'Light', planType: 'Monthly', entitlements });
    assert.equal(r.blocked, true);
    assert.equal(r.reason, DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE);
    assert.match(r.message, /^すでに上位のプランをご利用中です。/);
  }
});

test('申込: 無料特典の Premium・Light 会員・未確認では Light 申込を止めない', () => {
  for (const entitlements of [
    { canViewPremium: true, promo: { premiumActive: true }, paidPremiumActive: false },
    { paidLightActive: true },
    {},
    undefined,
  ]) {
    assert.equal(resolveDuplicatePurchase({ planName: 'Light', planType: 'Monthly', entitlements }).blocked, false);
  }
  // Premium の申込（更新・乗り換え）は止めない
  assert.equal(
    resolveDuplicatePurchase({ planName: 'Premium', planType: 'Annual', entitlements: { paidPremiumActive: true } }).blocked,
    false,
  );
});

test('申込（ログイン中）: 判定はメール送信・Airtable 書き込みより前', () => {
  const early = APPLICATION.indexOf('ログイン中の申込を停止（すでにお持ちの商品・上位プラン）');
  const firstMail = APPLICATION.indexOf("fetch('https://api.sendgrid.com/v3/mail/send'");
  const firstWrite = APPLICATION.indexOf("method: 'PATCH'");
  assert.ok(early > 0, '早期判定が無い');
  assert.ok(firstMail > 0 && early < firstMail, 'メール送信より後に判定している');
  assert.ok(firstWrite > 0 && early < firstWrite, '書き込みより後に判定している');
  // 未ログインの申込では判定しない（そのアドレスの保有状況を明かさない）
  assert.match(APPLICATION, /if \(authenticated && !isPremiumPlusOrder\s*\n?\s*&& process\.env\.AIRTABLE_API_KEY/);
});

test('確定リンク（未ログインの既存のお客様）: 同じ resolveDuplicatePurchase で判定する', () => {
  const owner = APPLICATION.slice(APPLICATION.indexOf('async function handleOwnerAction'));
  assert.match(owner, /resolveDuplicatePurchase\(\{/);
  assert.match(owner, /respond\(409, \{ success: false, code: dup\.reason, error: dup\.message \}\)/);
});
