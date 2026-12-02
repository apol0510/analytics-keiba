/**
 * pointsIdentity.js — ポイントを受け取る本人の確認（docs/POINTS_V2.md §3）。
 *
 * - 有料会員: 有料セッション `ak_session`（署名検証のみ・Airtable を読まない）。
 * - 無料会員: メールのリンクで一度確かめた署名付き Cookie `ak_pts`（400 日・訪問で延長）。
 *   🔴 メールアドレスの入力だけのログインでは付与しない（他の会員への誤付与を防ぐ）。
 * - `ak_pts` は閲覧権限に使わない（ポイントの本人確認だけ）。
 *
 * 署名鍵は SESSION_SIGNING_SECRET を用途の接頭辞で分けて使う（`ak_pts.v1.`）。Edge / Function 共通（subtle のみ）。
 */
import { verifySession } from '../auth/session.js';
import { readSessionCookie } from '../auth/sessionCookie.js';
import { signHmac, verifyHmac, checkSecret } from '../auth/sessionCrypto.js';
import { utf8ToBase64url, base64urlToUtf8 } from '../auth/encoding.js';

export const POINTS_COOKIE_NAME = 'ak_pts';
export const POINTS_COOKIE_MAX_AGE_SEC = 400 * 24 * 60 * 60;
const PURPOSE = 'ak_pts.v1.';
const RID_RE = /^rec[A-Za-z0-9]{14}$/;

export function readCookie(cookieHeader, name) {
  for (const part of String(cookieHeader || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim();
      return v || null;
    }
  }
  return null;
}

export async function signPointsToken({ rid, secret, nowMs }) {
  if (!RID_RE.test(String(rid || ''))) throw new Error('invalid_record_id');
  const payload = utf8ToBase64url(JSON.stringify({ v: 1, sub: rid, iat: nowMs, exp: nowMs + POINTS_COOKIE_MAX_AGE_SEC * 1000 }));
  const sig = await signHmac({ secret, signingInput: PURPOSE + payload });
  return `${payload}.${sig}`;
}

export async function verifyPointsToken({ token, secret, nowMs }) {
  try {
    if (!checkSecret(secret).ok || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const ok = await verifyHmac({ secret, signingInput: PURPOSE + parts[0], signatureB64url: parts[1] });
    if (!ok) return null;
    const p = JSON.parse(base64urlToUtf8(parts[0]));
    if (p.v !== 1 || !RID_RE.test(String(p.sub || '')) || !(p.exp > nowMs)) return null;
    return { rid: p.sub, iat: p.iat, exp: p.exp };
  } catch {
    return null;
  }
}

export function buildPointsCookie(token, { secure = true } = {}) {
  return `${POINTS_COOKIE_NAME}=${token}; Max-Age=${POINTS_COOKIE_MAX_AGE_SEC}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/**
 * Cookie ヘッダから本人を決める。有料セッションを優先する。
 * @returns {Promise<{ rid: string, memberType: 'paid'|'free', via: 'session'|'points', refresh?: boolean } | null>}
 */
export async function resolvePointsMember({ cookieHeader, secret, nowMs }) {
  const s = readSessionCookie(cookieHeader || '');
  if (s) {
    const v = await verifySession({ token: s, secret, now: nowMs });
    if (v.ok && RID_RE.test(String(v.payload?.sub || ''))) return { rid: v.payload.sub, memberType: 'paid', via: 'session' };
  }
  const p = readCookie(cookieHeader, POINTS_COOKIE_NAME);
  if (p) {
    const v = await verifyPointsToken({ token: p, secret, nowMs });
    // 発行から 1 日以上たっていれば訪問で延長する（400 日の上限を保つ）
    if (v) return { rid: v.rid, memberType: 'free', via: 'points', refresh: nowMs - v.iat > 24 * 60 * 60 * 1000 };
  }
  return null;
}
