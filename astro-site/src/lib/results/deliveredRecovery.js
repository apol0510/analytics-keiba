/**
 * deliveredRecovery.js — 配信全組の成績（発走前に配信した全組を各 100 円で購入した場合の回収率・純粋関数）
 *
 * MK 2026-12-07: 回収率は事後シミュレーション（recoveryMode.js の C）で出し、ページ最下部に「実際の配信成績」として
 * この値を並べる。調査 `~/Projects/ak-revival/roi-research/scripts/compute_roi.py` の M5 と同じ考え方:
 *   - 買う組: その時点の Premium 画面に出ていた組。2026-11-05 までは本線だけ、2026-11-06 からは本線＋抑え
 *     （抑えを画面に出し始めた日）。行をまたぐ同じ組は 1 回だけ買う（1 組 100 円）
 *   - 払戻: 確定払戻表（同着は複数行）にある組の払戻の合計（payoutHit.js と同じ判定）
 * 買い目: 実績データ（archive）に記録した配信時の買い目。発走後の取り込み直しで買い目を上書きしない仕組み
 * （freezeStartedRaces.js）と、2026-12-07 に発走前の版へ戻した 117 レースにより、発走前の版と同じ。
 * 対象期間は回収率（C）と同じ（南関は 2026-04-15 以降）。買い目・払戻の記録が無いレースは数えない。
 */
import { umatanTickets } from './umatanHit.js';
import { settleUmatanByPayout } from './payoutHit.js';
import { simEligible } from './recoveryMode.js';

/** 抑えを Premium の画面に出し始めた日 */
export const OSAE_SHOWN_FROM = '2026-11-06';
const UNIT_YEN = 100;

/** その日の配信画面に出ていた組で買うか（抑えを含めるか） */
export const includesOsaeOn = (date) => String(date || '') >= OSAE_SHOWN_FROM;

/** 1 レースの払戻表（同着は payoutTable・それ以外は combination / payout の 1 行） */
function payoutList(race) {
  const u = race?.umatan || {};
  if (Array.isArray(u.payoutTable) && u.payoutTable.length) return u.payoutTable;
  return u.combination && u.payout ? [{ combination: u.combination, payout: u.payout }] : null;
}

/** 1 レース分（買い目・払戻の記録が無ければ null） */
export function raceDelivered(race, date) {
  const lines = Array.isArray(race?.bettingLines) ? race.bettingLines : [];
  const includeOsae = includesOsaeOn(date);
  const tickets = umatanTickets(lines, { includeOsae });
  const list = payoutList(race);
  if (tickets.size === 0 || !list) return null;
  const s = settleUmatanByPayout(lines, list, { includeOsae });
  if (!s) return null;
  return { points: tickets.size, investment: tickets.size * UNIT_YEN, payout: s.payout, isHit: s.isHit };
}

/**
 * 複数日の配信全組の成績。数えられるレースが無ければ null。
 * @returns {{ rate:number, percent:number, percent1:string, races:number, points:number, investment:number,
 *            payout:number, from:string|null, to:string|null } | null}
 */
export function deliveredRecovery(entries) {
  let races = 0; let points = 0; let investment = 0; let payout = 0;
  const dates = [];
  for (const e of simEligible(entries)) {
    let counted = false;
    for (const r of e.races || []) {
      const d = raceDelivered(r, e.date);
      if (!d) continue;
      races += 1; points += d.points; investment += d.investment; payout += d.payout; counted = true;
    }
    if (counted) dates.push(String(e.date));
  }
  if (investment <= 0) return null;
  dates.sort();
  const rate = Math.round((payout / investment) * 1000) / 10;
  return {
    rate, percent: Math.round(rate), percent1: rate.toFixed(1),
    races, points, investment, payout, from: dates[0] || null, to: dates[dates.length - 1] || null,
  };
}
