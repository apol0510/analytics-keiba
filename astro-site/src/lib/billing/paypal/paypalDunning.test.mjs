/** 自動更新の支払い失敗 → 本人へお支払い方法の更新のご案内を 1 通（paypalDunningMail）。偽の PayPal・Airtable・Redis・ネットワークに出ない。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAYPAL_PLAN_IDS, memberKey } from './paypalSubscriptionCore.js';
import { handlePaypalSubscriptionEvent } from './paypalSubscriptionServer.js';
import { shouldSendDunning, notifyPaypalPaymentFailedOnce, buildPaypalDunningHtml, dunningMarkKey, DUNNING_SUBJECT, PAYPAL_AUTOPAY_URL } from './paypalDunningMail.js';

const PREVIEW = 'https://deploy-preview-1--analytics-keiba.netlify.app';
const ENV = { PAYPAL_CLIENT_ID: 'cid', PAYPAL_CLIENT_SECRET: 'sec', PAYPAL_ENV: 'sandbox', AIRTABLE_API_KEY: 'k', AIRTABLE_BASE_ID: 'appX' };
const REC = 'recAAAAAAAAAAAAAA';
const SUB = 'I-DUNNING000001';
const NOW = new Date('2027-01-17T03:00:00Z');
const MEMBER = { Email: 'a@example.com', 'プラン': 'Premium', PlanType: 'Monthly', Status: 'active', PaymentMethod: 'PayPal', '有効期限': '2027-01-19' };

function world({ fields = {}, sub = {}, owned = true } = {}) {
  const w = { fields: { ...MEMBER, ...fields }, redis: new Map(), sent: [], notes: [], patches: 0, sendOk: true };
  if (owned) w.redis.set(memberKey(REC), SUB);
  w.sub = {
    id: SUB, status: 'ACTIVE', plan_id: PAYPAL_PLAN_IDS.test.premium, custom_id: `${REC}:A`,
    create_time: '2026-12-17T03:00:00Z', start_time: '2026-12-17T03:00:00Z',
    billing_info: { last_payment: { amount: { currency_code: 'JPY', value: '4980' }, time: '2026-12-17T03:00:00Z' } }, ...sub,
  };
  const res = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body });
  w.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === 'api.airtable.com') {
      if (init.method === 'PATCH') { w.patches += 1; Object.assign(w.fields, JSON.parse(init.body).fields); }
      return res({ id: REC, fields: w.fields });
    }
    if (u.pathname === '/v1/oauth2/token') return res({ access_token: 'tok' });
    if (u.pathname === `/v1/billing/subscriptions/${SUB}`) return res(w.sub);
    throw new Error(`unexpected ${url}`);
  };
  w.redisCmd = async ([cmd, key, val, ...rest]) => {
    if (cmd === 'GET') return w.redis.get(key) ?? null;
    if (cmd === 'SET') { if (rest.includes('NX') && w.redis.has(key)) return null; w.redis.set(key, val); return 'OK'; }
    if (cmd === 'DEL') { w.redis.delete(key); return 1; }
    throw new Error(cmd);
  };
  w.event = (type = 'BILLING.SUBSCRIPTION.PAYMENT.FAILED', at = '2027-01-17T02:00:00Z') => handlePaypalSubscriptionEvent({
    env: ENV, origin: PREVIEW, redis: w.redisCmd, notify: async (k) => { w.notes.push(k); }, fetchImpl: w.fetch, now: NOW,
    event: { event_type: type, create_time: at, resource: { id: SUB } },
    sendDunning: async (env, email) => { if (!w.sendOk) throw new Error('down'); w.sent.push(email); },
  });
  return w;
}

test('支払い失敗: 本人へ 1 通・再試行の通知では再送しない・期限は延ばさない・管理者へも 1 回', async () => {
  const w = world();
  assert.equal((await w.event()).dunning, 'sent');
  assert.deepEqual(w.sent, ['a@example.com']);
  assert.equal(w.fields['有効期限'], '2027-01-19', '支払い済みの分だけ（12/17 + 1 か月 + 2 日）');
  assert.equal((await w.event(undefined, '2027-01-22T02:00:00Z')).dunning, 'already_sent');
  w.sub.status = 'SUSPENDED';
  const r = await w.event(undefined, '2027-02-17T02:00:00Z');
  assert.equal(r.result, 'skip_status_suspended');
  assert.equal(r.dunning, 'already_sent');
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.notes, ['subscription_payment_failed']);
});

test('失敗以外の通知では送らない・遅れて届いた失敗（もう支払い済み）では送らない・回復後の次の失敗でまた 1 通', async () => {
  const w = world();
  for (const t of ['BILLING.SUBSCRIPTION.UPDATED', 'BILLING.SUBSCRIPTION.ACTIVATED', 'BILLING.SUBSCRIPTION.SUSPENDED']) assert.equal((await w.event(t)).dunning, undefined, t);
  await w.event();
  w.sub.billing_info.last_payment.time = '2027-01-22T03:00:00Z';
  assert.equal((await w.event()).dunning, undefined);
  assert.equal(w.sent.length, 1);
  assert.equal((await w.event(undefined, '2027-02-22T03:00:00Z')).dunning, 'sent');
  assert.equal(w.sent.length, 2);
});

test('送信失敗は印を戻して次の通知で送り直す・Webhook は 200 のまま', async () => {
  const w = world();
  w.sendOk = false;
  const r = await w.event();
  assert.equal(r.dunning, 'send_failed');
  assert.equal(r.status, 200);
  assert.deepEqual(w.notes, []);
  w.sendOk = true;
  assert.equal((await w.event()).dunning, 'sent');
});

test('今の期間の終わりから始まる購読の初回が失敗: 送る（まだ PayPal の会員になっていない）', async () => {
  const w = world({ owned: false, fields: { PaymentMethod: 'Paddle' }, sub: { create_time: '2026-12-25T00:00:00Z', start_time: '2027-01-16T15:00:00Z', billing_info: {} } });
  const r = await w.event();
  assert.equal(r.result, 'skip_awaiting_payment');
  assert.equal(r.dunning, 'sent');
  assert.equal(w.patches, 0);
});

test('送らない: すぐ請求の新規申込・退会済み・ほかの支払い方法へ移った会員・終了した購読・メールなし', async () => {
  const cases = [
    { owned: false, fields: { PaymentMethod: '', 'プラン': 'Free' }, sub: { create_time: '2027-01-17T01:59:00Z', start_time: '2027-01-17T01:59:00Z', billing_info: {} } },
    { fields: { WithdrawalRequested: true } },
    { fields: { PaymentMethod: 'Bank Transfer' }, sub: { status: 'SUSPENDED' } },
    { sub: { status: 'CANCELLED' } },
    { fields: { Email: '' } },
  ];
  for (const c of cases) {
    const w = world(c);
    const r = await w.event();
    assert.ok([undefined, 'no_email'].includes(r.dunning), JSON.stringify(c));
    assert.equal(w.sent.length, 0);
  }
  const sub = { status: 'ACTIVE', lastPayment: null };
  assert.equal(shouldSendDunning({ fields: MEMBER, sub, owned: true, failedAt: undefined }), false, '失敗の日時が無ければ送らない');
});

test('同時に届いた通知でも 1 通・SendGrid の鍵がない環境では送らず印も付けない', async () => {
  const w = world();
  const sub = { id: SUB, recordId: REC, lastPayment: null };
  const send = async (e, to) => { w.sent.push(to); };
  const rs = await Promise.all([1, 2, 3].map(() => notifyPaypalPaymentFailedOnce({ env: {}, redis: w.redisCmd, sub, email: 'a@example.com', send })));
  assert.deepEqual(rs.sort(), ['already_sent', 'already_sent', 'sent']);
  assert.equal(w.sent.length, 1);
  const w2 = world();
  assert.equal(await notifyPaypalPaymentFailedOnce({ env: {}, redis: w2.redisCmd, sub, email: 'a@example.com' }), 'mail_disabled');
  assert.equal(w2.redis.has(dunningMarkKey(sub)), false);
});

test('本文: PayPal の「自動支払い」へのリンク・件名', () => {
  const html = buildPaypalDunningHtml();
  assert.ok(html.includes(`href="${PAYPAL_AUTOPAY_URL}"`));
  assert.ok(html.includes('お支払い方法を更新する'));
  assert.equal(DUNNING_SUBJECT, '【KEIBA Analytics】お支払い方法のご確認をお願いします');
});
