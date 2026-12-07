/**
 * siteHitRate.js — 画面に出す「的中率」「回収率」「収支」の値（ビルド時にアーカイブから数え直す）
 *
 * 7/31 版の画面の固定値（的中率87% / 回収率156% / 平均回収率176% / 的中率72% 回収率203% など）の置き換え先。
 * 計算は純粋関数 `archiveHitRate.js`。ここはデータを読み込むだけ（Vite の import.meta.glob）。
 *
 * 的中率:
 * - UMATAN_ALL / UMATAN_NANKAN / UMATAN_JRA … 馬単の全レース: 的中レース数 ÷ レース数
 * - SANRENPUKU_NANKAN / SANRENPUKU_JRA … 三連複の全レース
 *
 * 回収率・収支（MK 2026-12-07: 7/31 版の算定方法をそのまま今のデータに当てる・シミュレーション）:
 * - RECOVERY_ALL / RECOVERY_NANKAN / RECOVERY_JRA … 馬単: 合計配当 ÷（記録された購入点数 × 100 円）
 *     今のデータは 1 レース 5 点（取込の BET_POINTS_PER_RACE）・2026-04 以前の南関はレースごとに記録した点数
 * - SANRENPUKU_*_1Y … 三連複の過去 1 年（最新の開催日から 365 日）: 合計配当 ÷ 投資額（7/31 版 investedOfDay）
 *
 * ⚠️ 値を手で書き写さない。表示は必ずここから出す（取込 → deploy のたびに更新される）。
 */
import {
  tallyArchive, tallyArchiveBetween, sumTallies, hitRateView, recoveryView, sanrenpukuDayInvestment,
} from './archiveHitRate.js';

const sorted = (mods) => Object.keys(mods).sort().map((k) => mods[k]);

const umatanNankanMonthly = import.meta.glob('/src/data/archiveResults_*.json', { eager: true, import: 'default' });
const umatanNankanCombined = import.meta.glob('/src/data/archiveResults.json', { eager: true, import: 'default' });
const umatanJra = import.meta.glob('/src/data/archiveResultsJra.json', { eager: true, import: 'default' });
const sanrenpukuNankanMonthly = import.meta.glob('/src/data/archiveSanrenpukuResults_*.json', { eager: true, import: 'default' });
const sanrenpukuNankanCombined = import.meta.glob('/src/data/archiveSanrenpukuResults.json', { eager: true, import: 'default' });
const sanrenpukuJraData = import.meta.glob('/src/data/archiveSanrenpukuResultsJra.json', { eager: true, import: 'default' });

const umatanNankanSources = [...sorted(umatanNankanMonthly), ...sorted(umatanNankanCombined)];
const sanrenpukuNankanSources = [...sorted(sanrenpukuNankanMonthly), ...sorted(sanrenpukuNankanCombined)];
const sanrenpukuJraSources = sorted(sanrenpukuJraData);

const nankan = tallyArchive(umatanNankanSources);
const jra = tallyArchive(sorted(umatanJra));
const all = sumTallies(nankan, jra);

export const UMATAN_NANKAN = hitRateView(nankan);
export const UMATAN_JRA = hitRateView(jra);
export const UMATAN_ALL = hitRateView(all);

export const RECOVERY_NANKAN = recoveryView(nankan);
export const RECOVERY_JRA = recoveryView(jra);
export const RECOVERY_ALL = recoveryView(all);

const srpNankan = tallyArchive(sanrenpukuNankanSources, sanrenpukuDayInvestment);
const srpJra = tallyArchive(sanrenpukuJraSources, sanrenpukuDayInvestment);
export const SANRENPUKU_NANKAN = hitRateView(srpNankan);
export const SANRENPUKU_JRA = hitRateView(srpJra);

/** 最新の開催日から 365 日（両端を含む）の三連複 */
function lastYear(sources, latest) {
  if (!latest) return null;
  const d = new Date(`${latest}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 364);
  const from = d.toISOString().slice(0, 10);
  return tallyArchiveBetween(sources, from, latest, sanrenpukuDayInvestment);
}
const srpNankan1y = lastYear(sanrenpukuNankanSources, srpNankan.to);
export const SANRENPUKU_NANKAN_1Y = hitRateView(srpNankan1y);
export const SANRENPUKU_NANKAN_1Y_RECOVERY = recoveryView(srpNankan1y);
