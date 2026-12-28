/**
 * blacklistBounceType.js — EmailBlacklist.BounceType に書ける値へ写す。
 *
 * Airtable の EmailBlacklist.BounceType は singleSelect で選択肢は 'hard' / 'soft' だけ
 * （2026-12-21 に schema を read-only で確認）。SendGrid の dropped / blocked / spamreport /
 * unsubscribe をそのまま書くと毎回 422 になり、配信停止・不達の宛先が台帳に残らなかった（gap 2d77c474）。
 * 元のイベント種別は Notes に残すので、ここでは「二度と送らない側（hard）か、様子を見る側（soft）か」だけを決める。
 */
const HARD_TYPES = new Set(['hard', 'blocked', 'dropped', 'spam', 'spamreport', 'unsubscribe']);

/**
 * @param {{type?: string, severity?: string}} bounceInfo
 * @returns {'hard'|'soft'}
 */
export function toBlacklistBounceType(bounceInfo) {
  const type = String(bounceInfo?.type || '').toLowerCase();
  if (HARD_TYPES.has(type) || bounceInfo?.severity === 'critical') return 'hard';
  return 'soft';
}
