/**
 * ooi1650Races.mjs — 大井 1650m（左回り）の 2026 年の全レース（記事 /blog/course/ooi-1650m/ のデータ）
 *
 * 出所: keiba-data-shared の確定結果（nankan/results/2026/<月>/*-OOI.json の distance 1650）。2026-03-12〜12-24 の 16 レース。
 * 記事の文章に書いた数字がこの表と一致することを ooi1650Races.test.mjs が確かめる。
 */

/** numbers / popularity は 1〜3 着の馬番 / 人気。umatan は馬単の払戻（100 円あたり） */
export const RACES = [
  { date: '2026-03-12', name: '花月特別', going: '良', runners: 14, time: '1:46.9', numbers: [2, 11, 7], popularity: [4, 1, 3], umatan: 3500 },
  { date: '2026-03-26', name: 'スノードロップ賞', going: '不良', runners: 13, time: '1:45.3', numbers: [5, 7, 9], popularity: [10, 2, 9], umatan: 46820 },
  { date: '2026-04-16', name: 'かに座特別', going: '不良', runners: 10, time: '1:47.3', numbers: [7, 5, 6], popularity: [2, 1, 5], umatan: 890 },
  { date: '2026-04-30', name: 'トーラス特別', going: '稍重', runners: 14, time: '1:45.9', numbers: [9, 12, 14], popularity: [1, 4, 5], umatan: 1360 },
  { date: '2026-05-21', name: '桂坂賞', going: '稍重', runners: 14, time: '1:45.2', numbers: [2, 13, 10], popularity: [1, 2, 3], umatan: 1370 },
  { date: '2026-06-11', name: 'こと座特別', going: '稍重', runners: 10, time: '1:47.0', numbers: [4, 7, 6], popularity: [1, 4, 3], umatan: 1080 },
  { date: '2026-07-02', name: '海王星特別', going: '不良', runners: 14, time: '1:45.6', numbers: [11, 2, 8], popularity: [1, 6, 8], umatan: 2060 },
  { date: '2026-07-23', name: 'ベガ賞', going: '良', runners: 12, time: '1:44.8', numbers: [9, 5, 3], popularity: [2, 3, 4], umatan: 1310 },
  { date: '2026-08-16', name: 'ミッドサマー特別', going: '重', runners: 13, time: '1:46.5', numbers: [3, 13, 4], popularity: [3, 2, 1], umatan: 3130 },
  { date: '2026-09-03', name: 'うお座特別', going: '良', runners: 10, time: '1:46.1', numbers: [2, 7, 6], popularity: [4, 3, 6], umatan: 2350 },
  { date: '2026-09-17', name: 'ペルセウス賞', going: '不良', runners: 9, time: '1:44.0', numbers: [8, 7, 10], popularity: [1, 7, 6], umatan: 2900 },
  { date: '2026-10-08', name: 'みずがめ座特別', going: '良', runners: 13, time: '1:45.9', numbers: [13, 1, 8], popularity: [3, 2, 4], umatan: 3100 },
  { date: '2026-10-29', name: 'アンドロメダ賞', going: '稍重', runners: 14, time: '1:45.6', numbers: [8, 14, 3], popularity: [3, 6, 2], umatan: 7300 },
  { date: '2026-11-19', name: 'ぎょしゃ座特別', going: '重', runners: 12, time: '1:45.6', numbers: [10, 9, 2], popularity: [6, 7, 3], umatan: 20240 },
  { date: '2026-12-03', name: 'ゼームス坂賞', going: '良', runners: 14, time: '1:45.9', numbers: [4, 12, 8], popularity: [1, 2, 9], umatan: 1730 },
  { date: '2026-12-24', name: 'ノエル特別', going: '不良', runners: 13, time: '1:47.9', numbers: [11, 10, 5], popularity: [3, 7, 5], umatan: 6460 },
];

/** 人気別（popularity 6 は 6 番人気以下の合計） */
export const BY_POPULARITY = [
  { popularity: 1, starts: 16, win: 6, top2: 8, top3: 9 },
  { popularity: 2, starts: 14, win: 2, top2: 7, top3: 8 },
  { popularity: 3, starts: 16, win: 4, top2: 6, top3: 10 },
  { popularity: 4, starts: 16, win: 2, top2: 4, top3: 6 },
  { popularity: 5, starts: 16, win: 0, top2: 0, top3: 3 },
  { popularity: 6, starts: 121, win: 2, top2: 7, top3: 12 },
];

/** 馬番別 */
export const BY_GATE = [
  { gate: 1, starts: 16, win: 0, top2: 1, top3: 1 },
  { gate: 2, starts: 15, win: 3, top2: 4, top3: 5 },
  { gate: 3, starts: 16, win: 1, top2: 1, top3: 3 },
  { gate: 4, starts: 15, win: 2, top2: 2, top3: 3 },
  { gate: 5, starts: 16, win: 1, top2: 3, top3: 4 },
  { gate: 6, starts: 16, win: 0, top2: 0, top3: 3 },
  { gate: 7, starts: 16, win: 1, top2: 5, top3: 6 },
  { gate: 8, starts: 16, win: 2, top2: 2, top3: 5 },
  { gate: 9, starts: 16, win: 2, top2: 3, top3: 4 },
  { gate: 10, starts: 16, win: 1, top2: 2, top3: 4 },
  { gate: 11, starts: 13, win: 2, top2: 3, top3: 3 },
  { gate: 12, starts: 12, win: 0, top2: 2, top3: 2 },
  { gate: 13, starts: 10, win: 1, top2: 3, top3: 3 },
  { gate: 14, starts: 6, win: 0, top2: 1, top3: 2 },
];

export const pct = (n, starts) => `${((100 * n) / starts).toFixed(1)}%`;

/** 馬番の範囲 [from, to] の合計 */
export function gateRange(from, to) {
  return BY_GATE.filter((g) => g.gate >= from && g.gate <= to).reduce(
    (a, g) => ({ starts: a.starts + g.starts, win: a.win + g.win, top2: a.top2 + g.top2, top3: a.top3 + g.top3 }),
    { starts: 0, win: 0, top2: 0, top3: 0 },
  );
}
