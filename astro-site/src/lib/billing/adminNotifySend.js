/**
 * adminNotifySend.js — 決済の管理者通知の送信（1 回だけやり直し、届かなければ記録して false を返す）。
 * 以前は失敗を握りつぶしていて、「支払い済み・権限は未変更」の知らせが消えても誰も気づけなかった（2027-01-02）。
 * 顧客のメールアドレス・カード情報はログに出さない（種類と理由だけ）。
 */
export function logNotifyFailure(channel, kind, reason) {
  console.error(JSON.stringify({ event: 'admin_notify_failed', channel, kind, reason: String(reason).slice(0, 80) }));
}

export async function sendWithRetry(doSend, msg, channel, kind) {
  let last;
  for (let i = 0; i < 2; i += 1) {
    try { await doSend(msg); return true; } catch (e) { last = e; }
  }
  logNotifyFailure(channel, kind, last?.code || last?.name || 'send_failed');
  return false;
}
