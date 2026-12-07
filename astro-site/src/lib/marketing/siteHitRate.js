/**
 * siteHitRate.js — 画面に出す「的中率」の実測値（ビルド時にアーカイブから数え直す）
 *
 * 7/31 版の画面の固定値（的中率87% / AIモデル精度 87.3% / 平均的中率 72% など）の置き換え先。
 * 計算は純粋関数 `archiveHitRate.js`。ここはデータを読み込むだけ（Vite の import.meta.glob）。
 *
 * - UMATAN_ALL      … 馬単の全レース（南関＋中央）: 的中レース数 ÷ レース数
 * - UMATAN_NANKAN   … 馬単の全レース（南関）
 * - UMATAN_JRA      … 馬単の全レース（中央）
 * - SANRENPUKU_NANKAN … 三連複の全レース（南関）
 *
 * ⚠️ 値を手で書き写さない。表示は必ずここから出す（取込 → deploy のたびに更新される）。
 */
import { tallyArchive, sumTallies, hitRateView } from './archiveHitRate.js';

const sorted = (mods) => Object.keys(mods).sort().map((k) => mods[k]);

const umatanNankanMonthly = import.meta.glob('/src/data/archiveResults_*.json', { eager: true, import: 'default' });
const umatanNankanCombined = import.meta.glob('/src/data/archiveResults.json', { eager: true, import: 'default' });
const umatanJra = import.meta.glob('/src/data/archiveResultsJra.json', { eager: true, import: 'default' });
const sanrenpukuNankanMonthly = import.meta.glob('/src/data/archiveSanrenpukuResults_*.json', { eager: true, import: 'default' });
const sanrenpukuNankanCombined = import.meta.glob('/src/data/archiveSanrenpukuResults.json', { eager: true, import: 'default' });

const nankan = tallyArchive([...sorted(umatanNankanMonthly), ...sorted(umatanNankanCombined)]);
const jra = tallyArchive(sorted(umatanJra));

export const UMATAN_NANKAN = hitRateView(nankan);
export const UMATAN_JRA = hitRateView(jra);
export const UMATAN_ALL = hitRateView(sumTallies(nankan, jra));
export const SANRENPUKU_NANKAN = hitRateView(
  tallyArchive([...sorted(sanrenpukuNankanMonthly), ...sorted(sanrenpukuNankanCombined)]),
);
