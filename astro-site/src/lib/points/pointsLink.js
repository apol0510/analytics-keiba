/**
 * pointsLink.js — 無料会員がログインポイントを受け取り始めるための、メールでの本人確認（docs/POINTS_V2.md §3）。
 *
 * 1. マイページで「ポイントの受け取りを始める」→ requestPointsLink（登録のメールへリンク）
 * 2. メールのリンク → /points/start/ の画面で本人がボタンを押す → verifyPointsLink → ak_pts Cookie
 *    （リンク検査ボットの先読みで消費されないよう、GET では消費しない＝ログインリンクと同じ考え方）
 *
 * 🔴 登録の有無を応答で区別しない（会員の列挙をさせない）。メール・トークンをログに出さない。
 */
import { createHash, randomBytes } from 'node:crypto';
import { resolveMembership } from '../auth/memberResolution.js';
import { pointsKeys } from './pointsLedger.js';
import { signPointsToken, buildPointsCookie } from './pointsIdentity.js';

export const POINTS_LINK_TTL_SEC = 30 * 60;
export const POINTS_LINK_MAX_PER_HOUR = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

export const GENERIC_SENT_MESSAGE = 'ご登録のメールアドレスへ、ポイントの受け取りを始めるリンクをお送りしました。メールのボタンを押してください。';

/**
 * @param {{ email: string, cmd: Function, findCustomersByEmail: (email: string) => Promise<{id: string, fields: object}[]>,
 *   sendMail: (msg: { to: string, name: string, url: string }) => Promise<void>, nowMs: number, siteBase: string }} d
 */
export async function requestPointsLink(d) {
  const email = String(d.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return { status: 400, body: { ok: false, error: 'invalid_email' } };
  const k = pointsKeys();
  const rl = k.linkRate(sha256(email));
  const n = Number(await d.cmd(['INCR', rl]));
  if (n === 1) await d.cmd(['EXPIRE', rl, '3600']);
  const generic = { status: 200, body: { ok: true, message: GENERIC_SENT_MESSAGE } };
  if (n > POINTS_LINK_MAX_PER_HOUR) return generic;
  const recs = await d.findCustomersByEmail(email);
  if (!Array.isArray(recs) || recs.length !== 1) return generic; // 未登録・重複は送らない（応答は同じ）
  const rec = recs[0];
  const m = resolveMembership({ fields: rec.fields || {}, recordId: rec.id, now: d.nowMs });
  if (m.memberType === 'denied') return generic;
  const token = randomBytes(32).toString('base64url');
  await d.cmd(['SET', k.link(sha256(token)), rec.id, 'EX', String(POINTS_LINK_TTL_SEC)]);
  const name = String(rec.fields?.['氏名'] || '').trim() || 'お客様';
  await d.sendMail({ to: email, name, url: `${d.siteBase}/points/start/?t=${encodeURIComponent(token)}` });
  return generic;
}

/** 本人がボタンを押したとき（POST）。トークンは 1 回だけ使える */
export async function verifyPointsLink({ token, cmd, secret, nowMs, secure = true }) {
  const t = String(token || '');
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(t)) return { status: 400, body: { ok: false, error: 'invalid' } };
  const rid = await cmd(['GETDEL', pointsKeys().link(sha256(t))]);
  if (!rid) return { status: 410, body: { ok: false, error: 'expired' } };
  const cookie = buildPointsCookie(await signPointsToken({ rid, secret, nowMs }), { secure });
  return { status: 200, headers: { 'Set-Cookie': cookie }, body: { ok: true } };
}

export function pointsLinkEmail({ name, url }) {
  const subject = '【KEIBA Analytics】ログインポイントの受け取りを始める';
  const text = [
    `${name} 様`, '',
    '下のリンクを開き、表示された画面の「受け取りを始める」を押してください。',
    'この端末で、朝・昼・夜のログインポイントが毎日貯まるようになります。', '',
    url, '',
    `このリンクは${POINTS_LINK_TTL_MINUTES()}分間有効です。お心当たりがない場合は、このメールを破棄してください。`,
  ].join('\n');
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Noto Sans JP',sans-serif;max-width:560px;margin:0 auto;padding:20px;background:#f8fafc">
<div style="background:#fff;border-radius:12px;padding:28px">
<h2 style="color:#1e40af;margin:0 0 12px;font-size:22px">ログインポイントの受け取りを始める</h2>
<p style="color:#334155;font-size:15px;line-height:1.7">${esc(name)} 様</p>
<p style="color:#334155;font-size:15px;line-height:1.7">下のボタンを押し、開いた画面で「受け取りを始める」を押してください。<br>この端末で、朝・昼・夜のログインポイントが毎日貯まるようになります。</p>
<p style="text-align:center;margin:28px 0"><a href="${esc(url)}" style="display:inline-block;background:#f59e0b;color:#fff;padding:14px 30px;border-radius:999px;text-decoration:none;font-weight:700">受け取りを始める</a></p>
<p style="color:#64748b;font-size:13px;line-height:1.6">このリンクは${POINTS_LINK_TTL_MINUTES()}分間有効です。お心当たりがない場合は、このメールを破棄してください。</p>
</div></div>`;
  return { subject, text, html };
}

function POINTS_LINK_TTL_MINUTES() { return POINTS_LINK_TTL_SEC / 60; }
