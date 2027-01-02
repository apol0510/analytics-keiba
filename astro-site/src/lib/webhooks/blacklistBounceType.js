/**
 * blacklistBounceType.js — EmailBlacklist.BounceType に書ける値へ写す。
 *
 * Airtable の EmailBlacklist.BounceType は singleSelect で選択肢は 'hard' / 'soft' だけ
 * （2026-12-21 に schema を read-only で確認）。SendGrid の dropped / blocked / spamreport /
 * unsubscribe をそのまま書くと毎回 422 になり、配信停止・不達の宛先が台帳に残らなかった（gap 2d77c474）。
 * 元のイベント種別は Notes に残すので、ここでは「二度と送らない側（hard）か、様子を見る側（soft）か」だけを決める。
 */
import { isAkMarketingGroupId } from '../unsubscribe/akMarketingGroup.js';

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

/**
 * 別ブランドの配信グループだけを止めた人への `dropped` か（EmailBlacklist に書かない）。
 *
 * SendGrid アカウントは AK・KI・HIBI などで共用で、どのブランドのイベントもこの webhook に届く。
 * HIBI のお知らせだけを止めた人に HIBI が送ると `dropped: Group Unsubscribe` が届き、AK の台帳が
 * HARD_BOUNCE になって AK の案内まで止まっていた（2027-01-02 実測 5 件・うち AK 会員 3 人）。
 * group の判定は `akMarketingGroup.js` が単一源。group が分からないときも AK 側は変えない
 * （SendGrid が group 単位で止めているので、その group のメールは届かない）。
 */
export function isOtherGroupUnsubscribeDrop(event) {
  if (event?.event !== 'dropped') return false;
  if (!/group\s+unsubscribe/i.test(String(event?.reason || ''))) return false;
  return !isAkMarketingGroupId(event?.asm_group_id);
}
