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
 * 回収率・収支（MK 2026-12-07: 方式は MK の回答待ち・切り替えは src/lib/results/recoveryMode.js の 1 行）:
 * - RECOVERY_ALL / RECOVERY_NANKAN / RECOVERY_JRA … 馬単（recoveryMode.umatanRecovery）。既定（B: 表示しない）では null
 *     7/31 版の「1 レース 5 点」の式は配信の買い目の点数と合わないので使わない
 * - SANRENPUKU_NANKAN_1Y_RECOVERY … 三連複の過去 1 年。SANRENPUKU_RECOVERY_SHOWN が false の間は null
 *     （記録の点数 9/12 点は払戻を見て決めた点数で、配信の組数と違う・MK 判断待ち）
 * 画面は null なら回収率・収支・購入点数とその算定条件を出さない（的中率・払戻は出す）。
 *
 * ⚠️ 値を手で書き写さない。表示は必ずここから出す（取込 → deploy のたびに更新される）。
 */
import {
  tallyArchive, tallyArchiveBetween, sumTallies, hitRateView, recoveryView, sanrenpukuDayInvestment,
} from './archiveHitRate.js';
import { umatanRecovery, SANRENPUKU_RECOVERY_SHOWN } from '../results/recoveryMode.js';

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

// 回収率は買い目の記録がそろう単一ファイル（南関 archiveResults.json・中央 archiveResultsJra.json）から数える
const nankanEntries = sorted(umatanNankanCombined).flat();
const jraEntries = sorted(umatanJra).flat();
export const RECOVERY_NANKAN = umatanRecovery(nankanEntries);
export const RECOVERY_JRA = umatanRecovery(jraEntries);
export const RECOVERY_ALL = umatanRecovery([...nankanEntries, ...jraEntries]);
/** 説明文に差し込む句（「的中率X%{ここ}を実現」）。表示しない方式では空 */
export const recoveryPhrase = (r) => (r ? `、回収率${r.percent}%（シミュレーション）` : '');
export const RECOVERY_ALL_PHRASE = recoveryPhrase(RECOVERY_ALL);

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
export const SANRENPUKU_NANKAN_1Y_RECOVERY = SANRENPUKU_RECOVERY_SHOWN ? recoveryView(srpNankan1y) : null;
