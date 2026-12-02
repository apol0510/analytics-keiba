/**
 * pointsRules.js — AK ポイント（2026-12-02 MK 決定）の規則の単一源。純粋関数だけ（I/O なし）。
 * 正本: docs/POINTS_V2.md。KI も同じ規則（MK 12-02「KIもAKと同じにして」）。
 */

export const POINT_YEN = 1; // 1pt＝1円分の KEIBA OWNER 購入割引
export const OWNER_BUYOUT_PRICE_YEN = 398000; // KEIBA OWNER 買い切りの現在の販売価格（KO YS-021）
export const POINT_VALID_DAYS = 365;
export const RETURN_GRACE_DAYS = 30; // 返還時に期限が過ぎていたら返還日から 30 日
export const OWNER_CODE_VALID_DAYS = 30;
export const EXPIRY_NOTICE_DAYS = Object.freeze([30, 7]);

export const SLOT = Object.freeze({ MORNING: 'am', NOON: 'noon', NIGHT: 'pm' });
export const SLOTS = Object.freeze([SLOT.MORNING, SLOT.NOON, SLOT.NIGHT]);
export const SLOT_LABEL = Object.freeze({ am: '朝', noon: '昼', pm: '夜' });
export const SLOT_HOURS = Object.freeze({ am: '0:00〜10:59', noon: '11:00〜15:59', pm: '16:00〜23:59' });

export const LOGIN_POINTS = Object.freeze({
  slot: 10,
  complete: 10,
  streak7: 100,
  streak30: 500,
  paidMonthly: 1000,
});
export const DAILY_MAX_BASE = LOGIN_POINTS.slot * 3 + LOGIN_POINTS.complete; // 40

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** ms → JST の日付キー YYYY-MM-DD */
export function jstDateKey(ms) {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** ms → JST の月キー YYYY-MM */
export function jstMonthKey(ms) {
  return jstDateKey(ms).slice(0, 7);
}

/** ms → JST の時（0〜23） */
export function jstHour(ms) {
  return new Date(ms + JST_OFFSET_MS).getUTCHours();
}

/** 朝 0:00〜10:59 / 昼 11:00〜15:59 / 夜 16:00〜23:59（JST） */
export function slotOf(ms) {
  const h = jstHour(ms);
  if (h < 11) return SLOT.MORNING;
  if (h < 16) return SLOT.NOON;
  return SLOT.NIGHT;
}

/** YYYY-MM-DD に日数を足す（暦日・JST の日付キーのまま） */
export function addDays(dateKey, days) {
  if (!isDateKey(dateKey)) throw new Error('invalid_date_key');
  const t = Date.UTC(+dateKey.slice(0, 4), +dateKey.slice(5, 7) - 1, +dateKey.slice(8, 10));
  return new Date(t + days * DAY_MS).toISOString().slice(0, 10);
}

export function isDateKey(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

/** 日付キーの差（b − a・日数） */
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/**
 * 有効期限日（この日まで使える）。獲得日（JST）から 365 日。
 * 獲得日 2026-12-02 → 期限 2027-12-01（2027-12-02 に失効）。
 */
export function expiryForEarnedOn(earnedDateKey) {
  return addDays(earnedDateKey, POINT_VALID_DAYS - 1);
}

/** 期限日が過ぎた（今日の日付キー > 期限日） */
export function isExpired(expiryDateKey, todayKey) {
  return expiryDateKey < todayKey;
}

/**
 * 連続ログインの特典。連続日数が 7 の倍数ごとに 100pt、30 の倍数ごとに 500pt。
 * @returns {{ key: string, points: number }[]}
 */
export function streakBonuses(streakCount) {
  const out = [];
  if (streakCount > 0 && streakCount % 7 === 0) out.push({ key: 'streak7', points: LOGIN_POINTS.streak7 });
  if (streakCount > 0 && streakCount % 30 === 0) out.push({ key: 'streak30', points: LOGIN_POINTS.streak30 });
  return out;
}

/**
 * 前回の受け取り日と今日から、新しい連続日数を返す。
 * 前の日に受け取っていれば +1、今日すでに受け取っていればそのまま、それ以外は 1 から。
 */
export function nextStreak({ lastDateKey, count }, todayKey) {
  const c = Number.isInteger(count) && count > 0 ? count : 0;
  if (!lastDateKey) return 1;
  if (lastDateKey === todayKey) return Math.max(c, 1);
  if (addDays(lastDateKey, 1) === todayKey) return c + 1;
  return 1;
}

/** 使えるポイント（期限内の lot の合計） */
export function usableBalance(lots, todayKey) {
  let sum = 0;
  for (const [exp, pts] of Object.entries(lots || {})) {
    if (!isExpired(exp, todayKey) && pts > 0) sum += pts;
  }
  return sum;
}

/** 失効予定（期限日が今日から days 日以内）の合計と、最も近い期限日 */
export function expiringSoon(lots, todayKey, days = 30) {
  let points = 0;
  let nearest = null;
  for (const [exp, pts] of Object.entries(lots || {})) {
    if (pts <= 0 || isExpired(exp, todayKey)) continue;
    if (daysBetween(todayKey, exp) <= days) {
      points += pts;
      if (!nearest || exp < nearest) nearest = exp;
    }
  }
  return { points, nearest };
}

/** KEIBA OWNER の割引額と割引後の価格 */
export function ownerDiscount(balance, price = OWNER_BUYOUT_PRICE_YEN) {
  const usable = Math.max(0, Math.min(Math.floor(Number(balance) || 0), price));
  return { points: usable, discountYen: usable * POINT_YEN, priceAfterYen: price - usable * POINT_YEN, priceYen: price };
}

// ── KEIBA OWNER 割引コード（AK-XXXX-XXXX / KI-XXXX-XXXX）──────────────────
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O/1/I を使わない
export const CODE_RE = /^(AK|KI)-[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{4}$/;

/** @param {'AK'|'KI'} prefix @param {(n:number)=>Uint8Array} randomBytes */
export function generateOwnerCode(prefix, randomBytes) {
  const b = randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return `${prefix}-${s.slice(0, 4)}-${s.slice(4)}`;
}

export function normalizeOwnerCode(raw) {
  const v = String(raw || '').trim().toUpperCase();
  return CODE_RE.test(v) ? v : null;
}
