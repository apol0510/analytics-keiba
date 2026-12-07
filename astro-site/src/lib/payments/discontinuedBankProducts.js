/**
 * discontinuedBankProducts.js — 銀行振込で受け付けない商品の判定（純粋）
 *
 * 2026-12-07 MK 決定（7/31 版の商品構成・価格へ戻す）:
 *   - Light ¥4,980/30日 の新規申込と Premium 月払い ¥18,000/30日 を、7/31 版と同じく銀行振込で受け付ける
 *     （2026-10-02 の「Light 新規停止・Premium 月払いの振込停止」は置き換え）。
 *   - 今は止める商品がない。止める商品が出たら、ここに判定を足す（申込 Function はメール送信・書き込みより前に 409 で止める）。
 */
import { normalizePlan } from '../auth/planNormalization.js';

export const DISCONTINUED_CODE = Object.freeze({
  PREMIUM_MONTHLY: 'premium_monthly_bank_discontinued',
  LIGHT_NEW: 'light_new_signup_closed',
  LIGHT_UNVERIFIED: 'light_membership_unverified',
});

/** 既存の**有料** Light 会員か（プラン=Light かつ実際に支払った PaidAt がある）。無料付与は含まない */
export function isPaidLightMember(fields) {
  const f = fields || {};
  return normalizePlan(String(f['プラン'] || '')) === 'light' && String(f.PaidAt || '').trim() !== '';
}

/**
 * 申込を受け付けてよいか。
 * @param {{ planName: string, planType: string, fields?: object|null, lookupFailed?: boolean }} _input
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
export function decideBankProductAvailability(_input = {}) {
  return { ok: true };
}

/** 管理者向けの警告（旧 API 互換）。止める対象なら文言、それ以外は null */
export function discontinuedBankProductWarning(input) {
  const d = decideBankProductAvailability(input);
  return d.ok ? null : d.message;
}
