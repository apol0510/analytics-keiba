/**
 * recoveryMode.js — 馬単の回収率・購入点数を画面に出す方式の単一の切り替え（純粋関数）
 *
 * MK 2026-12-07（AK 7/31 版の復元中・回収率の分母は MK の回答待ち）:
 *   7/31 版の「1 レース 5 点」の式は、今の配信の買い目（本線だけで 1 レース平均 17〜18 組・的中は本線＋抑え）と
 *   点数が合わず事実と異なるので使わない。次の 3 つを用意し、MK の回答でこの 1 行（RECOVERY_MODE）を切り替える。
 *     A 'delivered' … 配信した全組（本線＋抑え）を分母（aiBetPoints.js・買い目の記録が無い日は数えない）
 *     B 'hidden'    … 回収率と購入点数を出さない（的中率・払戻だけ）← 既定
 *     C 'sim-v2'    … 事後シミュレーション v2（その日の払戻を見て 10/18/26/34 点から選ぶ・simulatedRateDisplay.js）
 * 画面（実績・トップ・Light・ショーケース・技術・共通の説明）はこのファイルだけを使う。値を手で書き写さない。
 * 三連複・Premium Plus の回収率はこのスイッチの対象外（それぞれの算定条件を RecoveryCondition に書く）。
 */
import { summarizeAiDay, summarizeAiDays, racePurchasedPoints } from './aiBetPoints.js';
import { simulatedSummary } from './simulatedRateDisplay.js';

export const RECOVERY_MODES = Object.freeze({ DELIVERED: 'delivered', HIDDEN: 'hidden', SIM_V2: 'sim-v2' });

/**
 * 🔀 方式（MK 2026-12-07 決定: C = 今の事後シミュレーション ak-sim-v2。決定時の値は南関 146.2%・中央 156.9%）。
 * 値は archive から毎回数える（固定値にしない）。南関は v2 の定義どおり 2026-04-15 以降（現在基準）だけを数える。
 */
export const RECOVERY_MODE = RECOVERY_MODES.SIM_V2;

// 見出しは「回収率」・数値の横と掲載欄の下には何も置かない。算定条件はページ最下部（RecoveryFooter.astro）の 1 か所だけ（§5・§8.1）。

/** v2 で南関を数え始める日（2026-04-15 より前は旧基準の判定で、現在の集計に含めない・BET_POINT_LOGIC.md） */
export const NANKAN_SIM_FROM = '2026-04-15';
const NANKAN_VENUES = new Set(['大井', '川崎', '船橋', '浦和']);
/** 南関の日か（会場名で判定。会場の無い旧 snapshot も南関） */
export function isNankanEntry(entry) {
  const names = String(entry?.venue || '').split(/[・,、\s]+/).filter(Boolean);
  return names.length === 0 || names.some((v) => NANKAN_VENUES.has(v));
}
/** 的中したレースすべてに払戻の記録がある日か（払戻の確定前・記録漏れの日を 0% と数えない） */
export function payoutConfirmed(entry) {
  const races = Array.isArray(entry?.races) ? entry.races : [];
  return races.length > 0 && races.every((r) => !(r?.isHit ?? r?.hit) || Number(r?.umatan?.payout ?? r?.payout) > 0);
}
/** v2 の対象の日だけ（南関の 2026-04-15 より前と、払戻が確定していない日を除く） */
export const simEligible = (entries) => (Array.isArray(entries) ? entries : [])
  .filter((e) => e && !(isNankanEntry(e) && String(e.date || '') < NANKAN_SIM_FROM) && payoutConfirmed(e));

/**
 * 三連複の回収率を出すか。記録の点数（1 レース 9 点 / 12 点）はその日の払戻を見て決めた点数で、配信した組数
 * （本命軸・対抗軸 各 27 点など）と違う。馬単と同じく MK の回答待ちなので、既定は出さない。
 */
export const SANRENPUKU_RECOVERY_SHOWN = false;

/** この方式で回収率・購入点数を画面に出すか */
export const recoveryShown = (mode = RECOVERY_MODE) => mode === RECOVERY_MODES.DELIVERED || mode === RECOVERY_MODES.SIM_V2;

/** v2 の算定が読む形（isHit・umatan.payout）へ。旧 snapshot（hit・payout）と画面用に揃えた形も同じに数える */
const forSimulation = (entry) => ({
  ...entry,
  races: (Array.isArray(entry?.races) ? entry.races : []).map((r) => ({
    ...r,
    isHit: !!(r?.isHit ?? r?.hit),
    umatan: { ...(r?.umatan || {}), payout: Number(r?.umatan?.payout ?? r?.payout) || 0 },
  })),
});

const round1 = (v) => Math.round(v * 10) / 10;
const datesOf = (entries) => entries.map((e) => e?.date).filter((d) => typeof d === 'string').sort();

/**
 * 複数日の回収率（シミュレーション）。出さない方式・算定できないときは null。
 * @returns {{ mode, rate:number, percent:number, percent1:string, points:number, investment:number, payout:number,
 *            profit:number, races:number, days:number, from:string|null, to:string|null } | null}
 */
export function umatanRecovery(entries, mode = RECOVERY_MODE, { allPeriods = false } = {}) {
  const list = (Array.isArray(entries) ? entries : []).filter(Boolean);
  if (!recoveryShown(mode) || list.length === 0) return null;
  let r = null;
  if (mode === RECOVERY_MODES.DELIVERED) {
    const full = list.filter((e) => summarizeAiDay(e).complete);
    const s = summarizeAiDays(full);
    if (s.recoveryRate == null) return null;
    const dates = datesOf(full);
    r = { rate: s.recoveryRate, points: s.points, investment: s.investment, payout: s.payout, races: s.totalRaces, days: full.length, from: dates[0] || null, to: dates[dates.length - 1] || null };
  } else {
    // allPeriods: 実績の年・月のカード（MK 2026-12-07「回収率カード入れて」）。2026-04-15 より前の南関も、払戻が確定していれば同じ方式で数える
    const eligible = allPeriods ? list.filter(payoutConfirmed) : simEligible(list);
    if (eligible.length === 0) return null;
    const s = simulatedSummary(eligible.map(forSimulation));
    if (!s) return null;
    const dates = datesOf(eligible);
    r = { rate: s.weightedRate, points: s.points, investment: s.investment, payout: s.payout, races: s.races, days: s.days, from: dates[0] || null, to: dates[dates.length - 1] || null };
  }
  return {
    mode,
    ...r,
    totalRaces: r.races,
    rate: round1(r.rate),
    percent: Math.round(r.rate),
    percent1: round1(r.rate).toFixed(1),
    profit: r.payout - r.investment,
  };
}

/** 実績の年・月のカードの回収率（カードのほかの数値と同じ日の範囲・2026-04-15 より前の南関も数える）。数えられなければ null */
export const archiveCardRecovery = (entries, mode = RECOVERY_MODE) => umatanRecovery(entries, mode, { allPeriods: true });

/**
 * 実績の月ページの日別カード「月間累積回収率」（MK 2026-12-08 確定）。
 * 月初からその開催日までの日を umatanRecovery と同じ方式で数える（払戻合計 ÷ 購入金額合計。日別の率の平均にしない）。
 * 各日の想定点数はその日の払戻だけで決まるので、後の開催日の結果を足しても、それより前の日の値は変わらない。
 * @param entriesAsc 同じ月の日を古い順に並べたもの
 * @returns entriesAsc と同じ並びの配列（数えられない日は null）。最後の要素 = umatanRecovery(entriesAsc)（ページ上部の月間回収率）
 */
export function umatanCumulativeRecovery(entriesAsc, mode = RECOVERY_MODE) {
  const list = Array.isArray(entriesAsc) ? entriesAsc : [];
  return list.map((_, i) => umatanRecovery(list.slice(0, i + 1), mode));
}

/**
 * トップ・予想ページ・実績ショーケースの最新開催日の「月間累積回収率」（MK 2026-12-09・実績の月ページの日別カードと同じ方式）。
 * archive 配列から、date と同じ月の月初〜date の日を集めて umatanRecovery で数える（並び順は問わない）。
 * 実績の月ページの同じ日のカード（最新日なら上部の月間回収率）と同じ値になる。
 * @param archiveArray archiveResults.json / archiveResultsJra.json の中身
 * @param date 'YYYY-MM-DD'（その開催日）
 */
export function umatanMonthToDateRecovery(archiveArray, date, mode = RECOVERY_MODE) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ym = date.slice(0, 7);
  const days = (Array.isArray(archiveArray) ? archiveArray : []).filter(
    (e) => typeof e?.date === 'string' && e.date.slice(0, 7) === ym && e.date <= date,
  );
  return umatanRecovery(days, mode);
}

/** 月間累積回収率の表示値。実績の月ページと同じ桁（南関は整数・中央は小数 1 桁）。数えられなければ null */
export function monthToDatePercentShown(archiveArray, date, category, mode = RECOVERY_MODE) {
  const r = umatanMonthToDateRecovery(archiveArray, date, mode);
  if (!r) return null;
  return category === 'jra' ? r.percent1 : r.percent;
}

/** 1 日分（archive の 1 エントリ） */
export const umatanDayRecovery = (entry, mode = RECOVERY_MODE) => (entry ? umatanRecovery([entry], mode) : null);

/** 算定条件の文（RecoveryCondition が使う）。出さない方式は null */
export function umatanRule(mode = RECOVERY_MODE) {
  if (mode === RECOVERY_MODES.DELIVERED) {
    return '馬単の払戻合計 ÷（配信した買い目の全組〔本線＋抑え・行をまたぐ同じ組は 1 点〕× 100円）。的中は本線＋抑えで判定。買い目の記録が無い日は数えない';
  }
  if (mode === RECOVERY_MODES.SIM_V2) {
    return '馬単の払戻合計 ÷（レース数 × 想定点数 × 100円）。想定点数は結果確定後にその日の払戻を見て 1 レース 10・18・26・34 点から選ぶ（事後に点数を決める方式で、配信の買い目の点数とは異なる）。的中は本線＋抑えで判定';
  }
  return null;
}

/** 1 レースの点数の表示（A のときだけ配信した全組の点数・それ以外は null） */
export function racePointsShown(race, mode = RECOVERY_MODE) {
  if (mode !== RECOVERY_MODES.DELIVERED) return null;
  const n = racePurchasedPoints(race);
  return n > 0 ? n : null;
}

/** 1 日の合計購入点数の表示（A のときだけ配信した全組の合計・それ以外は null） */
export function umatanDayPointsShown(entry, mode = RECOVERY_MODE) {
  if (mode !== RECOVERY_MODES.DELIVERED || !entry) return null;
  const s = summarizeAiDay(entry);
  return s.complete ? s.points : null;
}
