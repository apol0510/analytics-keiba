/**
 * トップの「的中結果」カードに出す値（南関・中央 共通）。
 *
 * トップは的中が主役（MK 2026-11-25・共通 A-2・KAO 事業レビュー c28ac9fb）。
 * 「9/12的中」の分母・的中率・合計購入点数は、外れの数と「点数×100円 ＞ 配当」をトップで読み取らせるので持たない。
 * 全件の結果と算定ルールは /archive/ にだけ置く（購入点数は /archive/ にも出さない・2026-12-02 MK）。
 *
 * 的中の判定と配当は archive の現行の形（isHit・umatan.payout）を正とし、旧形式（hit・payout）も読む。
 */

const isHit = (race) => Boolean(race?.isHit ?? race?.hit);
const payoutOf = (race) => {
  const v = Number(race?.umatan?.payout ?? race?.payout ?? 0);
  return Number.isFinite(v) && v > 0 ? v : 0;
};
/** 的中か（現行 isHit・旧形式 hit）。競馬場の入口ページ（lib/seo/venueHubs.mjs）も同じ規則で読む */
export const isHitRace = isHit;
/** 配当（現行 umatan.payout・旧形式 payout）。0 以下・不正は 0 */
export const racePayout = payoutOf;
const raceLabel = (race, multiVenue) => {
  const n = String(race?.raceNumber ?? '').replace(/R$/i, '');
  const r = n ? `${n}R` : '';
  return multiVenue && race?.venue ? `${race.venue}${r}` : r;
};

/**
 * @param {object|null} day archiveResults*.json の 1 日分
 * @returns {{hitCount:number,totalPayout:number,hitRaceList:Array<{raceNumber:string,raceName:string,betType:string,payout:number}>,bestHit:{payout:number,label:string}|null}}
 */
export function topHitView(day) {
  const races = Array.isArray(day?.races) ? day.races : [];
  const hits = races.filter(isHit);
  const venues = new Set(races.map((r) => r?.venue).filter(Boolean));
  const multiVenue = venues.size > 1;
  const hitRaceList = hits.map((race) => ({
    raceNumber: raceLabel(race, false),
    raceName: race?.raceName || race?.displayName || '',
    betType: race?.betType || '',
    payout: payoutOf(race),
  }));
  const listedPayout = hitRaceList.reduce((sum, r) => sum + r.payout, 0);
  const totalPayout = Number(day?.totalPayout) > 0 ? Number(day.totalPayout) : listedPayout;
  const hitCount = Math.max(Number(day?.hitRaces) || 0, hits.length);
  let best = null;
  for (const race of hits) {
    const payout = payoutOf(race);
    if (payout > 0 && (!best || payout > best.payout)) best = { payout, label: raceLabel(race, multiVenue) };
  }
  return { hitCount, totalPayout: hitCount > 0 ? totalPayout : 0, hitRaceList, bestHit: best };
}
