/**
 * ownerCodeApi.js — KEIBA OWNER 割引コード（発行・確認・確定・取消）。docs/POINTS_V2.md §7（AK・KI 共通の契約）。
 *
 * 🔴 KO には割引額・ポイント数・状態だけを返す。会員の情報（メール・氏名・recordId）は返さない。
 * 🔴 確定・取消は KO の署名（HMAC-SHA256・時刻のずれ 300 秒まで）を確かめてから。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createPointsLedger } from './pointsLedger.js';
import { normalizeOwnerCode, ownerDiscount } from './pointsRules.js';

export const SETTLE_MAX_SKEW_SEC = 300;
const ORDER_RE = /^[\x21-\x7e]{1,100}$/; // KO の注文 ID（1〜100 文字・KI と同じ）

export function publicCodeView(c, nowMs, source = 'ak') {
  const live = c.status === 'reserved' && c.expiresAtMs > nowMs;
  const status = c.status === 'reserved' && !live ? 'expired' : c.status;
  return {
    valid: live, code: c.code, source, points: c.points, discount: ownerDiscount(c.points).discountYen,
    status, expiresAt: new Date(c.expiresAtMs + 9 * 3600e3).toISOString().replace('Z', '+09:00').replace(/\.\d{3}/, ''),
  };
}

/** GET owner-reward-code?code= */
export async function lookupOwnerCode({ cmd, code, nowMs }) {
  const norm = normalizeOwnerCode(code);
  if (!norm || !norm.startsWith('AK-')) return { status: 400, body: { valid: false, error: 'invalid_code' } };
  const c = await createPointsLedger({ cmd }).readCode(norm);
  if (!c) return { status: 404, body: { valid: false, error: 'not_found' } };
  return { status: 200, body: publicCodeView(c, nowMs) };
}

export function signSettle(secret, ts, body) {
  return createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
}

export function verifySettleSignature({ secret, timestamp, signature, rawBody, nowMs }) {
  if (!secret || secret.length < 32) return { ok: false, reason: 'secret_missing' };
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > SETTLE_MAX_SKEW_SEC) return { ok: false, reason: 'stale' };
  const want = Buffer.from(signSettle(secret, ts, rawBody), 'hex');
  const got = Buffer.from(String(signature || ''), 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return { ok: false, reason: 'bad_signature' };
  return { ok: true };
}

/** POST owner-reward-settle（KO → AK） */
export async function settleOwnerCode({ cmd, secret, headers, rawBody, nowMs }) {
  const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const sig = verifySettleSignature({ secret, timestamp: h['x-ko-timestamp'], signature: h['x-ko-signature'], rawBody, nowMs });
  if (!sig.ok) return { status: sig.reason === 'secret_missing' ? 503 : 401, body: { ok: false, error: sig.reason } };
  let req;
  try { req = JSON.parse(rawBody); } catch { return { status: 400, body: { ok: false, error: 'bad_json' } }; }
  const code = normalizeOwnerCode(req.code);
  const orderId = String(req.orderId || '');
  if (!code || !code.startsWith('AK-') || !ORDER_RE.test(orderId) || !['confirm', 'cancel'].includes(req.action)) {
    return { status: 400, body: { ok: false, error: 'bad_request' } };
  }
  const L = createPointsLedger({ cmd });
  if (req.action === 'confirm') {
    const r = await L.confirmCode({ code, orderId, nowMs });
    if (r.ok) return { status: 200, body: { ok: true, code, status: 'used', points: r.points, discount: r.points } };
    const map = { not_found: 404, conflict: 409, expired: 410, not_reserved: 410 };
    return { status: map[r.reason] || 409, body: { ok: false, code, error: r.reason, status: r.status || undefined } };
  }
  const r = await L.releaseCode({ code, reason: 'cancel', orderId, nowMs });
  if (r.ok) return { status: 200, body: { ok: true, code, status: r.status, points: r.points } };
  return { status: r.reason === 'not_found' ? 404 : 409, body: { ok: false, code, error: r.reason } };
}
