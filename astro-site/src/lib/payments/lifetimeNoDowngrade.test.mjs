/**
 * lifetimeNoDowngrade.test.mjs — Premium 買い切りの会員・有効な上位プランの会員を、銀行振込の申込・入金確認で下げない
 *   node --test src/lib/payments/lifetimeNoDowngrade.test.mjs
 *
 * 2026-12-07: Premium 買い切り（PlanType=Lifetime・有効期限 2099-12-31）の会員が Premium 年払いを銀行振込で申し込むと、
 * 入金確認（confirm-bank-payment）で PlanType が Annual・有効期限が 1 年後に置き換わり、買い切りの権利が消えていた。
 * 本番の買い切り会員は PlanType=Monthly・有効期限 2099-12-31 の形でもいるので、両方の形で確かめる。
 *
 * `bank-transfer-application` と `confirm-bank-payment` を実際に呼び、Airtable / SendGrid / Upstash を
 * fetch 差し替えで模擬する（本番・外部サービスへは一切接続しない。アドレスは example.test のダミー）。
 *
 * 確かめること:
 *   1. 申込: ログイン中の Premium 買い切り会員の Premium 年払い・買い切りの申込は 409（higher_plan_active）。
 *      メールも Airtable への書き込みも起きない
 *   2. 入金確認: 申込内容（RequestedPlan）が残っていても、買い切りを期間付きで上書きしない。管理者へ理由を通知する
 *   3. 年払いの Premium 会員の年払い更新・買い切りへの切り替えは従来どおり受け付けて昇格する
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createSession } from '../auth/session.js';
import { DUPLICATE_PURCHASE, resolveDuplicatePurchase } from './duplicatePurchase.js';
import { buildConfirmationFields, isLowerThanActivePlan, isPermanentMembership } from './bankPaymentFlow.js';
import { buildV2ConfirmationFields } from './promotionV2.js';

const SIGNING_KEY = randomBytes(32).toString('hex');
const REDIS_URL = 'https://redis.example.test';

const LIFETIME = {
  Email: 'lifetime@example.test', '氏名': '買切 太郎', Status: 'active', 'プラン': 'Premium',
  PlanType: 'Lifetime', '有効期限': '2099-12-31', PaidAt: '2026-03-01T00:00:00.000Z',
};
// 本番の買い切り会員の実際の形: PlanType は Monthly のまま、有効期限 2099-12-31 だけで買い切りを表す（2026-12-07 読み取り確認）
const LEGACY_LIFETIME = {
  Email: 'legacy-lifetime@example.test', '氏名': '買切 次郎', Status: 'active', 'プラン': 'Premium',
  PlanType: 'Monthly', '有効期限': '2099-12-31', PaidAt: '2026-07-23T01:56:45.605Z',
};
const ANNUAL = {
  Email: 'annual@example.test', '氏名': '年払 花子', Status: 'active', 'プラン': 'Premium',
  PlanType: 'Annual', '有効期限': new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10),
  PaidAt: '2026-02-01T00:00:00.000Z',
};

let db; let mails; let writes; let redis;

function resetWorld() {
  db = new Map([['recLifetime', { ...LIFETIME }], ['recLegacyLifetime', { ...LEGACY_LIFETIME }], ['recAnnual', { ...ANNUAL }]]);
  mails = []; writes = []; redis = new Map();
}

function json(body, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) };
}

function findByFormula(url) {
  const f = decodeURIComponent(new URL(url).searchParams.get('filterByFormula') || '');
  const m = /= '([^']*)'/.exec(f);
  const email = m ? m[1].replace(/\\'/g, "'") : '';
  return [...db.entries()]
    .filter(([, f2]) => String(f2.Email || '').trim().toLowerCase() === email)
    .map(([id, fields]) => ({ id, fields: { ...fields } }));
}

async function fakeFetch(url, opts = {}) {
  const u = String(url);
  const method = (opts.method || 'GET').toUpperCase();
  if (u.startsWith(REDIS_URL)) {
    const [cmd, key, val, ...rest] = JSON.parse(opts.body);
    switch (String(cmd).toUpperCase()) {
      case 'SET':
        if (rest.includes('NX') && redis.has(key)) return json({ result: null });
        redis.set(key, val); return json({ result: 'OK' });
      case 'GET': return json({ result: redis.has(key) ? redis.get(key) : null });
      case 'GETDEL': { const v = redis.has(key) ? redis.get(key) : null; redis.delete(key); return json({ result: v }); }
      case 'DEL': redis.delete(key); return json({ result: 1 });
      default: return json({ result: null });
    }
  }
  if (u.startsWith('https://api.sendgrid.com/')) {
    const b = JSON.parse(opts.body);
    mails.push({ to: b.personalizations[0].to[0].email, subject: b.personalizations[0].subject || b.subject, html: b.content[0].value });
    return json({}, 202);
  }
  if (u.startsWith('https://api.airtable.com/')) {
    const path = new URL(u).pathname;
    const m = /\/Customers\/([^/?]+)$/.exec(path);
    if (m && method === 'GET') {
      const id = decodeURIComponent(m[1]);
      return db.has(id) ? json({ id, fields: { ...db.get(id) } }) : json({ error: 'NOT_FOUND' }, 404);
    }
    if (m && method === 'PATCH') {
      const id = decodeURIComponent(m[1]);
      const { fields } = JSON.parse(opts.body);
      writes.push({ method, recordId: id, fields });
      db.set(id, { ...db.get(id), ...fields });
      return json({ id, fields: db.get(id) });
    }
    if (/\/Customers$/.test(path) && method === 'POST') {
      const { fields } = JSON.parse(opts.body);
      writes.push({ method, recordId: 'recNew', fields });
      return json({ id: 'recNew', fields });
    }
    if (/\/Customers$/.test(path) && method === 'GET') return json({ records: findByFormula(u) });
    return json({ records: [] });
  }
  return json({});
}

beforeEach(() => {
  resetWorld();
  for (const [k, v] of [
    ['AIRTABLE_API_KEY', 'dummy'], ['AIRTABLE_BASE_ID', 'appTEST'], ['SENDGRID_API_KEY', 'dummy'],
    ['SESSION_SIGNING_SECRET', SIGNING_KEY], ['UPSTASH_REDIS_REST_URL', REDIS_URL], ['UPSTASH_REDIS_REST_TOKEN', 'dummy'],
    ['SENDGRID_FROM_EMAIL', 'support@keiba.link'],
  ]) process.env[k] = v;
  delete process.env.MAKE_MAILHOOK_EMAIL;
  delete process.env.URL;
  delete process.env.PAYMENT_CONFIRM_SECRET;
  globalThis.fetch = fakeFetch;
});

// Function の出力は stderr へ回す（stdout は test runner の IPC と重なる・bankTransferGuestOverwrite.test.mjs と同じ）
const savedConsole = { log: console.log, warn: console.warn, info: console.info };
console.log = console.warn = console.info = (...a) => console.error(...a);
after(() => Object.assign(console, savedConsole));

globalThis.exports = {};
globalThis.module = { exports: globalThis.exports };
await import('../../../netlify/functions/bank-transfer-application.js');
const applicationHandler = globalThis.exports.handler;

const CONFIRM_FN = fileURLToPath(new URL('../../../netlify/functions/confirm-bank-payment.js', import.meta.url));
globalThis.exports = {};
globalThis.module = { exports: globalThis.exports };
await import(CONFIRM_FN);
const confirmHandler = globalThis.exports.handler;

const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const ANNUAL_PRODUCT = { productName: 'Premium Annual (¥49,800/年)', transferAmount: '49800' };
const LIFETIME_PRODUCT = { productName: 'Premium Lifetime (¥98,000)', transferAmount: '98000' };

async function cookieFor(recordId) {
  const { token } = await createSession({
    secret: SIGNING_KEY, sub: recordId, plan: 'premium', venueAccess: 'all', now: Date.now(), ttlMs: 3600_000,
  });
  return `ak_session=${token}`;
}
async function apply(recordId, product) {
  const f = db.get(recordId);
  const r = await applicationHandler({
    httpMethod: 'POST',
    headers: { cookie: await cookieFor(recordId) },
    body: JSON.stringify({
      fullName: f['氏名'], email: f.Email, transferDate: today, transferTime: '10:00',
      transferName: 'ﾃｽﾄ', paymentCompletedConfirm: true, timestamp: new Date().toISOString(), ...product,
    }),
  });
  return { status: r.statusCode, body: JSON.parse(r.body) };
}
async function confirm(recordId) {
  const r = await confirmHandler({
    httpMethod: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ airtableRecordId: recordId }),
  }, {});
  return { status: r.statusCode, body: JSON.parse(r.body) };
}

const LIFETIME_MEMBERS = [['recLifetime', LIFETIME], ['recLegacyLifetime', LEGACY_LIFETIME]];

test('申込: Premium 買い切りの会員の Premium 年払い・買い切りは 409（higher_plan_active）・メールも書き込みもしない', async () => {
  for (const [id, member] of LIFETIME_MEMBERS) {
    for (const product of [ANNUAL_PRODUCT, LIFETIME_PRODUCT]) {
      resetWorld();
      const label = `${id} ${product.productName}`;
      const r = await apply(id, product);
      assert.equal(r.status, 409, label);
      assert.equal(r.body.code, DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE, label);
      assert.equal(r.body.sideEffects, 'none');
      assert.equal(mails.length, 0, `メールを送った: ${label}`);
      assert.equal(writes.length, 0, `Airtable へ書き込んだ: ${label}`);
      assert.deepEqual(db.get(id), member);
    }
  }
});

test('未ログインの申込: 確定リンクで確定するときも買い切りの会員の年払いは 409・レコードは変わらない', async () => {
  const r = await applicationHandler({
    httpMethod: 'POST', headers: {},
    body: JSON.stringify({
      fullName: '買切 太郎', email: LIFETIME.Email, transferDate: today, transferTime: '10:00',
      transferName: 'ﾃｽﾄ', paymentCompletedConfirm: true, timestamp: new Date().toISOString(), ...ANNUAL_PRODUCT,
    }),
  });
  assert.equal(r.statusCode, 200);
  const mail = mails.find((m) => m.subject.includes('ご確認のお願い'));
  const token = mail && (/#t=([A-Za-z0-9_-]{43})/.exec(mail.html) || [])[1];
  assert.ok(token, '確定リンクが届いていない');
  const c = await applicationHandler({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ action: 'confirm_application', token }) });
  assert.equal(c.statusCode, 409);
  assert.equal(JSON.parse(c.body).code, DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE);
  assert.equal(writes.length, 0, 'Airtable へ書き込んだ');
  assert.deepEqual(db.get('recLifetime'), LIFETIME);
});

test('入金確認: 申込内容が残っていても買い切りを年払いで上書きしない・管理者へ理由を通知する', async () => {
  for (const [id, member] of LIFETIME_MEMBERS) {
    resetWorld();
    // 修正前に受け付けた申込・別経路で残った申込（RequestedPlan=Premium / Annual）を想定
    db.set(id, { ...member, RequestedPlan: 'Premium', RequestedPlanType: 'Annual', RequestedAmount: 49800, PaymentConfirmed: true });
    const r = await confirm(id);
    assert.equal(r.status, 200, id);
    assert.equal(r.body.skipped, true, id);
    assert.match(r.body.reason, /上書きしないため/);
    const after = db.get(id);
    assert.equal(after.PlanType, member.PlanType, id);
    assert.equal(after['有効期限'], '2099-12-31', id);
    assert.equal(after['プラン'], 'Premium');
    assert.equal(writes.length, 0, `会員レコードへ書き込んだ: ${id}`);
    assert.equal(mails.length, 1);
    assert.match(mails[0].subject, /要手動対応/);
    assert.match(mails[0].html, /上位プラン・買い切りはそのままです/);
  }
});

test('年払いの Premium 会員の年払い更新は従来どおり受け付け、入金確認で期限を延ばす', async () => {
  const r = await apply('recAnnual', ANNUAL_PRODUCT);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(db.get('recAnnual').RequestedPlan, 'Premium');
  assert.equal(db.get('recAnnual').RequestedPlanType, 'Annual');
  db.set('recAnnual', { ...db.get('recAnnual'), PaymentConfirmed: true });
  const c = await confirm('recAnnual');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(db.get('recAnnual').PlanType, 'Annual');
  assert.ok(db.get('recAnnual')['有効期限'] > ANNUAL['有効期限'], '期限が延びていない');
});

test('年払いの Premium 会員の買い切りへの切り替えは従来どおり昇格する', async () => {
  const r = await apply('recAnnual', LIFETIME_PRODUCT);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  db.set('recAnnual', { ...db.get('recAnnual'), PaymentConfirmed: true });
  const c = await confirm('recAnnual');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(db.get('recAnnual').PlanType, 'Lifetime');
  assert.equal(db.get('recAnnual')['有効期限'], '2099-12-31');
});

// ── 判定の単一源（純粋関数）──────────────────────────────
const confirmedAt = new Date('2026-12-07T03:00:00Z');
const lifetimePremium = { status: 'active', plan: 'Premium', planType: 'Lifetime', expiration: '2099-12-31' };
const legacyLifetimePremium = { status: 'active', plan: 'Premium', planType: 'Monthly', expiration: '2099-12-31' };

test('入金確認の判定: 買い切り会員の Premium 月払い・年払い・Light は昇格しない（v2 も同じ）', () => {
  for (const current of [lifetimePremium, legacyLifetimePremium, { ...legacyLifetimePremium, plan: 'Premium Sanrenpuku' }]) {
    for (const [plan, type] of [['Premium', 'Monthly'], ['Premium', 'Annual'], ['Light', 'Annual']]) {
      const label = `${current.plan}/${current.planType} ← ${plan}/${type}`;
      assert.equal(isLowerThanActivePlan({ requestedPlan: plan, requestedPlanType: type, confirmedAt, current }), true, label);
      assert.equal(buildConfirmationFields({ requestedPlan: plan, requestedPlanType: type, confirmedAt, current }), null, label);
      assert.equal(buildV2ConfirmationFields({
        requestedPlan: plan, requestedPlanType: type, confirmedAt, recordId: 'recTEST', current,
      }), null, label);
    }
  }
});

test('入金確認の判定: 有効な Premium 年払い会員の Light は昇格しない・期限切れ / 非 active は従来どおり', () => {
  const annual = { status: 'active', plan: 'Premium', planType: 'Annual', expiration: '2027-06-30' };
  assert.equal(buildConfirmationFields({ requestedPlan: 'Light', requestedPlanType: 'Annual', confirmedAt, current: annual }), null);
  const expired = { ...annual, expiration: '2026-11-30' };
  assert.equal(buildConfirmationFields({ requestedPlan: 'Light', requestedPlanType: 'Annual', confirmedAt, current: expired }).fields['プラン'], 'Light');
  const pending = { ...lifetimePremium, status: 'pending' };
  assert.equal(buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt, current: pending }).fields['PlanType'], 'Annual');
});

test('入金確認の判定: 年払い会員の更新・買い切りへの切替、買い切り会員の三連複・買い切りは従来どおり', () => {
  const annual = { status: 'active', plan: 'Premium', planType: 'Annual', expiration: '2027-01-10' };
  assert.equal(buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt, current: annual }).fields['PlanType'], 'Annual');
  assert.equal(buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Lifetime', confirmedAt, current: annual }).fields['PlanType'], 'Lifetime');
  const s = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku', requestedPlanType: 'Lifetime', confirmedAt, current: lifetimePremium });
  assert.equal(s.fields['LifetimeSanrenpuku'], true);
  assert.equal('PlanType' in s.fields, false);
  const l = buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Lifetime', confirmedAt, current: lifetimePremium });
  assert.equal(l.fields['有効期限'], '2099-12-31');
});

test('申込の判定: 有料の買い切り会員の Premium・有料 Premium 会員の Light は higher_plan_active', () => {
  for (const planType of ['Monthly', 'Annual', 'Lifetime']) {
    const r = resolveDuplicatePurchase({ planName: 'Premium', planType, entitlements: { paidPremiumActive: true }, currentPlanType: 'Lifetime' });
    assert.equal(r.reason, DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE, planType);
    // 本番の形（PlanType=Monthly・有効期限 2099-12-31）も買い切りとして止める
    const legacy = resolveDuplicatePurchase({
      planName: 'Premium', planType, entitlements: { paidPremiumActive: true }, currentPlanType: 'Monthly', currentExpiration: '2099-12-31',
    });
    assert.equal(legacy.reason, DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE, `legacy ${planType}`);
  }
  assert.equal(isPermanentMembership({ planType: 'Monthly', expiration: '2099-08-19' }), true);
  assert.equal(isPermanentMembership({ planType: 'Monthly', expiration: '2027-08-01' }), false);
  assert.equal(isPermanentMembership({ planType: 'Annual', expiration: '' }), false);
  assert.equal(resolveDuplicatePurchase({ planName: 'Light', planType: 'Annual', entitlements: { paidPremiumActive: true }, currentPlanType: 'Annual' }).reason, DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE);
  assert.equal(resolveDuplicatePurchase({ planName: 'Light', planType: 'Annual', entitlements: { paidPremiumVenueActive: true } }).blocked, true);
  // 無料特典の Premium・年払い会員の Premium・三連複の追加・Light 会員の Light 更新は止めない
  assert.equal(resolveDuplicatePurchase({ planName: 'Premium', planType: 'Annual', entitlements: { paidPremiumActive: false, canViewPremium: true }, currentPlanType: 'Lifetime' }).blocked, false);
  assert.equal(resolveDuplicatePurchase({ planName: 'Premium', planType: 'Annual', entitlements: { paidPremiumActive: true }, currentPlanType: 'Annual' }).blocked, false);
  assert.equal(resolveDuplicatePurchase({
    planName: 'Premium', planType: 'Annual', entitlements: { paidPremiumActive: true }, currentPlanType: 'Monthly', currentExpiration: '2027-07-14',
  }).blocked, false);
  assert.equal(resolveDuplicatePurchase({ planName: 'Premium Sanrenpuku', planType: 'Lifetime', entitlements: { paidPremiumActive: true }, currentPlanType: 'Lifetime' }).blocked, false);
  assert.equal(resolveDuplicatePurchase({ planName: 'Light', planType: 'Annual', entitlements: { paidLightActive: true }, currentPlanType: 'Annual' }).blocked, false);
});
