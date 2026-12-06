/**
 * pointsCampaigns.js — ポイントキャンペーンの検証と判定（純粋関数・docs/POINTS_V2.md §5）。
 *
 * 種類:
 *   login_multiplier … 期間中のログインポイント（朝・昼・夜・コンプリート）を N 倍（重なったら大きい方）
 *   visit_bonus      … 期間中に訪問した対象者へ 1 回だけ付与
 * 対象: all / free / paid / new_paid（期間中に有料契約が始まった方・定期処理が付与）/ dormant（開始前に N 日以上ログインなし）
 */
import { isDateKey } from './pointsRules.js';

export const CAMPAIGN_KIND = Object.freeze({ LOGIN_MULTIPLIER: 'login_multiplier', VISIT_BONUS: 'visit_bonus' });
export const CAMPAIGN_TARGET = Object.freeze({ ALL: 'all', FREE: 'free', PAID: 'paid', NEW_PAID: 'new_paid', DORMANT: 'dormant' });
export const CAMPAIGN_THEMES = Object.freeze([
  'ログインポイント2倍', 'ログインポイント3倍', '重賞開催記念', '期間限定ポイントプレゼント',
  '年末年始', 'お客様感謝', '有料会員登録', '休眠会員復活',
]);

const KINDS = new Set(Object.values(CAMPAIGN_KIND));
const TARGETS = new Set(Object.values(CAMPAIGN_TARGET));
const ID_RE = /^[a-z0-9][a-z0-9-]{2,40}$/;

/**
 * 管理画面の入力を検証して正規化する。
 * @returns {{ ok: true, campaign: object } | { ok: false, errors: string[] }}
 */
export function validateCampaign(input = {}) {
  const errors = [];
  const id = String(input.id || '').trim();
  const name = String(input.name || '').trim();
  const kind = String(input.kind || '');
  const target = String(input.target || CAMPAIGN_TARGET.ALL);
  const startDate = String(input.startDate || '');
  const endDate = String(input.endDate || '');
  const announcement = String(input.announcement || '').trim();
  const multiplier = Number(input.multiplier ?? 1);
  const points = Number(input.points ?? 0);
  const dormantDays = Number(input.dormantDays ?? 60);

  if (!ID_RE.test(id)) errors.push('id は英小文字・数字・ハイフン 3〜41 文字');
  if (!name || name.length > 60) errors.push('名前は 1〜60 文字');
  if (!KINDS.has(kind)) errors.push('種類が不正');
  if (!TARGETS.has(target)) errors.push('対象が不正');
  if (!isDateKey(startDate) || !isDateKey(endDate)) errors.push('開催期間は YYYY-MM-DD');
  else if (endDate < startDate) errors.push('終了日が開始日より前');
  if (announcement.length > 300) errors.push('告知文は 300 文字まで');
  if (kind === CAMPAIGN_KIND.LOGIN_MULTIPLIER) {
    if (!Number.isInteger(multiplier) || multiplier < 2 || multiplier > 5) errors.push('倍率は 2〜5 の整数');
    if (target === CAMPAIGN_TARGET.NEW_PAID) errors.push('倍率キャンペーンの対象に new_paid は使えない');
  }
  if (kind === CAMPAIGN_KIND.VISIT_BONUS) {
    if (!Number.isInteger(points) || points < 1 || points > 100000) errors.push('付与 pt は 1〜100,000 の整数');
  }
  if (target === CAMPAIGN_TARGET.DORMANT && (!Number.isInteger(dormantDays) || dormantDays < 7 || dormantDays > 3650)) {
    errors.push('休眠の日数は 7〜3,650');
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    campaign: {
      id, name, kind, target, startDate, endDate, announcement,
      multiplier: kind === CAMPAIGN_KIND.LOGIN_MULTIPLIER ? multiplier : 1,
      points: kind === CAMPAIGN_KIND.VISIT_BONUS ? points : 0,
      dormantDays: target === CAMPAIGN_TARGET.DORMANT ? dormantDays : null,
      enabled: input.enabled !== false,
    },
  };
}

export function isActive(c, todayKey) {
  return Boolean(c && c.enabled !== false && c.startDate <= todayKey && todayKey <= c.endDate);
}

/**
 * 訪問時に判定できる対象かどうか。
 * new_paid は定期処理が付与する（訪問では付与しない）。dormant は開始時に作った名簿で判定する。
 * @param {{ memberType: 'free'|'paid', dormantEligible?: boolean }} member
 */
export function matchesTargetOnVisit(c, member) {
  switch (c.target) {
    case CAMPAIGN_TARGET.ALL: return true;
    case CAMPAIGN_TARGET.FREE: return member.memberType === 'free';
    case CAMPAIGN_TARGET.PAID: return member.memberType === 'paid';
    case CAMPAIGN_TARGET.DORMANT: return member.dormantEligible === true;
    default: return false;
  }
}

/** 今日のログインポイント倍率（開催中で対象に合うものの最大・重ねない） */
export function loginMultiplier(campaigns, todayKey, member) {
  let m = 1;
  for (const c of campaigns || []) {
    if (c.kind !== CAMPAIGN_KIND.LOGIN_MULTIPLIER || !isActive(c, todayKey)) continue;
    if (c.target === CAMPAIGN_TARGET.DORMANT) continue; // 休眠向けの倍率は付与の対象を判定できないので使わない
    if (matchesTargetOnVisit(c, member)) m = Math.max(m, c.multiplier);
  }
  return m;
}

/** 訪問で付与する visit_bonus（開催中・対象に合う） */
export function visitBonuses(campaigns, todayKey, member) {
  return (campaigns || []).filter((c) => c.kind === CAMPAIGN_KIND.VISIT_BONUS && isActive(c, todayKey)
    && c.target !== CAMPAIGN_TARGET.NEW_PAID && matchesTargetOnVisit(c, member));
}

/** マイページに出す開催中のキャンペーン（対象に合うもの・告知文つき） */
export function campaignsForMember(campaigns, todayKey, member) {
  return (campaigns || []).filter((c) => isActive(c, todayKey) && (
    c.target === CAMPAIGN_TARGET.ALL
    || matchesTargetOnVisit(c, member)
    || (c.target === CAMPAIGN_TARGET.NEW_PAID && member.memberType === 'free')
  )).map((c) => ({
    id: c.id, name: c.name, kind: c.kind, endDate: c.endDate, announcement: c.announcement,
    multiplier: c.multiplier, points: c.points, target: c.target,
  }));
}
