/**
 * ooi1200Stats.mjs — 大井 1200m の 2026 年の集計（記事 /blog/course/ooi-1200m/ のデータ）
 *
 * 出所: keiba-data-shared の確定結果（nankan/results/2026/<月>/*-OOI.json の distance 1200）。2026-03-09〜12-31 の 343 レース。
 * starts は着順が付いた頭数、同着は両方を数える。記事の文章の数字との一致は ooi1200Stats.test.mjs が確かめる。
 */
export const PERIOD = { from: '2026-03-09', to: '2026-12-31', races: 343 };

/** 1〜3 番人気の馬が勝ったレース数 */
export const TOP3_POPULARITY_WIN_RACES = 264;

/** 人気別（popularity 6 は 6 番人気以下の合計） */
export const BY_POPULARITY = [
  { popularity: 1, starts: 340, win: 164, top2: 223, top3: 261 },
  { popularity: 2, starts: 341, win: 63, top2: 137, top3: 191 },
  { popularity: 3, starts: 342, win: 38, top2: 93, top3: 144 },
  { popularity: 4, starts: 343, win: 31, top2: 72, top3: 116 },
  { popularity: 5, starts: 343, win: 14, top2: 51, top3: 98 },
  { popularity: 6, starts: 2505, win: 34, top2: 111, top3: 219 },
];

/** 馬番別 */
export const BY_GATE = [
  { gate: 1, starts: 335, win: 21, top2: 47, top3: 75 },
  { gate: 2, starts: 338, win: 25, top2: 51, top3: 77 },
  { gate: 3, starts: 339, win: 42, top2: 70, top3: 100 },
  { gate: 4, starts: 337, win: 22, top2: 45, top3: 78 },
  { gate: 5, starts: 340, win: 27, top2: 64, top3: 92 },
  { gate: 6, starts: 339, win: 33, top2: 65, top3: 93 },
  { gate: 7, starts: 330, win: 27, top2: 55, top3: 79 },
  { gate: 8, starts: 324, win: 24, top2: 51, top3: 78 },
  { gate: 9, starts: 312, win: 21, top2: 45, top3: 77 },
  { gate: 10, starts: 294, win: 20, top2: 43, top3: 64 },
  { gate: 11, starts: 271, win: 19, top2: 52, top3: 70 },
  { gate: 12, starts: 237, win: 29, top2: 43, top3: 54 },
  { gate: 13, starts: 198, win: 20, top2: 34, top3: 51 },
  { gate: 14, starts: 146, win: 8, top2: 13, top3: 26 },
  { gate: 15, starts: 45, win: 2, top2: 4, top3: 5 },
  { gate: 16, starts: 29, win: 4, top2: 5, top3: 10 },
];

/** 枠番別 */
export const BY_BRACKET = [
  { bracket: 1, starts: 364, win: 22, top2: 50, top3: 79 },
  { bracket: 2, starts: 382, win: 33, top2: 63, top3: 92 },
  { bracket: 3, starts: 486, win: 42, top2: 80, top3: 123 },
  { bracket: 4, starts: 535, win: 33, top2: 74, top3: 117 },
  { bracket: 5, starts: 577, win: 53, top2: 99, top3: 142 },
  { bracket: 6, starts: 605, win: 46, top2: 96, top3: 152 },
  { bracket: 7, starts: 630, win: 63, top2: 123, top3: 167 },
  { bracket: 8, starts: 635, win: 52, top2: 102, top3: 157 },
];

/** 4 コーナーの通過順別（3・4 コーナーの通過順が全頭分そろう 114 レース） */
export const CORNER_RACES = 114;
export const BY_CORNER4 = [
  { label: '先頭', starts: 114, win: 37, top2: 52, top3: 64 },
  { label: '2〜4番手', starts: 342, win: 52, top2: 98, top3: 146 },
  { label: '5〜8番手', starts: 447, win: 15, top2: 54, top3: 88 },
  { label: '9番手以下', starts: 515, win: 11, top2: 24, top3: 44 },
];

/** クラス別の勝ちタイムの平均（秒） */
export const WIN_TIME_BY_CLASS = [
  { label: 'B1・B2', races: 15, avg: 72.71 },
  { label: 'B3', races: 16, avg: 72.99 },
  { label: 'C1', races: 47, avg: 73.61 },
  { label: 'C2', races: 79, avg: 74.17 },
  { label: 'C3', races: 46, avg: 74.89 },
];

export const pct = (n, starts) => `${((100 * n) / starts).toFixed(1)}%`;
export const fmtTime = (sec) => `1:${(sec - 60).toFixed(1)}`;
