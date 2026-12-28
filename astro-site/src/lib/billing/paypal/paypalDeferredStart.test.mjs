/**
 * 支払い済みの期間が残る会員の PayPal 自動更新は、今の支払い済み期間が終わってから請求する（MKD-0212・2026-12-24）。
 * Paddle のアカウント閉鎖で Paddle の会員（Premium 月額・Light 月額）がマイページから PayPal へ移るとき、
 * 払った日数を無駄にせず、重複課金もしない。新しい方（有効な期間なし）は従来どおり今すぐ請求。
 * 偽の PayPal・Airtable・Redis で通す（ネットワークに出ない）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  PAYPAL_PLAN_IDS, SUBSCRIPTION_PLANS, deferredStartFor, buildSubscriptionBody, decidePaypalSubscriptionPurchase,
  decidePaypalSubscriptionSync, snapshotPaypalSubscription, isScheduledSubscription, pendingKey, memberKey,
} from './paypalSubscriptionCore.js';
import { createPaypalSubscription, applyPaypalSubscription, confirmPaypalSubscription } from './paypalSubscriptionServer.js';
import { checkoutResponseBody } from '../checkoutResponse.js';

const PREVIEW = 'https://deploy-preview-1--analytics-keiba.netlify.app';
const ENV = { PAYPAL_CLIENT_ID: 'cid', PAYPAL_CLIENT_SECRET: 'sec', PAYPAL_ENV: 'sandbox', PAYPAL_WEBHOOK_ID: 'WH-1', AIRTABLE_API_KEY: 'k', AIRTABLE_BASE_ID: 'appX' };
const NOW = new Date('2026-12-24T03:00:00Z');
// Light 月額は Live だけに Plan がある（2026-12-24 作成）。テストでは Sandbox の表に Light を足して通す
const IDS = Object.freeze({ ...PAYPAL_PLAN_IDS, test: Object.freeze({ ...PAYPAL_PLAN_IDS.test, light: 'P-TESTLIGHT0000000000000' }) });
const PID = IDS.test;
const REC = 'recPADDLEAAAAAAAA';
const PREMIUM_PADDLE = { Email: 'p@example.com', 'プラン': 'Premium', PlanType: 'Monthly', Status: 'active', '有効期限': '2027-01-17', PaymentMethod: 'Paddle' };
const LIGHT_PADDLE = { Email: 'l@example.com', 'プラン': 'Light', PlanType: 'Monthly', Status: 'active', '有効期限': '2027-01-25', PaymentMethod: 'Paddle' };

// ── 純粋: 最初の請求日時 ───────────────────────────────────────────────
test('Paddle の Premium 月額（有効期限 1/17＝支払い済み 1/15 + 猶予 2 日）→ 最初の請求は 1/17 0:00 JST（= 1/16 15:00 UTC）', () => {
  assert.deepEqual(deferredStartFor({ planId: 'premium', fields: PREMIUM_PADDLE, now: NOW }), { startTime: '2027-01-16T15:00:00Z', startYmd: '2027-01-17' });
});

test('Paddle の Light 月額（有効期限 1/25）→ 最初の請求は 1/25 0:00 JST', () => {
  assert.deepEqual(deferredStartFor({ planId: 'light', fields: LIGHT_PADDLE, now: NOW }), { startTime: '2027-01-24T15:00:00Z', startYmd: '2027-01-25' });
});

test('猶予を含まない有効期限（銀行振込）は翌日 0:00 JST から（支払い済みの最終日と重ねない）', () => {
  assert.deepEqual(deferredStartFor({ planId: 'premium', fields: { ...PREMIUM_PADDLE, PaymentMethod: 'Bank Transfer' }, now: NOW }), { startTime: '2027-01-17T15:00:00Z', startYmd: '2027-01-18' });
});

test('JST/UTC の境目: 開始が 1 時間より先ならずらす・それより後（有効期限の当日など）は今すぐ請求（どちらも重ならない）', () => {
  // Paddle: 開始 1/17 0:00 JST = 1/16 15:00 UTC
  assert.ok(deferredStartFor({ planId: 'premium', fields: PREMIUM_PADDLE, now: new Date('2027-01-16T13:59:59Z') }));
  assert.equal(deferredStartFor({ planId: 'premium', fields: PREMIUM_PADDLE, now: new Date('2027-01-16T14:00:00Z') }), null);
  // 銀行振込: 開始 1/18 0:00 JST。有効期限の日の 22:59:59 JST まではずらす
  const bank = { ...PREMIUM_PADDLE, PaymentMethod: 'Bank Transfer' };
  assert.equal(deferredStartFor({ planId: 'premium', fields: bank, now: new Date('2027-01-17T13:59:59Z') }).startYmd, '2027-01-18');
  assert.equal(deferredStartFor({ planId: 'premium', fields: bank, now: new Date('2027-01-17T14:00:00Z') }), null);
  assert.equal(deferredStartFor({ planId: 'premium', fields: bank, now: new Date('2027-01-17T15:00:00Z') }), null, '期限切れ');
});

test('ずらさない: 無料会員・期限切れ・退会の申出・買い切り・Light→Premium の切替・年額の商品・会場版の Premium 会員の別会場も同じ種類として扱う', () => {
  assert.equal(deferredStartFor({ planId: 'premium', fields: { 'プラン': 'Free' }, now: NOW }), null);
  assert.equal(deferredStartFor({ planId: 'premium', fields: { ...PREMIUM_PADDLE, '有効期限': '2026-12-01' }, now: NOW }), null);
  assert.equal(deferredStartFor({ planId: 'premium', fields: { ...PREMIUM_PADDLE, WithdrawalRequested: true }, now: NOW }), null);
  assert.equal(deferredStartFor({ planId: 'premium', fields: { ...PREMIUM_PADDLE, PlanType: 'Lifetime', '有効期限': '' }, now: NOW }), null);
  assert.equal(deferredStartFor({ planId: 'premium', fields: LIGHT_PADDLE, now: NOW }), null, 'Light→Premium は今すぐ（上位への切替）');
  assert.equal(deferredStartFor({ planId: 'premium-annual', fields: PREMIUM_PADDLE, now: NOW }), null);
  assert.equal(deferredStartFor({ planId: 'light', fields: PREMIUM_PADDLE, now: NOW }), null);
  assert.ok(deferredStartFor({ planId: 'premium-jra', fields: PREMIUM_PADDLE, now: NOW }));
});

test('作成本文: start_time は UTC の ISO 形式だけ・無ければ付けない（新しい方は今すぐ）', () => {
  const base = { planId: 'premium', recordId: REC, origin: PREVIEW, mode: 'test' };
  assert.equal('start_time' in buildSubscriptionBody(base), false);
  assert.equal(buildSubscriptionBody({ ...base, startTime: '2027-01-17T15:00:00Z' }).start_time, '2027-01-17T15:00:00Z');
  assert.throws(() => buildSubscriptionBody({ ...base, startTime: '2027-01-18' }), /invalid_start_time/);
});

test('今の期間より長く払い済みの月払い会員も、ずらせば申し込める（最初の請求の時点で判定）', () => {
  const long = { ...PREMIUM_PADDLE, '有効期限': '2027-03-31', PaymentMethod: '銀行振込' };
  assert.deepEqual(decidePaypalSubscriptionPurchase({ planId: 'premium', fields: long, now: NOW }), { ok: false, code: 'already_premium' });
  const d = deferredStartFor({ planId: 'premium', fields: long, now: NOW });
  assert.equal(decidePaypalSubscriptionPurchase({ planId: 'premium', fields: long, now: NOW, startAt: new Date(d.startTime) }).ok, true);
});

test('承認直後（最初の請求前）は権利を書き換えない・最初の請求で次の期限へ続く（Premium・Light）', () => {
  const plan = (id) => SUBSCRIPTION_PLANS.find((p) => p.id === id);
  const subOf = (planId, over) => ({ id: 'I-DEFER00000001', status: 'ACTIVE', paypalPlanId: PID[planId], recordId: REC, planId, lastPayment: null, memberWithdrawal: false, startTime: new Date('2027-01-16T15:00:00Z'), ...over });
  assert.deepEqual(decidePaypalSubscriptionSync({ fields: PREMIUM_PADDLE, sub: subOf('premium'), mode: 'test', now: NOW, ids: IDS }), { action: 'skip', reason: 'awaiting_payment' });
  const t1 = new Date('2027-01-16T16:00:00Z'); // 1/17 1:00 JST に最初の請求（今の有効期限の日のうちに反映）
  const p = decidePaypalSubscriptionSync({ fields: PREMIUM_PADDLE, sub: subOf('premium', { lastPayment: { currency: 'JPY', amount: plan('premium').amountYen, time: t1 } }), mode: 'test', now: t1, ids: IDS });
  assert.equal(p.action, 'write');
  assert.equal(p.fields.PaymentMethod, 'PayPal');
  assert.equal(p.fields['有効期限'], '2027-02-19');
  const t2 = new Date('2027-01-24T16:00:00Z');
  const l = decidePaypalSubscriptionSync({ fields: LIGHT_PADDLE, sub: subOf('light', { lastPayment: { currency: 'JPY', amount: 4980, time: t2 } }), mode: 'test', now: t2, ids: IDS });
  assert.equal(l.action, 'write');
  assert.equal(l.fields['プラン'], 'Light');
  assert.equal(l.fields['有効期限'], '2027-02-27');
});

test('戻り先の表示: 承認済みで最初の請求が先なら scheduled・本文には最初の請求日だけ', () => {
  const snap = snapshotPaypalSubscription({ id: 'I-DEFER00000001', status: 'ACTIVE', start_time: '2027-01-16T15:00:00Z', custom_id: `${REC}:A` });
  assert.equal(isScheduledSubscription(snap, NOW), true);
  assert.equal(isScheduledSubscription({ ...snap, startTime: new Date(NOW.getTime() + 60_000) }, NOW), false, '今すぐの申込は従来どおり pending');
  assert.deepEqual(checkoutResponseBody({ url: 'https://www.paypal.com/x', subscriptionId: 'I-DEFER00000001', provider: 'paypal', startYmd: '2027-01-18' }),
    { url: 'https://www.paypal.com/x', subscription: 'I-DEFER00000001', provider: 'paypal', startYmd: '2027-01-18' });
  assert.equal('startYmd' in checkoutResponseBody({ url: 'u', subscriptionId: 's', provider: 'paypal', startYmd: 'bad' }), false);
});

// ── サーバー: 偽の PayPal・Airtable・Redis ─────────────────────────────────
function world(records = {}) {
  const st = { records: structuredClone(records), subs: {}, redis: new Map(), creates: 0, bodies: [] };
  const res = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });
  st.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === 'api.airtable.com') {
      const id = decodeURIComponent(u.pathname.split('/')[4] || '');
      if (init.method === 'PATCH') { Object.assign(st.records[id], JSON.parse(init.body).fields); return res(200, { id, fields: st.records[id] }); }
      return st.records[id] ? res(200, { id, fields: st.records[id] }) : res(404, { error: 'NOT_FOUND' });
    }
    if (u.pathname === '/v1/oauth2/token') return res(200, { access_token: 'tok' });
    if (u.pathname === '/v1/billing/subscriptions' && init.method === 'POST') {
      const b = JSON.parse(init.body);
      st.bodies.push(b);
      st.creates += 1;
      await new Promise((r) => setTimeout(r, 5));
      const sid = `I-DEFERSUB${String(st.creates).padStart(6, '0')}`;
      st.subs[sid] = { id: sid, status: 'APPROVAL_PENDING', plan_id: b.plan_id, custom_id: b.custom_id, start_time: b.start_time, links: [{ rel: 'approve', href: `https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-${sid}` }] };
      return res(201, st.subs[sid]);
    }
    const m = u.pathname.match(/^\/v1\/billing\/subscriptions\/(I-[A-Z0-9]+)$/);
    if (m) return st.subs[m[1]] ? res(200, st.subs[m[1]]) : res(404, { name: 'RESOURCE_NOT_FOUND' });
    throw new Error(`unexpected ${url}`);
  };
  st.redisCmd = async ([cmd, key, val, ...rest]) => {
    if (cmd === 'GET') return st.redis.get(key) ?? null;
    if (cmd === 'SET') { if (rest.includes('NX') && st.redis.has(key)) return null; st.redis.set(key, val); return 'OK'; }
    if (cmd === 'DEL') { st.redis.delete(key); return 1; }
    throw new Error(cmd);
  };
  return st;
}
const member = (w, extra) => ({ env: ENV, origin: PREVIEW, recordId: REC, redis: w.redisCmd, fetchImpl: w.fetch, now: NOW, entry: 'monthly', ids: IDS, ...extra });

test('Paddle の Premium 会員が「自動更新を続ける」→ start_time = 有効期限の日 0:00 JST の購読・応答に最初の請求日', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE });
  const c = await createPaypalSubscription(member(w, { planId: 'premium' }));
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.equal(c.startYmd, '2027-01-17');
  assert.equal(w.bodies[0].start_time, '2027-01-16T15:00:00Z');
  assert.equal(w.records[REC]['有効期限'], '2027-01-17', '申込だけでは権利を書き換えない');
});

test('新しい方（無料会員）は従来どおり今すぐ請求（start_time を付けない）', async () => {
  const w = world({ [REC]: { Email: 'f@example.com', 'プラン': 'Free' } });
  const c = await createPaypalSubscription(member(w, { planId: 'light' }));
  assert.equal(c.ok, true);
  assert.equal('start_time' in w.bodies[0], false);
  assert.equal(c.startYmd, undefined);
});

test('二重課金の防止: 連打・同時押しでも購読は 1 件・承認待ちは同じ承認リンクを出し直す', async () => {
  const w = world({ [REC]: LIGHT_PADDLE });
  const rs = await Promise.all([1, 2, 3].map(() => createPaypalSubscription(member(w, { planId: 'light' }))));
  assert.equal(rs.every((r) => r.ok), true, JSON.stringify(rs));
  assert.equal(w.creates, 1, 'PayPal に作った購読は 1 件');
  assert.equal(new Set(rs.map((r) => r.subscriptionId)).size, 1);
  assert.equal(new Set(rs.map((r) => r.url)).size, 1);
});

test('二重課金の防止: 承認済み（最初の請求前）の購読があれば、同じ会員の新しい申込は 409（Premium・Light とも）', async () => {
  for (const [fields, planId] of [[PREMIUM_PADDLE, 'premium'], [LIGHT_PADDLE, 'light']]) {
    const w = world({ [REC]: fields });
    const c = await createPaypalSubscription(member(w, { planId }));
    w.subs[c.subscriptionId].status = 'ACTIVE'; // 承認済み・last_payment なし（最初の請求は有効期限の翌日）
    const before = w.creates;
    // 別の商品への切替（会場版・Light→Premium）は置き換え（paypalDuplicateGuard.test.mjs）
    for (const again of planId === 'premium' ? [planId, 'premium-annual', 'light'] : [planId]) {
      const r = await createPaypalSubscription(member(w, { planId: again }));
      assert.equal(r.ok, false, `${planId}→${again}`);
      assert.equal(r.status, 409, `${planId}→${again}`);
    }
    assert.equal(w.creates, before, `${planId}: 新しい購読を作っていない`);
  }
});

test('承認しないまま 2 時間を過ぎた・別の商品を選び直した申込は、新しく作る（古い承認リンクは使わない）', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE });
  const a = await createPaypalSubscription(member(w, { planId: 'premium' }));
  const b = await createPaypalSubscription(member(w, { planId: 'premium-jra' }));
  assert.notEqual(a.subscriptionId, b.subscriptionId);
  const c = await createPaypalSubscription(member(w, { planId: 'premium-jra', now: new Date(NOW.getTime() + 3 * 3600 * 1000) }));
  assert.notEqual(b.subscriptionId, c.subscriptionId);
  assert.equal(w.creates, 3);
});

test('承認後の Webhook（最初の請求前）は権利を変えない・戻り先は scheduled と最初の請求日・最初の請求で PayPal の会員へ続く', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE });
  const c = await createPaypalSubscription(member(w, { planId: 'premium' }));
  const s = w.subs[c.subscriptionId];
  s.status = 'ACTIVE';
  const a = await applyPaypalSubscription({ env: ENV, origin: PREVIEW, subscriptionId: s.id, redis: w.redisCmd, fetchImpl: w.fetch, now: NOW, ids: IDS });
  assert.deepEqual([a.action, a.reason], ['skip', 'awaiting_payment']);
  assert.equal(w.records[REC]['有効期限'], '2027-01-17');
  assert.equal(w.records[REC].PaymentMethod, 'Paddle');
  const conf = await confirmPaypalSubscription({ env: ENV, origin: PREVIEW, subscriptionId: s.id, recordId: REC, redis: w.redisCmd, fetchImpl: w.fetch, now: NOW, ids: IDS });
  assert.deepEqual(conf.body, { status: 'scheduled', plan: 'premium', startYmd: '2027-01-17' });
  // 1/17 1:00 JST に最初の請求
  const t1 = new Date('2027-01-16T16:00:00Z');
  s.billing_info = { last_payment: { amount: { currency_code: 'JPY', value: String(SUBSCRIPTION_PLANS.find((p) => p.id === 'premium').amountYen) }, time: t1.toISOString() } };
  const b = await applyPaypalSubscription({ env: ENV, origin: PREVIEW, subscriptionId: s.id, redis: w.redisCmd, fetchImpl: w.fetch, now: t1, ids: IDS });
  assert.equal(b.action, 'write', JSON.stringify(b));
  assert.equal(w.records[REC].PaymentMethod, 'PayPal');
  assert.equal(w.records[REC]['有効期限'], '2027-02-19');
  assert.equal(w.redis.get(memberKey(REC)), s.id);
  assert.ok(w.redis.get(pendingKey(REC)).startsWith(s.id));
});

// ── 構造（guard）────────────────────────────────────────────────────────
const read = (rel) => readFileSync(fileURLToPath(new URL(`../../../../${rel}`, import.meta.url)), 'utf8');

test('guard: 申込の作成は会員ごとの排他の中で行い、作成後に承認待ちの鍵を書く', () => {
  const s = read('src/lib/billing/paypal/paypalSubscriptionServer.js');
  const i = s.indexOf('export async function createPaypalSubscription');
  const body = s.slice(i, s.indexOf('\nexport', i + 10));
  assert.match(body, /withSubscriptionLock\(redis, `create-\$\{recordId\}`/);
  assert.match(body, /deferredStartFor\(/);
  assert.ok(body.indexOf('api.createSubscription(') > body.indexOf('withSubscriptionLock('), '作成は排他の中');
  assert.ok(body.indexOf("pendingKey(recordId), pendingValue(") > body.indexOf('api.createSubscription('), '作成後に鍵を書く');
});

test('guard: Paddle の新しい定期課金は閉じたまま（Paddle の会員に二重に請求する経路がない）', async () => {
  const { SUBSCRIPTION_SALES_OPEN, ACTIVE_SUBSCRIPTION_PROVIDER } = await import('../cardSales.js');
  assert.equal(SUBSCRIPTION_SALES_OPEN.paddle, false);
  assert.equal(ACTIVE_SUBSCRIPTION_PROVIDER, 'paypal');
});

test('guard: 戻り先とマイページの案内（いつでも手続きでき、お支払いは今の期間が終わってから）', () => {
  const ret = read('src/pages/checkout/paypal-subscription-return.astro');
  assert.match(ret, /st === 'scheduled'/);
  assert.match(ret, /今のご契約は有効期限までそのままご利用いただけます。お支払いは/);
  const dash = read('src/pages/dashboard.astro');
  assert.match(dash, /お手続きはいつでもでき、お支払いは今のご契約の期間が終わってから始まります。/);
  assert.equal(/有効期限までに下のボタンから/.test(dash), false);
});
