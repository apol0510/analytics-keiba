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
import { deliveredRecovery } from '../results/deliveredRecovery.js';
import { flattenArchive, periodRecovery } from '../results/periodRecovery.js';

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
// 数値の横には何も足さない（MK 2026-12-07 最終指示）。「払戻確定後の参考試算」は掲載欄の下・算定条件はページ最下部
export const recoveryPhrase = (r) => (r ? `、回収率${r.percent}%` : '');
export const RECOVERY_ALL_PHRASE = recoveryPhrase(RECOVERY_ALL);
/** 配信全組の成績（発走前に配信した全組を各 100 円で購入した場合・ページ最下部の算定条件に出す） */
export const DELIVERED_NANKAN = deliveredRecovery(nankanEntries);
export const DELIVERED_JRA = deliveredRecovery(jraEntries);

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

// ── 期間を決めて書いた記事（入門講座・SEO 記事・LP）の回収率・収支（同じ方式 C・その記事の期間の南関のデータ）──
// 入門講座は「2025年10月〜12月」、SEO 記事・LP は「2026年1〜3月・780レース」を対象に書いてある。
const articleEntries = sorted(umatanNankanMonthly).flatMap(flattenArchive);
const VENUES = ['大井', '川崎', '船橋', '浦和'];
const byVenue = (period) => Object.freeze(Object.fromEntries(
  VENUES.map((v) => [v, periodRecovery(articleEntries, { ...period, venue: v })]),
));
/** 入門講座（2025-10-01〜12-31） */
export const LESSON_PERIOD = Object.freeze({ from: '2025-10-01', to: '2025-12-31' });
export const LESSON_RECOVERY = periodRecovery(articleEntries, LESSON_PERIOD);
export const LESSON_RECOVERY_BY_VENUE = byVenue(LESSON_PERIOD);
/** SEO 記事・LP（2026-01-01〜03-31） */
export const SEO_PERIOD = Object.freeze({ from: '2026-01-01', to: '2026-03-31' });
export const SEO_RECOVERY = periodRecovery(articleEntries, SEO_PERIOD);

/** 会場別の最低・最高（{ venue, ...recovery }） */
export const venueExtremes = (by) => {
  const list = Object.entries(by).filter(([, r]) => r).map(([venue, r]) => ({ venue, ...r }))
    .sort((a, b) => a.rate - b.rate);
  return { min: list[0] || null, max: list[list.length - 1] || null };
};
/** 「回収率 N%超」の N（10 の位で切り捨て。例: 138.7 → 130） */
export const floorTens = (rate) => Math.floor(Number(rate) / 10) * 10;
/** 円を「13万8,700円」の形に */
export const manYen = (yen) => {
  const n = Math.round(Number(yen)); const man = Math.floor(n / 10000); const rest = n % 10000;
  return `${man > 0 ? `${man.toLocaleString('ja-JP')}万` : ''}${rest > 0 || man === 0 ? rest.toLocaleString('ja-JP') : ''}円`;
};
