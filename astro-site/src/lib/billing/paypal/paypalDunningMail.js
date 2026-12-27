/**
 * paypalDunningMail.js — PayPal の自動更新で支払いが失敗した会員への、お支払い方法の更新のご案内（本人宛・失敗が続く間に 1 通）。
 *
 * PayPal は失敗を通知（BILLING.SUBSCRIPTION.PAYMENT.FAILED）で加盟店へ知らせ、5 日おきに再試行する。
 * AK の有効期限は支払い失敗では延びないので、案内がないと会員は理由が分からないまま見られなくなる。
 *
 * - 1 購読・1 回の失敗の続きにつき 1 通（Redis の SET NX。鍵は最後に成功した支払いの日時＝回復すると次の失敗でまた 1 通）。
 *   送信に失敗したら印を消し、次の通知で送り直す。
 * - 送るのは、その会員の今の購読、または今の期間の終わりから請求が始まる購読（deferredStartFor）だけ。
 *   すぐ請求の新規の申込は対象外（未ログインの入力メールは本人確認前なので送らない）。
 * - メールアドレスはログに出さない。
 */
import sgMail from '@sendgrid/mail';
import { SUPPORT_EMAIL } from '../../../../netlify/functions/config/email-config.js';

/** PayPal の「自動支払い」（ログイン後にお支払い方法を変更できる固定の画面） */
export const PAYPAL_AUTOPAY_URL = 'https://www.paypal.com/myaccount/autopay/';
export const DUNNING_SUBJECT = '【KEIBA Analytics】お支払い方法のご確認をお願いします';
export const DUNNING_MARK_TTL_SECONDS = 400 * 24 * 60 * 60; // 年額でも次の更新まで残す
export const dunningMarkKey = (sub) => `ak:paypal:dunning:${sub.id}:${sub.lastPayment ? sub.lastPayment.time.toISOString() : 'first'}`;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFERRED_MIN_MS = 60 * 60 * 1000;
const isTruthy = (v) => v === true || v === 1 || /^(true|1|yes)$/i.test(String(v ?? '').trim());

/** 失敗の通知 1 件について、この会員へ案内するか（純粋）*/
export function shouldSendDunning({ fields = {}, sub, owned = false, failedAt }) {
  if (!['ACTIVE', 'SUSPENDED'].includes(sub?.status)) return false;
  if (isTruthy(fields.WithdrawalRequested)) return false;
  const at = failedAt ? new Date(failedAt) : null;
  if (!at || Number.isNaN(at.getTime())) return false;
  if (sub.lastPayment && at <= sub.lastPayment.time) return false; // 遅れて届いた通知（もう支払い済み）
  if (owned) return String(fields.PaymentMethod || '').trim().toLowerCase() === 'paypal';
  return !sub.lastPayment && Boolean(sub.startTime && sub.createTime && sub.startTime - sub.createTime >= DEFERRED_MIN_MS);
}

/** 本文（HTML）。全文は PR に固定してある */
export function buildPaypalDunningHtml() {
  return `
<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; line-height: 1.7;">
  <p>いつも KEIBA Analytics をご利用いただきありがとうございます。</p>
  <p>自動更新プランの今回のお支払いを、PayPal にご登録のお支払い方法で完了できませんでした。</p>
  <p>下のボタンからお支払い方法を更新いただくと、引き続きご利用いただけます。</p>
  <p style="text-align: center; margin: 28px 0;">
    <a href="${PAYPAL_AUTOPAY_URL}" style="display: inline-block; background: #2563eb; color: #ffffff; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: bold;">お支払い方法を更新する</a>
  </p>
  <p style="font-size: 14px;">PayPal にログインし、「自動支払い」の一覧から今回のご契約を選ぶと、お支払い方法を変更できます。</p>
  <p>ご不明な点は、このメールにご返信ください。</p>
</div>`;
}

/** SendGrid で 1 通送る（本番の既定）。失敗は呼び出し側で印を戻す */
export async function sendPaypalDunningEmail(env, email) {
  sgMail.setApiKey(env.SENDGRID_API_KEY);
  await sgMail.send({
    to: email,
    from: { email: SUPPORT_EMAIL, name: 'KEIBA Analytics サポート' },
    replyTo: SUPPORT_EMAIL,
    subject: DUNNING_SUBJECT,
    html: buildPaypalDunningHtml(),
    trackingSettings: { clickTracking: { enable: false, enableText: false }, openTracking: { enable: false } },
  });
}

/**
 * 案内を 1 回だけ送る（best effort・通知の反映は止めない）。
 * @returns {Promise<'sent'|'already_sent'|'no_email'|'mail_disabled'|'send_failed'>}
 */
export async function notifyPaypalPaymentFailedOnce({ env, redis, sub, email, send = sendPaypalDunningEmail, notify = async () => {} }) {
  const to = String(email || '').trim();
  if (!EMAIL_RE.test(to)) return 'no_email';
  if (send === sendPaypalDunningEmail && !env?.SENDGRID_API_KEY) return 'mail_disabled';
  const key = dunningMarkKey(sub);
  try {
    if (await redis(['SET', key, '1', 'NX', 'EX', String(DUNNING_MARK_TTL_SECONDS)]) !== 'OK') return 'already_sent';
  } catch { return 'send_failed'; }
  try {
    await send(env, to);
  } catch {
    try { await redis(['DEL', key]); } catch { /* 印が残ると再送されないだけ */ }
    console.error(JSON.stringify({ event: 'paypal_dunning_mail_failed', sub: sub.id }));
    return 'send_failed';
  }
  await notify('subscription_payment_failed', { provider: 'paypal', paymentId: sub.id, recordId: sub.recordId });
  console.log(JSON.stringify({ event: 'paypal_dunning_mail_sent', sub: sub.id }));
  return 'sent';
}
