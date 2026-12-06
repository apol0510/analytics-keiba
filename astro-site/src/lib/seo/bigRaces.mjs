/**
 * bigRaces.mjs — 重賞の特設ページ（/jushou/<slug>/）の単一源（純粋・I/O なし）
 *
 * 恒久 URL を開催の数週間前から置き、「東京大賞典 予想」等の検索で index させる（2026-12-05 MK「訪問者を増やして」）。
 * 当日の無料予想は predictions/<date>-<venue>.json が取り込まれたビルドで自動的に載る（ページは prerender）。
 *
 * ⚠️ 事実は確かめたものだけ書く:
 *   - 開催日・回次・格付: 南関東4競馬場公式（nankankeiba.com）の開催日程（2026-12-05 確認）
 *   - 距離・コース: 前年の同レースの記録（src/data/horseHistories の 2025-12-29 大井 ダ2000 東京大賞典）と
 *     コース記事（/blog/course/ooi-2000m/ の基本情報表）
 *   - 前年の的中: src/data/archiveResults_2025-12.json / archiveSanrenpukuResults_2025-12.json
 *   予想・人気・出走馬・発走時刻など、確かめていない値は書かない。
 */

export const BIG_RACES = Object.freeze([
  Object.freeze({
    slug: 'tokyo-daishoten',
    name: '東京大賞典',
    grade: 'GI',
    edition: 72,
    date: '2026-12-29',
    venueId: 'ooi',
    venueName: '大井',
    surface: 'ダート',
    distance: 2000,
    // コース記事 /blog/course/ooi-2000m/ の基本情報表
    course: Object.freeze({ direction: '右回り・外回り', lap: 1600, straight: 386, start: 'バックストレッチ〜3コーナー手前', favoriteTop3: 90.6 }),
    courseUrl: '/blog/course/ooi-2000m/',
    // レース名の部分一致（archive・予想データの raceName）
    match: '東京大賞典',
    // 前年の同レース（archive の日付）
    previous: Object.freeze([Object.freeze({ year: 2025, date: '2025-12-29' })]),
  }),
]);

export const bigRacePath = (race) => `/jushou/${race.slug}/`;
export const bigRaceBySlug = (slug) => BIG_RACES.find((r) => r.slug === slug) || null;

/** その競馬場で、今日以降に行われる重賞（日付の近い順） */
export function upcomingBigRaces(venueId, todayJst) {
  return BIG_RACES
    .filter((r) => r.venueId === venueId && r.date >= todayJst)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}
