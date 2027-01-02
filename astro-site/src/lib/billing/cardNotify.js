/**
 * cardNotify.js — カード決済（決済会社共通）の管理者通知（support@ 宛て・best effort）。
 * 顧客には送らない（誤通知を作らない。顧客への完了案内は決済会社の完了メールと決済完了画面）。
 * テスト環境では件名に [テスト] を付ける。カード情報・メールアドレスは載せない（recordId と決済 ID だけ）。
 */
import sgMail from '@sendgrid/mail';
import { logNotifyFailure, sendWithRetry } from './adminNotifySend.js';

const ADMIN_EMAIL = 'support@keiba.link';
const FROM_EMAIL = 'noreply@keiba.link';
const LABEL = { paddle: 'Paddle', paypal: 'PayPal' };
const TEXT = {
  granted: 'カード決済で Premium を反映しました（作業は不要）。',
  refunded: '全額返金・取消・チャージバックを受け、付与前の状態へ戻しました（作業は不要）。',
  conflict: '決済は成功しましたが、権限は変更していません。返金をご判断ください。',
  refund_conflict: '返金を受けましたが、付与後に別の変更があるため権限を戻していません。手動で確認してください。',
  refund_of_conflict: '権限を変更しなかった決済（要返金判断）の返金を受けました。権限の変更はありません（作業は不要）。',
  partial_refund: '一部返金を受けました。権限は変更していません。必要なら手動で調整してください。',
  mismatch: '決済会社の照会結果が申込と一致しません。権限は変更していません。',
  subscription_attached: '月額の定期課金の新規契約がありました。Premium を反映済みです（毎月の決済で自動延長・作業は不要）。',
  subscription_conflict: '月額の定期課金が成立しましたが、権限は変更していません（二重契約・買い切り会員・期間の長い契約など）。解約・返金をご判断ください。',
  subscription_refunded: '月額の定期課金で返金・取消を受けました。月額は自動で権限を戻しません。必要なら会員の有効期限を確認してください。',
  subscription_duplicate_cancelled: '同じ会員の 2 件目の月額の購読（置き換えた古い申込・二重の申込）を自動で解約しました。請求前のため返金はありません。権限は変更していません（作業は不要）。',
  subscription_duplicate_refunded: '同じ会員の 2 件目の月額の購読を自動で解約し、請求済みの分を全額返金しました。権限は変更していません（作業は不要）。',
  subscription_duplicate_refund_failed: '同じ会員の 2 件目の月額の購読を解約しましたが、返金を完了できませんでした（自動で再試行します）。続く場合は PayPal の管理画面で返金してください。',
  subscription_withdrawn: '月額会員がマイページから退会しました。購読は即時解約・有料権限は停止済みです（作業は不要）。',
  subscription_withdraw_write_failed: '退会で PayPal の購読は解約しましたが、Customers への書込みに失敗しました。解約の通知で退会状態へ収束するはずです。WithdrawalRequested / 有効期限 を確認してください。',
};

export function makeCardNotifier(env, { mode = 'test', provider, send } = {}) {
  const key = env.SENDGRID_API_KEY;
  const doSend = send || (key ? (msg) => { sgMail.setApiKey(key); return sgMail.send(msg); } : null);
  return async function notify(kind, d = {}) {
    if (!doSend) { logNotifyFailure('card', kind, 'not_configured'); return false; }
    const p = LABEL[d.provider || provider] || String(d.provider || provider || '');
    const prefix = mode === 'live' ? '' : '[テスト] ';
    const lines = [`[${p}] ${TEXT[kind] || `要確認: ${kind}`}`, ''];
    if (d.reason) lines.push(`理由: ${d.reason}`);
    if (d.productId) lines.push(`商品: ${d.productId}`);
    if (d.expiration) lines.push(`有効期限: ${d.expiration}`);
    if (d.paymentId || d.orderId) lines.push(`決済: ${d.paymentId || d.orderId}`);
    if (d.recordId) lines.push(`Airtable: https://airtable.com/apptmQUPAlgZMmBC9/tblKnZyqaZiwILaWQ/${d.recordId}`);
    // 通知の失敗で反映を止めない。届いたかどうかは呼び出し側へ返す
    return sendWithRetry(doSend, { to: ADMIN_EMAIL, from: FROM_EMAIL, subject: `${prefix}【Analytics】カード決済（${p}）: ${kind}`, text: lines.join('\n') }, 'card', kind);
  };
}
