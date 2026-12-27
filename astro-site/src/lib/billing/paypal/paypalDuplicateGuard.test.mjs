/**
 * 承認待ちの古い申込みで二重課金しない（MKD-0213・2026-12-24）。
 * 1 人の会員が請求されうる PayPal の購読（APPROVED / ACTIVE / SUSPENDED。承認待ちも承認されればこれになる）は最大 1 件。
 *   (a) 承認しないまま 2 時間を過ぎて申し込み直した
 *   (b) 商品を替えた（Premium↔Light・全会場↔会場版）／承認済み・最初の請求前の購読があるうちに商品を替えた
 *   古い承認リンクを、新しい申込の後で承認した（今すぐ請求・請求を後ろへずらす のどちらも）
 *   Webhook が 2 件目の請求されうる購読を見つけた → 新しい方を解約・請求済みなら返金（1 回だけ）・管理者へだけ知らせる
 *   新しい方は従来どおり今すぐ請求される
 * 偽の PayPal・Airtable・Redis で通す（ネットワークに出ない）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  PAYPAL_PLAN_IDS, SUBSCRIPTION_PLANS, pendingKey, pendingValue, memberKey, supersededKey, replacesKey, refundableSaleIds,
  CHARGEABLE_STATUSES,
} from './paypalSubscriptionCore.js';
import { createPaypalSubscription, applyPaypalSubscription, confirmPaypalSubscription, handlePaypalSubscriptionEvent } from './paypalSubscriptionServer.js';

const PREVIEW = 'https://deploy-preview-1--analytics-keiba.netlify.app';
const ENV = { PAYPAL_CLIENT_ID: 'cid', PAYPAL_CLIENT_SECRET: 'sec', PAYPAL_ENV: 'sandbox', PAYPAL_WEBHOOK_ID: 'WH-1', AIRTABLE_API_KEY: 'k', AIRTABLE_BASE_ID: 'appX' };
const NOW = new Date('2026-12-24T03:00:00Z');
const H = 3600 * 1000;
const IDS = Object.freeze({ ...PAYPAL_PLAN_IDS, test: Object.freeze({ ...PAYPAL_PLAN_IDS.test, light: 'P-TESTLIGHT0000000000000' }) });
const REC = 'recDUPGUARDAAAAAA';
const PREMIUM_PADDLE = { Email: 'p@example.com', 'プラン': 'Premium', PlanType: 'Monthly', Status: 'active', '有効期限': '2027-01-17', PaymentMethod: 'Paddle' };
const LIGHT_PADDLE = { Email: 'l@example.com', 'プラン': 'Light', PlanType: 'Monthly', Status: 'active', '有効期限': '2027-01-25', PaymentMethod: 'Paddle' };
const FREE = { Email: 'f@example.com', 'プラン': 'Free' };
const amountOf = (planId) => SUBSCRIPTION_PLANS.find((p) => p.id === planId).amountYen;

/**
 * 偽の PayPal。cancelPending: 'ok' = 承認待ちの解約を受け付ける / 'reject' = 受け付けない（422）。
 * 承認・請求はテストが approve() / charge() で起こす。
 */
function world(records = {}, { cancelPending = 'ok' } = {}) {
  const st = {
    records: structuredClone(records), subs: {}, tx: {}, redis: new Map(), creates: 0, bodies: [],
    cancels: [], refunds: [], refundFail: 0, cancelFail: 0, notes: [], clock: NOW,
  };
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
      const sid = `I-DUPSUB${String(st.creates).padStart(8, '0')}`;
      st.subs[sid] = { id: sid, status: 'APPROVAL_PENDING', plan_id: b.plan_id, custom_id: b.custom_id, start_time: b.start_time, create_time: st.clock.toISOString(),
        links: [{ rel: 'approve', href: `https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-${sid}` }] };
      st.tx[sid] = [];
      return res(201, st.subs[sid]);
    }
    let m = u.pathname.match(/^\/v1\/billing\/subscriptions\/(I-[A-Z0-9]+)\/cancel$/);
    if (m) {
      const s = st.subs[m[1]];
      if (!s) return res(404, { name: 'RESOURCE_NOT_FOUND' });
      if (st.cancelFail > 0) { st.cancelFail -= 1; return res(500, { name: 'INTERNAL_SERVER_ERROR' }); }
      if (s.status === 'APPROVAL_PENDING' && cancelPending === 'reject') return res(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'SUBSCRIPTION_STATUS_INVALID' }] });
      if (['CANCELLED', 'EXPIRED'].includes(s.status)) return res(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'SUBSCRIPTION_STATUS_INVALID' }] });
      s.status = 'CANCELLED';
      s.status_change_note = JSON.parse(init.body).reason;
      st.cancels.push(m[1]);
      return res(204);
    }
    m = u.pathname.match(/^\/v1\/billing\/subscriptions\/(I-[A-Z0-9]+)\/transactions$/);
    if (m) return res(200, { transactions: st.tx[m[1]] || [] });
    m = u.pathname.match(/^\/v1\/billing\/subscriptions\/(I-[A-Z0-9]+)$/);
    if (m) return st.subs[m[1]] ? res(200, st.subs[m[1]]) : res(404, { name: 'RESOURCE_NOT_FOUND' });
    m = u.pathname.match(/^\/v1\/payments\/sale\/([A-Z0-9]+)\/refund$/);
    if (m) {
      if (st.refundFail > 0) { st.refundFail -= 1; return res(500, { name: 'INTERNAL_SERVER_ERROR' }); }
      for (const list of Object.values(st.tx)) for (const t of list) if (t.id === m[1]) t.status = 'REFUNDED';
      st.refunds.push(m[1]);
      return res(201, { id: `R${m[1]}`, state: 'completed' });
    }
    m = u.pathname.match(/^\/v1\/payments\/sale\/([A-Z0-9]+)$/);
    if (m) {
      for (const [sid, list] of Object.entries(st.tx)) if (list.some((t) => t.id === m[1])) return res(200, { id: m[1], billing_agreement_id: sid });
      return res(404, {});
    }
    throw new Error(`unexpected ${url}`);
  };
  st.redisCmd = async ([cmd, key, val, ...rest]) => {
    if (cmd === 'GET') return st.redis.get(key) ?? null;
    if (cmd === 'SET') { if (rest.includes('NX') && st.redis.has(key)) return null; st.redis.set(key, val); return 'OK'; }
    if (cmd === 'DEL') { st.redis.delete(key); return 1; }
    throw new Error(cmd);
  };
  st.notify = async (kind, d) => { st.notes.push({ kind, ...d }); };
  /** お客様が承認リンクで承認した（今すぐの申込は同時に最初の請求） */
  st.approve = (sid, at) => {
    const s = st.subs[sid];
    s.status = 'ACTIVE';
    const start = s.start_time ? new Date(s.start_time) : null;
    if (!start || start.getTime() <= at.getTime()) st.charge(sid, at);
  };
  st.charge = (sid, at) => {
    const s = st.subs[sid];
    const planId = Object.entries(IDS.test).find(([, v]) => v === s.plan_id)[0];
    const saleId = `SALE${sid.slice(-8)}${st.tx[sid].length}`;
    st.tx[sid].push({ id: saleId, status: 'COMPLETED', time: at.toISOString() });
    s.billing_info = { last_payment: { amount: { currency_code: 'JPY', value: String(amountOf(planId)) }, time: at.toISOString() } };
    return saleId;
  };
  /** 請求されうる購読（承認待ちも承認されれば請求される） */
  st.chargeable = () => Object.values(st.subs).filter((s) => CHARGEABLE_STATUSES.includes(s.status)).map((s) => s.id);
  st.approvable = () => Object.values(st.subs).filter((s) => s.status === 'APPROVAL_PENDING' && !st.redis.get(supersededKey(s.id))).map((s) => s.id);
  return st;
}
const create = (w, planId, now = NOW) => { w.clock = now; return createPaypalSubscription({ env: ENV, origin: PREVIEW, recordId: REC, redis: w.redisCmd, fetchImpl: w.fetch, now, entry: 'monthly', ids: IDS, planId }); };
const apply = (w, sid, now = NOW) => applyPaypalSubscription({ env: ENV, origin: PREVIEW, subscriptionId: sid, redis: w.redisCmd, notify: w.notify, fetchImpl: w.fetch, now, ids: IDS });
const webhook = (w, event, now = NOW) => handlePaypalSubscriptionEvent({ env: ENV, origin: PREVIEW, event, redis: w.redisCmd, notify: w.notify, fetchImpl: w.fetch, now, ids: IDS });
const activated = (sid) => ({ event_type: 'BILLING.SUBSCRIPTION.ACTIVATED', resource: { id: sid } });
const saleCompleted = (sid, saleId) => ({ event_type: 'PAYMENT.SALE.COMPLETED', resource: { id: saleId, billing_agreement_id: sid } });
const saleRefunded = (sid, saleId) => ({ event_type: 'PAYMENT.SALE.REFUNDED', resource: { id: `R${saleId}`, sale_id: saleId, billing_agreement_id: sid } });

// ── 純粋 ──────────────────────────────────────────────────────────────────
test('返金対象は完了した売上だけ（返金済み・一部返金・保留・不正な ID は除く）', () => {
  assert.deepEqual(refundableSaleIds([
    { id: 'SALE00000001', status: 'COMPLETED' }, { id: 'SALE00000002', status: 'REFUNDED' }, { id: 'SALE00000003', status: 'PARTIALLY_REFUNDED' },
    { id: 'SALE00000004', status: 'PENDING' }, { id: 'bad id', status: 'COMPLETED' },
  ]), ['SALE00000001']);
  assert.deepEqual(refundableSaleIds(null), []);
});

// ── (a) 2 時間を過ぎてから申し込み直した ────────────────────────────────────────
for (const cancelPending of ['ok', 'reject']) {
  test(`(a) 2 時間後の申込み直し: 古い承認待ちは解約（PayPal が承認待ちの解約を ${cancelPending === 'ok' ? '受け付ける' : '受け付けない'}）→ 古いリンクで承認しても即時解約・権利は変えない`, async () => {
    for (const [fields, planId] of [[PREMIUM_PADDLE, 'premium'], [LIGHT_PADDLE, 'light']]) {
      const w = world({ [REC]: fields }, { cancelPending });
      const a = await create(w, planId);
      const t2 = new Date(NOW.getTime() + 3 * H);
      const b = await create(w, planId, t2);
      assert.equal(b.ok, true);
      assert.notEqual(a.subscriptionId, b.subscriptionId, '新しい購読を作る');
      assert.equal(w.redis.get(supersededKey(a.subscriptionId)), REC, '古い方に印');
      if (cancelPending === 'ok') assert.equal(w.subs[a.subscriptionId].status, 'CANCELLED', '古い方は API で解約');
      assert.deepEqual(w.approvable(), [b.subscriptionId], '承認して有効になりうるのは新しい方だけ');
      // お客様が古いリンク（解約を受け付けなかった場合は承認できてしまう）で承認 → Webhook が即時解約
      if (w.subs[a.subscriptionId].status === 'APPROVAL_PENDING') {
        w.approve(a.subscriptionId, t2);
        const r = await webhook(w, activated(a.subscriptionId), t2);
        assert.deepEqual(r, { status: 200, result: 'skip_duplicate_cancelled' });
        assert.equal(w.subs[a.subscriptionId].status, 'CANCELLED');
      }
      // 新しい方を承認 → 請求されうる購読は 1 件・権利は今の期限のまま（請求は今の期間が終わってから）
      w.approve(b.subscriptionId, t2);
      const rb = await apply(w, b.subscriptionId, t2);
      assert.deepEqual([rb.action, rb.reason], ['skip', 'awaiting_payment']);
      assert.deepEqual(w.chargeable(), [b.subscriptionId]);
      assert.equal(w.records[REC]['有効期限'], fields['有効期限']);
      assert.equal(w.records[REC].PaymentMethod, 'Paddle');
      assert.equal(w.refunds.length, 0, '請求前なので返金なし');
    }
  });
}

test('(a) 2 時間以内の同じ商品は同じ承認リンクを出し直す（新しい購読を作らない・古い方を解約しない）', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE });
  const a = await create(w, 'premium');
  const b = await create(w, 'premium', new Date(NOW.getTime() + 1.5 * H));
  assert.equal(b.subscriptionId, a.subscriptionId);
  assert.equal(b.reused, true);
  assert.equal(w.creates, 1);
  assert.equal(w.cancels.length, 0);
  assert.equal(w.redis.get(supersededKey(a.subscriptionId)), undefined);
});

// ── (b) 商品を替えた ─────────────────────────────────────────────────────
test('(b) 承認待ちのまま商品を替えた（全会場↔会場版・Light↔Premium）: 古い承認待ちは解約・承認できるのは最新の 1 件だけ', async () => {
  const cases = [
    [PREMIUM_PADDLE, ['premium', 'premium-jra', 'premium-nankan', 'premium']],
    [FREE, ['light', 'premium', 'light', 'premium-jra']],
    [LIGHT_PADDLE, ['light', 'premium', 'light']],
  ];
  for (const [fields, plans] of cases) {
    const w = world({ [REC]: fields });
    const ids = [];
    for (const [i, planId] of plans.entries()) {
      const r = await create(w, planId, new Date(NOW.getTime() + i * 60_000));
      assert.equal(r.ok, true, `${plans.join('→')}: ${planId} ${JSON.stringify(r)}`);
      ids.push(r.subscriptionId);
    }
    assert.equal(new Set(ids).size, plans.length, '毎回新しい購読');
    assert.deepEqual(w.approvable(), [ids.at(-1)], `${plans.join('→')}: 承認できるのは最新だけ`);
    for (const old of ids.slice(0, -1)) assert.equal(w.subs[old].status, 'CANCELLED');
  }
});

test('(b) 承認済み・最初の請求前の購読があるうちに会場版へ替える: 新しい方を承認した時点で古い方を解約・最初の請求日の購読は常に 1 件', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE });
  const a = await create(w, 'premium');
  w.approve(a.subscriptionId, NOW);
  assert.deepEqual([(await apply(w, a.subscriptionId)).reason], ['awaiting_payment']);
  const t2 = new Date(NOW.getTime() + 5 * H);
  const b = await create(w, 'premium-jra', t2);
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(b.startYmd, '2027-01-17', '新しい方も今の期間が終わってから');
  assert.equal(w.redis.get(replacesKey(b.subscriptionId)), a.subscriptionId);
  assert.deepEqual(w.chargeable(), [a.subscriptionId], '承認されるまでは元の自動更新が残る（途切れない）');
  w.approve(b.subscriptionId, t2);
  const rb = await webhook(w, activated(b.subscriptionId), t2);
  assert.equal(rb.status, 200);
  assert.deepEqual(w.chargeable(), [b.subscriptionId], '置き換え元を解約');
  assert.equal(w.redis.get(replacesKey(b.subscriptionId)), undefined);
  // 置き換え元の解約の Webhook・再送は何もしない
  const ra = await webhook(w, { event_type: 'BILLING.SUBSCRIPTION.CANCELLED', resource: { id: a.subscriptionId } }, t2);
  assert.deepEqual(ra, { status: 200, result: 'skip_duplicate_cancelled' });
  assert.equal(w.records[REC]['有効期限'], '2027-01-17', '権利はそのまま');
  const conf = await confirmPaypalSubscription({ env: ENV, origin: PREVIEW, subscriptionId: b.subscriptionId, recordId: REC, redis: w.redisCmd, fetchImpl: w.fetch, now: t2, ids: IDS });
  assert.deepEqual(conf.body, { status: 'scheduled', plan: 'premium-jra', startYmd: '2027-01-17' });
});

test('(b) 置き換えの申込を承認しないまま、さらに別の商品へ替えた: 元の購読を見失わない（最後に承認した 1 件だけが残る）', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE }, { cancelPending: 'reject' });
  const a = await create(w, 'premium');
  w.approve(a.subscriptionId, NOW);
  const b = await create(w, 'premium-jra', new Date(NOW.getTime() + H));
  const c = await create(w, 'premium-nankan', new Date(NOW.getTime() + 2 * H));
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.equal(w.redis.get(replacesKey(c.subscriptionId)), a.subscriptionId, '元の購読を引き継ぐ');
  // 元の商品へ戻す申込は、元の購読が残っているので作らない（二重にしない）
  const back = await create(w, 'premium', new Date(NOW.getTime() + 2.5 * H));
  assert.deepEqual([back.ok, back.status, back.code], [false, 409, 'already_subscribed']);
  const t3 = new Date(NOW.getTime() + 3 * H);
  w.approve(c.subscriptionId, t3);
  await webhook(w, activated(c.subscriptionId), t3);
  assert.deepEqual(w.chargeable(), [c.subscriptionId]);
  // 古い b のリンクで後から承認 → 即時解約
  w.approve(b.subscriptionId, t3);
  await webhook(w, activated(b.subscriptionId), t3);
  assert.deepEqual(w.chargeable(), [c.subscriptionId]);
  assert.equal(w.refunds.length, 0);
});

test('(b) 承認済み・最初の請求前と同じ商品・上位の年額・Premium→Light は申し込めない（409・購読を作らない）', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE });
  const a = await create(w, 'premium');
  w.approve(a.subscriptionId, NOW);
  const before = w.creates;
  for (const planId of ['premium', 'premium-annual', 'light']) {
    const r = await create(w, planId, new Date(NOW.getTime() + H));
    assert.deepEqual([r.ok, r.status], [false, 409], planId);
  }
  assert.equal(w.creates, before);
});

// ── 古い承認リンクを新しい申込の後で承認した（今すぐ請求）→ 解約・自動返金 ─────────────
test('古いリンクで承認され最初の請求まで済んだ（新しい方）: 即時解約＋全額返金・権利は変えない・返金は 1 回だけ・管理者へだけ知らせる', async () => {
  const w = world({ [REC]: FREE }, { cancelPending: 'reject' });
  const a = await create(w, 'light');
  assert.equal('start_time' in w.bodies[0], false, '新しい方は今すぐ請求');
  const t2 = new Date(NOW.getTime() + 3 * H);
  const b = await create(w, 'light', t2);
  // お客様が古い a のリンクで承認 → PayPal が今すぐ請求
  w.approve(a.subscriptionId, t2);
  const saleId = w.tx[a.subscriptionId][0].id;
  const r1 = await webhook(w, activated(a.subscriptionId), t2);
  assert.deepEqual(r1, { status: 200, result: 'skip_duplicate_cancelled' });
  assert.equal(w.subs[a.subscriptionId].status, 'CANCELLED');
  assert.deepEqual(w.refunds, [saleId], '自動で返金');
  assert.equal(w.records[REC]['プラン'], 'Free', '権利は変えない');
  assert.equal(w.redis.get(memberKey(REC)), undefined);
  // 同じ通知の再送・売上の通知・返金の通知・戻り先: どれも 2 回目の返金・通知をしない
  await webhook(w, activated(a.subscriptionId), t2);
  await webhook(w, saleCompleted(a.subscriptionId, saleId), t2);
  await webhook(w, { event_type: 'PAYMENT.SALE.COMPLETED', resource: { id: saleId } }, t2);
  assert.deepEqual(await webhook(w, saleRefunded(a.subscriptionId, saleId), t2), { status: 200, result: 'duplicate_refund_ack' });
  const conf = await confirmPaypalSubscription({ env: ENV, origin: PREVIEW, subscriptionId: a.subscriptionId, recordId: REC, redis: w.redisCmd, notify: w.notify, fetchImpl: w.fetch, now: t2, ids: IDS });
  assert.deepEqual(conf.body, { status: 'superseded', plan: 'light' });
  assert.deepEqual(w.refunds, [saleId], '返金は 1 回だけ');
  assert.deepEqual(w.notes.map((n) => n.kind), ['subscription_duplicate_refunded'], '管理者への通知は 1 回');
  assert.equal(w.notes[0].paymentId, a.subscriptionId);
  // 新しい b を承認 → 今すぐ請求・Light を反映
  w.approve(b.subscriptionId, t2);
  const rb = await apply(w, b.subscriptionId, t2);
  assert.equal(rb.action, 'write', JSON.stringify(rb));
  assert.equal(w.records[REC]['プラン'], 'Light');
  assert.equal(w.redis.get(memberKey(REC)), b.subscriptionId);
  assert.deepEqual(w.chargeable(), [b.subscriptionId]);
});

test('解約の後に売上が立った（解約と最初の請求がすれ違った）: 売上の通知で返金する', async () => {
  const w = world({ [REC]: FREE }, { cancelPending: 'reject' });
  const a = await create(w, 'premium');
  await create(w, 'premium-jra', new Date(NOW.getTime() + 10 * 60_000));
  const t2 = new Date(NOW.getTime() + H);
  w.subs[a.subscriptionId].status = 'ACTIVE'; // 承認・最初の請求はまだ
  await webhook(w, activated(a.subscriptionId), t2);
  assert.equal(w.subs[a.subscriptionId].status, 'CANCELLED');
  assert.equal(w.refunds.length, 0);
  const saleId = w.charge(a.subscriptionId, t2);
  await webhook(w, saleCompleted(a.subscriptionId, saleId), t2);
  assert.deepEqual(w.refunds, [saleId]);
  assert.deepEqual(w.notes.map((n) => n.kind), ['subscription_duplicate_cancelled', 'subscription_duplicate_refunded']);
});

// ── Webhook が 2 件目の請求されうる購読を見つけた ─────────────────────────────────
test('Webhook: PayPal の会員（反映済みの購読が有効）に 2 件目の購読が成立 → 新しい方を解約・返金・権利は変えない', async () => {
  const w = world({ [REC]: FREE });
  const x = await create(w, 'premium');
  w.approve(x.subscriptionId, NOW);
  assert.equal((await apply(w, x.subscriptionId)).action, 'write');
  const exp = w.records[REC]['有効期限'];
  // 申込の判定をすり抜けた 2 件目（PayPal 側で直接作られた等・印なし・最新の申込でもない）
  w.subs['I-DUPOTHER0000001'] = { id: 'I-DUPOTHER0000001', status: 'APPROVAL_PENDING', plan_id: IDS.test['premium-jra'], custom_id: `${REC}:J`, create_time: NOW.toISOString() };
  w.tx['I-DUPOTHER0000001'] = [];
  const t2 = new Date(NOW.getTime() + 2 * H);
  w.approve('I-DUPOTHER0000001', t2);
  const r = await webhook(w, saleCompleted('I-DUPOTHER0000001', w.tx['I-DUPOTHER0000001'][0].id), t2);
  assert.deepEqual(r, { status: 200, result: 'skip_duplicate_cancelled' });
  assert.deepEqual(w.chargeable(), [x.subscriptionId]);
  assert.equal(w.refunds.length, 1);
  assert.equal(w.records[REC]['有効期限'], exp);
  assert.equal(w.redis.get(memberKey(REC)), x.subscriptionId);
  await webhook(w, activated('I-DUPOTHER0000001'), t2);
  assert.equal(w.refunds.length, 1, '冪等');
});

test('Webhook: 印のない古い申込（この修正の前に作られた承認待ち）も、最新の申込より古ければ解約', async () => {
  const w = world({ [REC]: PREMIUM_PADDLE });
  const old = 'I-DUPLEGACY000001';
  w.subs[old] = { id: old, status: 'ACTIVE', plan_id: IDS.test.premium, custom_id: `${REC}:A`, start_time: '2027-01-16T15:00:00Z', create_time: NOW.toISOString() };
  w.tx[old] = [];
  const t2 = new Date(NOW.getTime() + 3 * H);
  w.clock = t2;
  const latest = 'I-DUPLATEST000001';
  w.subs[latest] = { id: latest, status: 'APPROVAL_PENDING', plan_id: IDS.test['premium-jra'], custom_id: `${REC}:J`, start_time: '2027-01-16T15:00:00Z', create_time: t2.toISOString() };
  w.redis.set(pendingKey(REC), pendingValue(latest, t2.getTime(), 'premium-jra'));
  const r = await apply(w, old, t2);
  assert.deepEqual([r.action, r.reason], ['skip', 'duplicate_cancelled']);
  assert.equal(w.subs[old].status, 'CANCELLED');
});

test('過去の正当な購読（反映済み → 退会で終了）への遅れた通知では返金しない・解約もしない', async () => {
  const w = world({ [REC]: FREE });
  const x = await create(w, 'light');
  w.approve(x.subscriptionId, NOW);
  await apply(w, x.subscriptionId);
  w.subs[x.subscriptionId].status = 'CANCELLED';
  const t2 = new Date(NOW.getTime() + 40 * 24 * H);
  const y = await create(w, 'light', t2);
  w.approve(y.subscriptionId, t2);
  assert.equal((await apply(w, y.subscriptionId, t2)).action, 'write');
  const before = w.refunds.length;
  const r = await webhook(w, saleCompleted(x.subscriptionId, w.tx[x.subscriptionId][0].id), t2);
  assert.equal(r.status, 200);
  assert.equal(w.refunds.length, before, '正当に払われた売上は返金しない');
  assert.equal(w.redis.get(supersededKey(x.subscriptionId)), undefined);
});

// ── 失敗したら再送で直す（冪等）───────────────────────────────────────────────
test('返金に失敗 → 500 で再送させ、次の再送で 1 回だけ返金（印は失敗時に外す）', async () => {
  const w = world({ [REC]: FREE }, { cancelPending: 'reject' });
  const a = await create(w, 'light');
  await create(w, 'light', new Date(NOW.getTime() + 3 * H));
  const t2 = new Date(NOW.getTime() + 4 * H);
  w.approve(a.subscriptionId, t2);
  w.refundFail = 1;
  const r1 = await webhook(w, activated(a.subscriptionId), t2);
  assert.deepEqual(r1, { status: 500, result: 'busy_duplicate_refund_failed' });
  assert.equal(w.subs[a.subscriptionId].status, 'CANCELLED', '解約は済んでいる');
  assert.deepEqual(w.notes.map((n) => n.kind), ['subscription_duplicate_refund_failed']);
  const r2 = await webhook(w, activated(a.subscriptionId), t2);
  assert.deepEqual(r2, { status: 200, result: 'skip_duplicate_cancelled' });
  const r3 = await webhook(w, activated(a.subscriptionId), t2);
  assert.equal(r3.status, 200);
  assert.equal(w.refunds.length, 1);
});

test('二重の購読の解約に失敗（まだ有効）→ 500 で再送させる・権利は変えない', async () => {
  const w = world({ [REC]: FREE }, { cancelPending: 'reject' });
  const a = await create(w, 'light');
  await create(w, 'light', new Date(NOW.getTime() + 3 * H));
  const t2 = new Date(NOW.getTime() + 4 * H);
  w.approve(a.subscriptionId, t2);
  w.cancelFail = 1;
  assert.deepEqual(await webhook(w, activated(a.subscriptionId), t2), { status: 500, result: 'busy_duplicate_cancel_failed' });
  assert.equal(w.records[REC]['プラン'], 'Free');
  assert.equal(w.refunds.length, 0);
  assert.deepEqual(await webhook(w, activated(a.subscriptionId), t2), { status: 200, result: 'skip_duplicate_cancelled' });
  assert.equal(w.subs[a.subscriptionId].status, 'CANCELLED');
  assert.equal(w.refunds.length, 1);
});

// ── 新しい方は今すぐ請求のまま ───────────────────────────────────────────────
test('新しい方（無料会員・申込 1 件）は従来どおり今すぐ請求・反映（解約も返金もしない）', async () => {
  for (const planId of ['light', 'premium', 'premium-jra', 'premium-nankan']) {
    const w = world({ [REC]: FREE });
    const a = await create(w, planId);
    assert.equal('start_time' in w.bodies[0], false, planId);
    w.approve(a.subscriptionId, NOW);
    const r = await webhook(w, activated(a.subscriptionId));
    assert.equal(r.result, 'write_attached', planId);
    assert.equal(w.redis.get(memberKey(REC)), a.subscriptionId);
    assert.deepEqual([w.cancels.length, w.refunds.length], [0, 0]);
    // 翌月の更新も普通に反映
    const t2 = new Date('2027-01-24T03:00:00Z');
    w.charge(a.subscriptionId, t2);
    assert.equal((await apply(w, a.subscriptionId, t2)).reason, 'renewed');
    assert.deepEqual([w.cancels.length, w.refunds.length], [0, 0]);
  }
});

// ── 構造（guard）────────────────────────────────────────────────────────
const read = (rel) => readFileSync(fileURLToPath(new URL(`../../../../${rel}`, import.meta.url)), 'utf8');
test('guard: 古い承認待ちへの印は新しい購読を作る前・二重の判定は反映（decide）より前・顧客へは送らない', () => {
  const s = read('src/lib/billing/paypal/paypalSubscriptionServer.js');
  const c = s.slice(s.indexOf('export async function createPaypalSubscription'));
  assert.ok(c.indexOf('supersededKey(supersede)') < c.indexOf('api.createSubscription('));
  const a = s.slice(s.indexOf('export async function applyPaypalSubscription'));
  assert.ok(a.indexOf('cancelDuplicateSubscription(') < a.indexOf('decidePaypalSubscriptionSync('));
  const d = s.slice(s.indexOf('export async function cancelDuplicateSubscription'), s.indexOf('export async function applyPaypalSubscription'));
  assert.match(d, /duplicateRefundKey\(saleId\), '1', 'NX'/);
  assert.equal(/sgMail|customerEmail|Email/.test(d), false);
  const ret = read('src/pages/checkout/paypal-subscription-return.astro');
  assert.match(ret, /st === 'superseded'/);
});
