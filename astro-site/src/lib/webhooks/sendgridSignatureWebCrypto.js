/**
 * sendgridSignatureWebCrypto.js — SendGrid Event Webhook 署名検証の **WebCrypto 版**（Edge 用）。
 *
 * Node 版 `sendgridSignature.js`（`node:crypto` の createVerify）と**同じ規則**で判定する:
 *   - 署名対象は `timestamp.trim() + rawBody`（受信したままの body。再直列化しない）
 *   - 署名は base64 の DER ECDSA（P-256 / SHA-256）、鍵は base64 の SPKI(DER)
 *   - 鍵が無い・壊れている・署名が無い・timestamp が無い / 数値でない / 許容窓の外 → ok=false
 *   - 判定不能（例外）も ok=false（fail closed）。理由コードは Node 版と同じ集合
 *
 * 一致は `sendgridSignatureWebCrypto.test.mjs` が**同じ鍵・同じ署名ベクタ**で Node 版と突き合わせて固定する。
 *
 * ⚠️ 結果に鍵・署名・timestamp・body の値を含めない（reason コードだけ）。
 */

import {
  SIGNATURE_REASON, DEFAULT_MAX_SKEW_SEC, verifyTimestamp,
} from './sendgridSignature.js';

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim() !== '';
}

/** base64 → Uint8Array。読めなければ null（例外を外へ出さない） */
export function base64ToBytes(b64) {
  try {
    const bin = atob(String(b64).trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** DER の長さ（短形式 / 長形式 1〜2 byte）を読む。読めなければ null */
function readDerLength(bytes, pos) {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  if (first < 0x80) return { len: first, next: pos + 1 };
  const n = first & 0x7f;
  if (n === 0 || n > 2 || pos + n >= bytes.length) return null;
  let len = 0;
  for (let i = 1; i <= n; i += 1) len = (len << 8) | bytes[pos + i];
  return { len, next: pos + 1 + n };
}

/** INTEGER を 32 byte の符号なし big-endian へ。収まらなければ null */
function derIntegerTo32(bytes) {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  const v = bytes.subarray(start);
  if (v.length > 32 || v.length === 0) return null;
  const out = new Uint8Array(32);
  out.set(v, 32 - v.length);
  return out;
}

/**
 * DER の ECDSA 署名（SEQUENCE { INTEGER r, INTEGER s }）→ WebCrypto の raw（r||s・64 byte）。
 * 形が崩れていれば null。
 */
export function derSignatureToRaw(der) {
  if (!(der instanceof Uint8Array) || der.length < 8) return null;
  if (der[0] !== 0x30) return null;
  const seq = readDerLength(der, 1);
  if (!seq || seq.next + seq.len !== der.length) return null;
  let pos = seq.next;
  const ints = [];
  for (let k = 0; k < 2; k += 1) {
    if (der[pos] !== 0x02) return null;
    const l = readDerLength(der, pos + 1);
    if (!l || l.len === 0 || l.next + l.len > der.length) return null;
    ints.push(der.subarray(l.next, l.next + l.len));
    pos = l.next + l.len;
  }
  if (pos !== der.length) return null;
  const r = derIntegerTo32(ints[0]);
  const s = derIntegerTo32(ints[1]);
  if (!r || !s) return null;
  const raw = new Uint8Array(64);
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

/** base64 SPKI → CryptoKey。壊れていれば reason を返す */
export async function importVerificationKey(publicKeyBase64, subtle = globalThis.crypto && globalThis.crypto.subtle) {
  if (!isNonEmptyString(publicKeyBase64)) return { ok: false, reason: SIGNATURE_REASON.KEY_MISSING };
  const der = base64ToBytes(publicKeyBase64);
  if (!der || der.length === 0) return { ok: false, reason: SIGNATURE_REASON.KEY_INVALID };
  try {
    const key = await subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return { ok: true, key };
  } catch {
    return { ok: false, reason: SIGNATURE_REASON.KEY_INVALID };
  }
}

/**
 * 署名を検証する（Node 版 `verifySendgridEventWebhookSignature` と同じ順序・同じ理由コード）。
 *
 * @returns {Promise<{ok: true} | {ok: false, reason: string}>}
 */
export async function verifySendgridEventWebhookSignatureWebCrypto({
  publicKeyBase64,
  signatureBase64,
  timestamp,
  rawBody,
  nowMs = Date.now(),
  maxSkewSec = DEFAULT_MAX_SKEW_SEC,
  subtle = globalThis.crypto && globalThis.crypto.subtle,
}) {
  if (!subtle) return { ok: false, reason: SIGNATURE_REASON.VERIFY_ERROR };
  const parsed = await importVerificationKey(publicKeyBase64, subtle);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  if (!isNonEmptyString(signatureBase64)) return { ok: false, reason: SIGNATURE_REASON.SIGNATURE_MISSING };
  if (typeof rawBody !== 'string') return { ok: false, reason: SIGNATURE_REASON.BODY_MISSING };

  const ts = verifyTimestamp({ timestamp, nowMs, maxSkewSec });
  if (!ts.ok) return { ok: false, reason: ts.reason };

  try {
    const der = base64ToBytes(signatureBase64);
    if (!der || der.length === 0) return { ok: false, reason: SIGNATURE_REASON.SIGNATURE_MISMATCH };
    const raw = derSignatureToRaw(der);
    // Node 版は壊れた DER で verify が throw → VERIFY_ERROR。同じ扱いにする
    if (!raw) return { ok: false, reason: SIGNATURE_REASON.VERIFY_ERROR };
    const data = new TextEncoder().encode(timestamp.trim() + rawBody);
    const valid = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, parsed.key, raw, data);
    return valid ? { ok: true } : { ok: false, reason: SIGNATURE_REASON.SIGNATURE_MISMATCH };
  } catch {
    return { ok: false, reason: SIGNATURE_REASON.VERIFY_ERROR };
  }
}
