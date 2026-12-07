/**
 * periodRecovery.js — 期間を決めて書いた記事（入門講座・SEO 記事・LP の「2026年1〜3月・780レース」など）の回収率・収支を、
 * サイトと同じ方式（事後シミュレーション ak-sim-v2・MK 2026-12-07 決定）でその期間のデータから数える（純粋関数）。
 *
 * 記録の点数（買い目の点数 × 100 円）で計算していた値（251.3%・+976,060 円・203.6% 等）の置き換え先。
 * 南関は 1 日 1 会場なので、会場別の値も同じ方式で数えられる（中央は 1 日に複数会場があり、会場別には数えない）。
 * 買い目の点数の型（3 点買い・6〜9 点買い等）や券種別の回収率は、この方式では数えられないので出さない。
 */
import { simulatedSummary } from './simulatedRateDisplay.js';

/** 月別 snapshot（{YYYY:{MM:{DD:day}}}）・配列のどちらも [{date, venue, totalRaces, races}] へ */
export function flattenArchive(data) {
  if (Array.isArray(data)) return data.filter((x) => x && typeof x.date === 'string');
  const out = [];
  for (const [y, months] of Object.entries(data || {})) {
    if (!/^\d{4}$/.test(y) || !months || typeof months !== 'object') continue;
    for (const [m, days] of Object.entries(months)) {
      for (const [d, x] of Object.entries(days || {})) {
        if (!/^\d{1,2}$/.test(d) || !x || typeof x !== 'object') continue;
        out.push({ ...x, date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` });
      }
    }
  }
  return out;
}

/** 旧 snapshot（hit / payout）も v2 の形（isHit / umatan.payout）へ */
export const forSimulation = (e) => ({
  ...e,
  races: (Array.isArray(e?.races) ? e.races : []).map((r) => ({
    ...r,
    isHit: !!(r?.isHit ?? r?.hit),
    umatan: { ...(r?.umatan || {}), payout: Number(r?.umatan?.payout ?? r?.payout) || 0 },
  })),
});

/**
 * 期間（両端を含む）・会場（任意）の回収率と収支。数えられなければ null。
 * @returns {{ rate:number, percent:number, percent1:string, profit:number, payout:number, investment:number,
 *            races:number, days:number, from:string, to:string } | null}
 */
export function periodRecovery(entries, { from = '0000-00-00', to = '9999-99-99', venue = null } = {}) {
  const list = (entries || []).filter((e) => e.date >= from && e.date <= to && (!venue || String(e.venue || '') === venue));
  if (!list.length) return null;
  const s = simulatedSummary(list.map(forSimulation));
  if (!s) return null;
  const dates = list.map((e) => e.date).sort();
  return {
    rate: s.weightedRate, percent: Math.round(s.weightedRate), percent1: s.weightedRate.toFixed(1),
    profit: s.payout - s.investment, payout: s.payout, investment: s.investment,
    races: s.races, days: s.days, from: dates[0], to: dates[dates.length - 1],
  };
}
