// Paddle の閉鎖（2026-12-23）後も、支払い済みの会員と売上を集計から落とさない（KAO 2e750d92）。決済会社は全て偽物。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closedPaddleMonth, closedPaddleSubscriptions, joinMovedToPaypal, PADDLE_CLOSED_LEDGER, PADDLE_CLOSED_NOTE } from './paddleClosedAccount.mjs';
import { buildSubscriptionMetrics, computeSubscriptionMetrics, fetchPaypalScheduledStarts } from './subscriptionMetrics.mjs';
import { buildRevenueMonth, measurementPeriod } from './revenueMonthly.mjs';
import { deferredStartFor, PAYPAL_PLAN_IDS } from '../src/lib/billing/paypal/paypalSubscriptionCore.js';

const T = (iso) => Date.parse(iso);
const DEC24 = T('2026-12-24T00:43:00Z');
const PP = { PAYPAL_READ_CLIENT_ID: 'id', PAYPAL_READ_CLIENT_SECRET: 'sec' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

/** Paddle は 404（閉鎖）・PayPal は渡した購読だけを持つ */
const apis = ({ list = [], listStatus = 200, details = [] } = {}) => async (url) => {
  const u = new URL(url);
  if (u.host === 'analytics.keiba.link') return json(200, { month: '2026-12', confirmedYen: 19920, confirmedCount: 4, pricedCount: 4, firstPricedDay: '20261001' });
  if (u.host === 'api.paddle.com') return json(404, {});
  if (u.host === 'api.stripe.com') return json(200, { data: [], has_more: false });
  if (u.pathname === '/v1/oauth2/token') return json(200, { access_token: 'tok' });
  if (u.pathname === '/v1/reporting/transactions') {
    return json(200, { total_pages: 1, transaction_details: details.map((d) => ({ transaction_info: { paypal_reference_id: d.id, paypal_reference_id_type: 'RP' } })) });
  }
  // PayPal の仕様: statuses は ACTIVE / SUSPENDED / CANCELLED / EXPIRED だけ（APPROVED は 400・実測 2026-12-24）
  if (u.pathname === '/v1/billing/subscriptions' && u.searchParams.get('statuses') !== 'ACTIVE') return json(400, {});
  if (u.pathname === '/v1/billing/subscriptions') return json(listStatus, { subscriptions: list });
  const d = details.find((x) => u.pathname === `/v1/billing/subscriptions/${x.id}`);
  if (d) return json(200, d);
  throw new Error(`unexpected ${u.pathname}`);
};

test('確定記録は、閉鎖前に Paddle の API で数えた値と一致する（11 月の確定値・12 月の更新 2 件）', () => {
  const nov = measurementPeriod('2026-11', DEC24);
  const committed = JSON.parse(readFileSync(new URL('../../docs/measurements/revenue-2026-11-01.json', import.meta.url), 'utf8'));
  const n = closedPaddleMonth(nov);
  assert.equal(n.gross, committed.by_channel.paddle.gross_jpy);
  assert.equal(n.payments, committed.by_channel.paddle.payments);
  const m = computeSubscriptionMetrics({ subs: closedPaddleSubscriptions(), period: nov, nowMs: DEC24, providers: { paddle: true } });
  assert.deepEqual(m.by_provider.paddle, committed.subscriptions.by_provider.paddle);
  // 12-23 09:44 JST の速報（commit 30b54307）: Paddle 2 件 ¥7,960・更新 2/2・有効 2・MRR ¥7,960
  const dec = measurementPeriod('2026-12', T('2026-12-23T00:44:00Z'));
  assert.deepEqual([closedPaddleMonth(dec).gross, closedPaddleMonth(dec).payments], [7960, 2]);
  const d = computeSubscriptionMetrics({ subs: closedPaddleSubscriptions(), period: dec, nowMs: T('2026-12-23T00:44:00Z'), providers: { paddle: true } });
  assert.deepEqual(d.by_provider.paddle, { measured: true, new_subscriptions: 0, renewals_due: 2, renewed: 2, churned: 0, active_at_end: 2, mrr_jpy: 7960 });
});

test('閉鎖後に Paddle が 404 でも、支払い済みの 3 人と売上は残る（3 → 1 の誤った減少にしない）', async () => {
  const doc = await buildRevenueMonth({ month: '2026-12', nowMs: DEC24, fetchImpl: apis(), env: { ...PP, PAYMENT_FUNNEL_READ_SECRET: 's', STRIPE_READ_KEY: 'rk', PADDLE_READ_KEY: 'pdl' } });
  assert.deepEqual(doc.by_channel.paddle, { gross_jpy: 12940, refunds_jpy: 0, net_jpy: 12940, payments: 3 });
  assert.ok(doc.data_quality.includes(PADDLE_CLOSED_NOTE));
  assert.deepEqual([doc.subscriptions.active_at_end, doc.subscriptions.mrr_jpy, doc.subscriptions.new_subscriptions, doc.subscriptions.churned], [3, 12940, 1, 0]);
  assert.ok(!doc.data_quality.concat(doc.subscriptions.data_quality).some((q) => q.startsWith('Paddle: 未計上')));
});

test('閉鎖より前の時点では確定記録を使わない（読めなければ従来どおり未計上）', async () => {
  const m = await buildSubscriptionMetrics({ env: { PADDLE_READ_KEY: 'k' }, period: measurementPeriod('2026-12', T('2026-12-20T00:00:00Z')), nowMs: T('2026-12-20T00:00:00Z'), fetchImpl: apis() });
  assert.deepEqual(m.by_provider.paddle, { measured: false });
});

test('PayPal へ移った会員は同じ契約の継続（解約・新規に数えない）・移らなかった会員は猶予 7 日の後に解約', async () => {
  const nowMs = T('2027-02-01T00:30:00Z');
  const jan = measurementPeriod('2027-01', nowMs);
  const moved = { id: 'I-MOVED', plan_id: PAYPAL_PLAN_IDS.live['premium-jra'], custom_id: 'recAAAAAAAAAAAAAA:J', start_time: '2027-01-16T15:00:00Z',
    billing_info: { cycle_executions: [{ tenure_type: 'REGULAR', cycles_completed: 1 }] } };
  const m = await buildSubscriptionMetrics({ env: { ...PP, PADDLE_READ_KEY: 'k' }, period: jan, nowMs, fetchImpl: apis({ details: [moved] }) });
  assert.equal(m.new_subscriptions, 0);
  assert.equal(m.renewals_due, 3);
  assert.equal(m.renewed, 1);
  assert.equal(m.churned, 2); // 1/21・1/25 の方（どちらも 7 日を過ぎた）
  assert.equal(m.renewal_pending, 0);
  assert.equal(m.active_at_end, 1);
  assert.deepEqual([m.by_provider.paypal.active_at_end, m.by_provider.paypal.mrr_jpy], [1, 2980]);
  assert.ok(!JSON.stringify(m).includes('I-MOVED'));
});

test('accessUntil は、マイページから PayPal へ移るときの最初の請求の時刻と同じ', () => {
  for (const [i, f] of [[0, { 'プラン': 'Premium', '有効期限': '2027-01-17' }], [1, { 'プラン': 'Premium', '有効期限': '2027-01-21' }], [2, { 'プラン': 'Light', '有効期限': '2027-01-25' }]]) {
    const d = deferredStartFor({ planId: f['プラン'] === 'Light' ? 'light' : 'premium', fields: { ...f, PlanType: 'Monthly', Status: 'active', PaymentMethod: 'Paddle' }, now: new Date(DEC24) });
    assert.equal(T(d.startTime), T(PADDLE_CLOSED_LEDGER[i].accessUntil));
  }
  const other = { provider: 'paypal', firstPaidMs: T('2027-01-10T03:00:00Z'), periods: [] };
  assert.equal(joinMovedToPaypal(closedPaddleSubscriptions(), [other]).length, 4, '別の日に始まる購読はまとめない');
});

test('承認済み・最初の請求がこれからの購読を日別の件数だけで出す（承認待ち・開始済み・ほかの Plan は数えない）', async () => {
  const P = PAYPAL_PLAN_IDS.live;
  const list = [
    { id: 'I-1', status: 'ACTIVE', plan_id: P.premium, start_time: '2027-01-20T15:00:00Z' },
    { id: 'I-2', status: 'APPROVAL_PENDING', plan_id: P.premium, start_time: '2027-01-20T15:00:00Z' },
    { id: 'I-3', status: 'ACTIVE', plan_id: P.premium, start_time: '2026-10-22T04:00:00Z' },
    { id: 'I-4', status: 'ACTIVE', plan_id: 'P-OTHER', start_time: '2027-01-20T15:00:00Z' },
  ];
  assert.deepEqual(await fetchPaypalScheduledStarts({ clientId: 'id', clientSecret: 'sec', nowMs: DEC24, fetchImpl: apis({ list }) }), { '2027-01-21': 1 });
  const dec = measurementPeriod('2026-12', DEC24);
  const failed = await buildSubscriptionMetrics({ env: PP, period: dec, nowMs: DEC24, fetchImpl: apis({ listStatus: 403 }) });
  assert.equal('scheduled_starts' in failed, false, '読めないときは 0 件と書かない');
  assert.ok(failed.data_quality.some((q) => q.includes('subscriptions list: HTTP 403')));
});

test('公開 repo の記録に識別子・メールを書かない', () => {
  const src = readFileSync(new URL('./paddleClosedAccount.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\brec[A-Za-z0-9]{14}\b|\b(sub|txn|ctm)_[a-z0-9]{8,}|I-[A-Z0-9]{8,}|[\w.+-]+@[\w-]+\.[a-z]/);
});
