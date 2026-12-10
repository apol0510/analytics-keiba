/**
 * aseInquiryCopy.test.mjs — 問い合わせの控え（ASE-029）の形と、失敗してもお客様の送信を止めないことを固定する
 * 実行: node --test src/lib/contact/aseInquiryCopy.test.mjs（astro-site 直下）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ASE_INQUIRY_ADDRESS, ASE_INQUIRY_SUBJECT, ASE_COPY_TIMEOUT_MS,
  buildAseInquiryMail, sendAseInquiryCopy,
} from './aseInquiryCopy.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const AT = new Date('2026-12-05T03:04:05.000Z');
const FIELDS = { email: 'customer@example.com', name: '山田', topic: 'プラン・料金', message: '年額の違いを知りたい', form: 'contact', at: AT };

/** console.error を捕まえる（PII が出ていないかを見る） */
async function captureErrors(fn) {
  const orig = console.error;
  const lines = [];
  console.error = (...a) => { lines.push(a.map(String).join(' ')); };
  try { return { result: await fn(), lines }; } finally { console.error = orig; }
}

test('宛先・件名・本文 JSON・計測無効が ASE の受け口の契約どおり', () => {
  const mail = buildAseInquiryMail({ from: 'support@keiba.link', ...FIELDS });
  assert.equal(ASE_INQUIRY_ADDRESS, 'inquiry@reply.ai-membership-cloud.com');
  assert.equal(ASE_INQUIRY_SUBJECT, '[ASE-INQUIRY] analytics-keiba');
  assert.deepEqual(mail.personalizations, [{ to: [{ email: 'inquiry@reply.ai-membership-cloud.com' }], subject: '[ASE-INQUIRY] analytics-keiba' }]);
  assert.deepEqual(mail.from, { email: 'support@keiba.link' });
  assert.equal(mail.content.length, 1);
  assert.equal(mail.content[0].type, 'text/plain');
  assert.deepEqual(JSON.parse(mail.content[0].value), {
    v: 1, business: 'analytics-keiba', email: 'customer@example.com', name: '山田',
    topic: 'プラン・料金', message: '年額の違いを知りたい', form: 'contact', at: '2026-12-05T03:04:05.000Z',
  });
  assert.deepEqual(mail.tracking_settings, { click_tracking: { enable: false }, open_tracking: { enable: false } });
  // ASE の件名の正規表現（intake.ts の INQUIRY_SUBJECT）に一致する
  assert.match(mail.personalizations[0].subject, /^\s*\[ASE-INQUIRY\]\s+([a-z0-9-]+)\s*$/i);
});

test('at を渡さなければ送信時刻の ISO 文字列', () => {
  const { at, ...rest } = FIELDS;
  const body = JSON.parse(buildAseInquiryMail({ from: 'noreply@keiba.link', ...rest }).content[0].value);
  assert.ok(Number.isFinite(Date.parse(body.at)));
  assert.equal(new Date(body.at).toISOString(), body.at);
});

test('SendGrid へ 1 回だけ POST し、成功で true', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 202 }; };
  const ok = await sendAseInquiryCopy({ apiKey: 'k', from: 'noreply@keiba.link', fetchImpl, ...FIELDS, form: 'premium' });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.sendgrid.com/v3/mail/send');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k');
  assert.ok(calls[0].init.signal instanceof globalThis.AbortSignal, '打ち切りの signal を付ける');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.personalizations[0].to[0].email, ASE_INQUIRY_ADDRESS);
  assert.equal(JSON.parse(sent.content[0].value).form, 'premium');
});

test('既定の打ち切りは約 3 秒', () => {
  assert.equal(ASE_COPY_TIMEOUT_MS, 3000);
});

test('応答が返らなければ打ち切って false（例外を投げない・PII を出さない）', async () => {
  const fetchImpl = (_url, { signal }) => new Promise((_res, rej) => {
    signal.addEventListener('abort', () => rej(signal.reason));
  });
  const t0 = Date.now();
  const { result, lines } = await captureErrors(() => sendAseInquiryCopy({ apiKey: 'k', from: 'support@keiba.link', fetchImpl, timeoutMs: 30, ...FIELDS }));
  assert.equal(result, false);
  assert.ok(Date.now() - t0 < 2000);
  assert.deepEqual(lines, ['[ase-copy] failed TimeoutError']);
});

test('SendGrid の失敗・fetch の例外は false（ステータスだけ記録・PII を出さない）', async () => {
  const r1 = await captureErrors(() => sendAseInquiryCopy({ apiKey: 'k', from: 'support@keiba.link', fetchImpl: async () => ({ ok: false, status: 403 }), ...FIELDS }));
  assert.equal(r1.result, false);
  assert.deepEqual(r1.lines, ['[ase-copy] failed 403']);
  const r2 = await captureErrors(() => sendAseInquiryCopy({ apiKey: 'k', from: 'support@keiba.link', fetchImpl: async () => { throw new TypeError('customer@example.com 年額'); }, ...FIELDS }));
  assert.equal(r2.result, false);
  assert.deepEqual(r2.lines, ['[ase-copy] failed TypeError']);
  for (const l of [...r1.lines, ...r2.lines]) {
    assert.ok(!l.includes('customer@example.com') && !l.includes('年額'), l);
  }
});

test('API キーが無い・From が keiba.link でなければ送らない', async () => {
  let called = 0;
  const fetchImpl = async () => { called += 1; return { ok: true, status: 202 }; };
  const a = await captureErrors(() => sendAseInquiryCopy({ apiKey: '', from: 'support@keiba.link', fetchImpl, ...FIELDS }));
  const b = await captureErrors(() => sendAseInquiryCopy({ apiKey: 'k', from: 'x@example.com', fetchImpl, ...FIELDS }));
  assert.equal(a.result, false);
  assert.equal(b.result, false);
  assert.equal(called, 0);
});

test('両 Function が運営への通知の後に控えを送り、From は各 Function の keiba.link 送信元', () => {
  const contact = read('../../../netlify/functions/contact-form.js');
  assert.match(contact, /import \{ sendAseInquiryCopy \} from '\.\.\/\.\.\/src\/lib\/contact\/aseInquiryCopy\.js'/);
  assert.match(contact, /await sendAseInquiryCopy\(\{[\s\S]*?from: SUPPORT_EMAIL,[\s\S]*?topic: v\.topicLabel,[\s\S]*?form: 'contact',/);
  assert.ok(contact.indexOf('to: ADMIN_EMAIL') < contact.indexOf('await sendAseInquiryCopy('), '管理者通知の後');

  const premium = read('../../../netlify/functions/premium-plus-contact.js');
  assert.match(premium, /import \{ sendAseInquiryCopy \} from '\.\.\/\.\.\/src\/lib\/contact\/aseInquiryCopy\.js'/);
  assert.match(premium, /await sendAseInquiryCopy\(\{[\s\S]*?from: FROM_EMAIL,[\s\S]*?topic: subject,[\s\S]*?form: 'premium',/);
  assert.ok(premium.indexOf('JSON.stringify(adminEmailData)') < premium.indexOf('await sendAseInquiryCopy('), '管理者通知の後');
});
