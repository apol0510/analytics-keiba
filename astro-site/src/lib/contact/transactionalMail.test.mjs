import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { TRANSACTIONAL_MAIL_SETTINGS } from '../mail/transactionalSettings.js';

const ROOT = new URL('../../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');

/** 本人の手続きのメール。配信停止中でも届ける */
const TRANSACTIONAL = [
  'netlify/functions/bank-transfer-application.js', 'netlify/functions/confirm-bank-payment.js',
  'netlify/functions/contact-form.js', 'netlify/functions/offer-application.js', 'netlify/functions/point-exchange.js',
  'netlify/functions/premium-plus-contact.js', 'netlify/functions/request-email-change.js',
  'netlify/functions/send-magic-link.js', 'netlify/functions/send-payment-confirmation-auto.js',
  'src/lib/billing/withdrawalMail.js', 'src/lib/membership/welcomeEmail.js', 'src/lib/payments/paymentEmailDeps.js',
  'src/lib/points/pointsFunctionSupport.js', 'src/lib/premiumPlus/premiumPlusMail.js',
];
/** お知らせ・割引の案内（配信停止を守る）と、運営宛ての通知 */
const MARKETING_OR_INTERNAL = new Set([
  'netlify/functions/cron-sendgrid-selection-watch.js',
  'netlify/functions/domain-protection-alert.js',
  'netlify/functions/execute-scheduled-emails-background.js',
  'netlify/functions/expiry-notification.js',
  'netlify/functions/expiry-warning-notification.js',
  'netlify/functions/marketing-campaign-dispatch.js',
  'netlify/functions/send-newsletter-worker-background.js',
  'netlify/functions/send-newsletter.js',
  'src/lib/billing/cardNotify.js',
  'src/lib/billing/stripeNotify.js',
  'src/lib/contact/aseInquiryCopy.js',
  'src/lib/crm/segmentInputs.js',
  'src/lib/marketing/lightRenewal/lightRenewalRunner.js',
  'src/lib/marketing/sendgridMarketingApi.js',
  'src/lib/marketing/weeklyMailSend.js',
  'src/lib/resend-utils.js',
]);

const SENDS = /v3\/mail\/send|sgMail\.send\(/;
const files = ['netlify/functions', 'src/lib'].flatMap((d) => readdirSync(new URL(d + '/', ROOT), { recursive: true })
  .map(String).filter((f) => /\.(js|mjs|cjs|ts)$/.test(f) && !/test|fake/i.test(f)).map((f) => `${d}/${f}`));

test('外すのは配信停止だけ（不達・迷惑メール報告の抑止は残す）', () => {
  assert.deepEqual(TRANSACTIONAL_MAIL_SETTINGS, { bypass_unsubscribe_management: { enable: true } });
});

test('手続きのメールは配信停止中でも届く設定で送る', () => {
  for (const f of TRANSACTIONAL) {
    const s = read(f);
    assert.match(s, /(mail_settings|mailSettings): TRANSACTIONAL_MAIL_SETTINGS|\.\.\.TRANSACTIONAL_MAIL_SETTINGS/, f);
    assert.doesNotMatch(s, /bypass_list_management: *\{/, `${f}: SendGrid は bypass_list_management との同時指定を 400 で拒否する`);
  }
});

test('お知らせ・割引の案内は配信停止を守る', () => {
  for (const f of MARKETING_OR_INTERNAL) assert.doesNotMatch(read(f), /TRANSACTIONAL_MAIL_SETTINGS|bypass_unsubscribe_management/, f);
});

test('メールを送るファイルは必ずどちらかに分類する（新しい送信の付け忘れを止める）', () => {
  const unknown = files.filter((f) => SENDS.test(read(f)) && !TRANSACTIONAL.includes(f) && !MARKETING_OR_INTERNAL.has(f));
  assert.deepEqual(unknown, []);
});
