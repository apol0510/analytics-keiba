/**
 * bankMailFailure.test.mjs — 銀行振込の登録・確認メールの失敗を「成功」にしない（KAO be8c84ea）
 * 実際の Function を呼び、Airtable / SendGrid は fetch の差し替え（外部へは接続しない・アドレスは example.test）。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { copyToAseOrAlert } from '../contact/aseInquiryCopy.js';

const saved = { log: console.log, warn: console.warn, info: console.info, fetch: globalThis.fetch };
console.log = console.warn = console.info = (...a) => console.error(...a); // stdout は test runner の通信に使われる
after(() => { Object.assign(console, { log: saved.log, warn: saved.warn, info: saved.info }); globalThis.fetch = saved.fetch; });
globalThis.require ??= createRequire(import.meta.url);

async function load(name) {
  globalThis.exports = {}; globalThis.module = { exports: globalThis.exports };
  const m = await import(`../../../netlify/functions/${name}.js`);
  return m.handler || globalThis.exports.handler;
}
const confirm = await load('confirm-bank-payment');
const apply = await load('bank-transfer-application');

for (const k of Object.keys(process.env)) if (/^(PAYMENT_|PREMIUM_PLUS|UPSTASH|MAIL_|SENDGRID)/.test(k)) delete process.env[k];
Object.assign(process.env, { AIRTABLE_API_KEY: 'dummy', AIRTABLE_BASE_ID: 'appTEST', SENDGRID_API_KEY: 'dummy', FROM_EMAIL: 'support@keiba.link', SENDGRID_FROM_EMAIL: 'support@keiba.link' });
const CUSTOMER = 'customer@example.test';

/** mail(to, subject, n) が status を返す（throw = 結果が不明）。airtable(method) が status を返す */
function world({ fields, mail = () => 202, airtable = () => 200 }) {
  const w = { mails: [], patches: [] };
  const res = (status, body = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => 'x' });
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url); const method = o.method || 'GET';
    if (u.includes('api.sendgrid.com')) {
      const b = JSON.parse(o.body); const to = b.personalizations[0].to[0].email; const subject = b.personalizations[0].subject || b.subject;
      w.mails.push({ to, subject });
      return res(mail(to, subject, w.mails.length));
    }
    if (u.includes('api.airtable.com')) {
      const status = airtable(method);
      if (method === 'PATCH') w.patches.push(JSON.parse(o.body).fields);
      return res(status, method === 'GET' ? { id: 'recTEST', fields, records: [] } : { id: 'recTEST' });
    }
    return res(200, { result: null });
  };
  return w;
}
const paid = { Email: CUSTOMER, '氏名': '試験', PaymentConfirmed: true, RequestedPlan: 'Premium', RequestedPlanType: 'Annual', Status: 'pending', 'プラン': 'Free' };
const runConfirm = async () => { const r = await confirm({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ airtableRecordId: 'recTEST' }) }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const toCustomer = (w) => w.mails.filter((m) => m.to === CUSTOMER).length;
const alerts = (w) => w.mails.filter((m) => /要手動対応/.test(m.subject)).length;

test('入金確認: 届いたときは従来どおり（1 通・印は付いたまま・知らせなし）', async () => {
  const w = world({ fields: paid }); const r = await runConfirm();
  assert.equal(r.status, 200); assert.equal(r.body.success, true); assert.equal(r.body.confirmationEmail, 'sent');
  assert.equal(toCustomer(w), 1); assert.equal(alerts(w), 0);
  assert.ok(!w.patches.some((p) => p.PaymentEmailSent === false));
});

test('入金確認: 拒否（4xx）はお客様へ送り直さず、印を外して運営へ知らせる', async () => {
  const w = world({ fields: paid, mail: (to) => (to === CUSTOMER ? 400 : 202) }); const r = await runConfirm();
  assert.equal(r.status, 200); assert.equal(r.body.confirmationEmail, 'rejected');
  assert.equal(toCustomer(w), 1); assert.equal(alerts(w), 1);
  assert.equal(w.patches.at(-1).PaymentEmailSent, false);
});

test('入金確認: 一時的な失敗（503）は 1 回だけやり直す', async () => {
  let n = 0;
  const w = world({ fields: paid, mail: (to) => (to === CUSTOMER && (n += 1) === 1 ? 503 : 202) }); const r = await runConfirm();
  assert.equal(r.body.confirmationEmail, 'sent'); assert.equal(toCustomer(w), 2); assert.equal(alerts(w), 0);
});

test('入金確認: 結果が不明（通信エラー）なら送り直さず、印も外さず、運営へ知らせる', async () => {
  const w = world({ fields: paid, mail: (to) => { if (to === CUSTOMER) throw new TypeError('down'); return 202; } }); const r = await runConfirm();
  assert.equal(r.body.confirmationEmail, 'unknown'); assert.equal(toCustomer(w), 1); assert.equal(alerts(w), 1);
  assert.ok(!w.patches.some((p) => p.PaymentEmailSent === false));
});

test('入金確認: お客様にも運営にも届かなければ成功にしない（昇格は残る）', async () => {
  const w = world({ fields: paid, mail: () => 500 }); const r = await runConfirm();
  assert.equal(r.status, 502); assert.equal(r.body.success, false); assert.equal(r.body.promoted, true);
  assert.equal(w.patches[0]['プラン'], 'Premium');
});

test('入金確認: 昇格を止めた知らせが届かなければ 200 を返さない', async () => {
  const skipped = { ...paid, RequestedPlan: '' };
  world({ fields: skipped }); assert.equal((await runConfirm()).status, 200);
  world({ fields: skipped, mail: () => 500 }); assert.equal((await runConfirm()).status, 502);
});

const report = { productName: 'Premium Annual (¥49,800/年)', fullName: '試験 太郎', email: CUSTOMER, transferDate: '2027-01-03', transferTime: '10:00', transferAmount: '49800', transferName: 'シケン タロウ', remarks: '', paymentCompletedConfirm: true, timestamp: '2027-01-03T01:00:00Z' };
const runApply = () => apply({ httpMethod: 'POST', headers: {}, body: JSON.stringify(report) }, {});

test('振込の申込: Airtable に登録できなければ運営へ知らせる。知らせも届かなければ受付完了にしない', async () => {
  const w = world({ fields: {}, airtable: () => 500 }); const r = await runApply();
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(alerts(w), 1);
  const w2 = world({ fields: {}, airtable: () => 500, mail: (_to, s) => (/要手動対応/.test(s) ? 500 : 202) });
  assert.equal((await runApply()).statusCode, 500); assert.equal(alerts(w2), 2);
  const w3 = world({ fields: {} });
  assert.equal((await runApply()).statusCode, 200); assert.equal(alerts(w3), 0);
});

test('お問い合わせの控え: 届けられなければ運営へ 1 通（宛先・本文は載せない）・不明な失敗では控えを送り直さない', async () => {
  const args = { apiKey: 'k', from: 'support@keiba.link', email: CUSTOMER, topic: 'その他', message: '秘密の本文', form: 'contact' };
  const told = []; const tell = async (m) => { told.push(m); };
  let n = 0;
  assert.equal(await copyToAseOrAlert({ ...args, fetchImpl: async () => { n += 1; return { ok: n > 1, status: n > 1 ? 202 : 503 }; } }, tell), true);
  assert.equal(told.length, 0);
  n = 0;
  assert.equal(await copyToAseOrAlert({ ...args, fetchImpl: async () => { n += 1; throw new TypeError('x'); } }, tell), false);
  assert.equal(n, 1); assert.equal(told.length, 1);
  assert.ok(!JSON.stringify(told).includes(CUSTOMER) && !JSON.stringify(told).includes('秘密'));
  assert.equal(await copyToAseOrAlert({ ...args, fetchImpl: async () => ({ ok: false, status: 403 }) }, async () => { throw new Error('x'); }), false);
});
