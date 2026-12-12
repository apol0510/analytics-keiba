/**
 * paddleDunningMail.js — Paddle の自動更新で支払いが失敗した（past_due）会員への、お支払い方法の更新のご案内（本人宛・1 期間 1 通）。
 *
 * Paddle Billing は Retain を使わない限り、更新の支払い失敗を顧客へ知らせず再試行するだけ（最大 30 日で解約）。
 * AK の有効期限は past_due では延びないので、案内がないと会員は理由が分からないまま見られなくなる。
 * → 中立サイトの照会結果（購読の写し）が past_due のとき、本番がこの 1 通を送る。
 *
 * - 送るのは 1 購読・1 請求期間につき 1 回（Redis の SET NX）。送信に失敗したら印を消し、次の通知で送り直す。
 * - リンク先は TIROL DATA LABO の Paddle カスタマーポータル（購入時のメールアドレスと確認コードでログイン → お支払い方法の更新）。
 *   一時 URL（management_urls・portal session）はメールに載せない（有効期限があるため）。
 * - メールアドレスはログに出さない。
 */
import sgMail from '@sendgrid/mail';
import { SUPPORT_EMAIL } from '../../../../netlify/functions/config/email-config.js';

export const PADDLE_CUSTOMER_PORTAL_URL = 'https://customer-portal.paddle.com/cpl_01m4pwvjzy7sfawk24cpjbkgnw';
export const DUNNING_MARK_TTL_SECONDS = 45 * 24 * 60 * 60;
export const dunningMarkKey = (subId, periodStartsAt) => `ak:paddle:dunning:${subId}:${periodStartsAt || 'na'}`;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const DUNNING_SUBJECT = '【KEIBA Analytics】お支払い方法のご確認をお願いします';

/** 本文（HTML）。全文は PR に固定してある */
export function buildPaddleDunningHtml() {
  return `
<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; line-height: 1.7;">
  <p>いつも KEIBA Analytics をご利用いただきありがとうございます。</p>
  <p>自動更新プランの今回のお支払いを、ご登録のカードで完了できませんでした。</p>
  <p>下のボタンからお支払い方法を更新いただくと、引き続き Premium をご利用いただけます。</p>
  <p style="text-align: center; margin: 28px 0;">
    <a href="${PADDLE_CUSTOMER_PORTAL_URL}" style="display: inline-block; background: #2563eb; color: #ffffff; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: bold;">お支払い方法を更新する</a>
  </p>
  <p style="font-size: 14px;">ご購入時のメールアドレスを入力すると、確認コードが届きます。ログイン後の画面でカードを変更できます。</p>
  <p>ご不明な点は、このメールにご返信ください。</p>
</div>`;
}

/** SendGrid で 1 通送る（本番の既定）。失敗は呼び出し側で印を戻す */
export async function sendPaddleDunningEmail(env, email) {
  sgMail.setApiKey(env.SENDGRID_API_KEY);
  await sgMail.send({
    to: email,
    from: { email: SUPPORT_EMAIL, name: 'KEIBA Analytics サポート' },
    replyTo: SUPPORT_EMAIL,
    subject: DUNNING_SUBJECT,
    html: buildPaddleDunningHtml(),
    trackingSettings: { clickTracking: { enable: false, enableText: false }, openTracking: { enable: false } },
  });
}

/**
 * past_due の購読の写し 1 件について、案内を 1 回だけ送る（best effort・反映は止めない）。
 * @returns {'sent'|'already_sent'|'no_email'|'mail_disabled'|'send_failed'}
 */
export async function notifyPaddlePastDueOnce({ env, redis, sub, email, send = sendPaddleDunningEmail, notify = async () => {} }) {
  if (!EMAIL_RE.test(String(email || '').trim())) return 'no_email';
  if (send === sendPaddleDunningEmail && !env?.SENDGRID_API_KEY) return 'mail_disabled';
  const key = dunningMarkKey(sub.id, sub.periodStartsAt);
  const got = await redis(['SET', key, '1', 'NX', 'EX', String(DUNNING_MARK_TTL_SECONDS)]);
  if (got !== 'OK') return 'already_sent';
  try {
    await send(env, String(email).trim());
  } catch {
    try { await redis(['DEL', key]); } catch { /* 印が残ると次の通知で送らない＝再送されないだけ */ }
    console.error(JSON.stringify({ event: 'paddle_dunning_mail_failed', sub: sub.id }));
    return 'send_failed';
  }
  await notify('subscription_past_due', { provider: 'paddle', paymentId: sub.id, recordId: sub.recordId });
  console.log(JSON.stringify({ event: 'paddle_dunning_mail_sent', sub: sub.id }));
  return 'sent';
}
