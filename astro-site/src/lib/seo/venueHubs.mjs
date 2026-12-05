/**
 * venueHubs.mjs — 南関 4 場の「今日の予想」入口ページ（/free/nankan/<venue>/）と重賞ページの単一源（純粋・I/O なし）
 *
 * 2026-12-05 MK「訪問者を増やして」: 「大井競馬予想」「川崎競馬 AI予想 無料」等の検索に、
 * 毎日中身が入れ替わる**恒久 URL** で応える（日付ごとの URL は index されにくい）。
 *
 * - 競馬場の事実（回り・直線・距離ごとの記事）は nankanCourseCompare.mjs（＝コース記事の表）だけを使う
 * - 的中は archive の現行の形（isHit・umatan.payout）と旧形式（hit・payout）を topHitView.js と同じ規則で読む
 * - 的中だけを出す（外れ・分母・的中率は出さない。全件と算定ルールは /archive/ にだけ置く・共通 A-2）
 */
import { VENUES, distancesByVenue, courseUrl, COURSES } from './nankanCourseCompare.mjs';
import { isHitRace, racePayout } from '../results/topHitView.js';

export const SITE_ORIGIN = 'https://analytics.keiba.link';

/** 入口ページ（slug は predictions/YYYY-MM-DD-<slug>.json・blog/course/<slug>-*・/course/<slug>/ と同じ） */
export const VENUE_HUBS = Object.freeze(
  VENUES.map((v) => Object.freeze({
    id: v.id,
    name: v.name,
    path: `/free/nankan/${v.id}/`,
    courseGuide: `/course/${v.id}/`,
    direction: v.direction,
    straight: v.straight,
    note: v.note,
  })),
);

export const hubById = (id) => VENUE_HUBS.find((h) => h.id === id) || null;
export const hubByName = (name) => VENUE_HUBS.find((h) => h.name === name) || null;

/** その競馬場のコース記事（短い距離順）。1番人気の成績がある距離は数字も添える */
export function venueCourseLinks(id) {
  return distancesByVenue(id).map((c) => {
    const stats = COURSES.find((x) => x.venue === c.venue && x.distance === c.distance) || null;
    return { distance: c.distance, url: courseUrl(c), favorite: stats ? stats.favorite : null };
  });
}

/** 'YYYY-MM-DD' → { m, d, w }（曜日は暦から計算） */
export function jpDateParts(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), w: '日月火水木金土'[new Date(t).getUTCDay()] };
}

/** 'YYYY-MM-DD' → '12月29日（火）' */
export function jpDate(iso, { weekday = true } = {}) {
  const p = jpDateParts(iso);
  if (!p) return '';
  return weekday ? `${p.m}月${p.d}日（${p.w}）` : `${p.m}月${p.d}日`;
}

const raceNo = (race) => {
  const n = String(race?.raceNumber ?? '').replace(/R$/i, '');
  return n ? `${n}R` : '';
};

/**
 * archive の 1 日分の中から、その競馬場のレースだけを返す（複数会場の日はレースの venue で分ける）。
 */
function venueRaces(day, venueName) {
  const races = Array.isArray(day?.races) ? day.races : [];
  return races.filter((r) => (r?.venue ?? day?.venue) === venueName);
}

/**
 * 競馬場の最近の的中（的中だけ・直近 N 開催日・配当の大きい順）。
 *
 * @param {Array} days archiveResults.json（新しい順の配列）
 * @param {string} venueName '大井' 等
 * @param {{meetings?: number, limit?: number}} [opts] meetings … 直近何開催日を見るか / limit … 最大件数
 * @returns {{hits: Array<{date:string,raceNumber:string,raceName:string,betType:string,combination:string,payout:number}>, best: object|null}}
 */
export function venueRecentHits(days, venueName, { meetings = 5, limit = 8 } = {}) {
  const list = Array.isArray(days) ? [...days].sort((a, b) => (String(a?.date) < String(b?.date) ? 1 : -1)) : [];
  const hits = [];
  let seen = 0;
  for (const day of list) {
    const races = venueRaces(day, venueName);
    if (races.length === 0) continue;
    seen += 1;
    for (const race of races) {
      if (!isHitRace(race)) continue;
      const payout = racePayout(race);
      if (payout <= 0) continue;
      hits.push({
        date: String(day.date),
        raceNumber: raceNo(race),
        raceName: race?.raceName || '',
        betType: race?.betType || '馬単',
        combination: race?.umatan?.combination || '',
        payout,
      });
    }
    if (seen >= meetings) break;
  }
  const best = hits.reduce((b, h) => (!b || h.payout > b.payout ? h : b), null);
  // 配当の大きい順（同額は新しい日から）。好走を主役にする（共通 A-2）
  const shown = [...hits]
    .sort((a, b) => b.payout - a.payout || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, limit);
  return { hits: shown, best };
}

/**
 * archive（配列形式 `[{date, races}]` / 入れ子形式 `{YYYY:{MM:{DD:{races}}}}` のどちらも）から
 * 指定日のレース一覧を返す。
 */
export function archiveRacesOn(archive, date) {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''));
  if (!p || !archive) return [];
  if (Array.isArray(archive)) {
    return archive.filter((d) => d?.date === date).flatMap((d) => (Array.isArray(d.races) ? d.races.map((r) => ({ venue: d.venue, ...r })) : []));
  }
  const day = archive?.[p[1]]?.[p[2]]?.[p[3]];
  return Array.isArray(day?.races) ? day.races.map((r) => ({ venue: day.venue, ...r })) : [];
}

/**
 * 指定日・レース名（部分一致）の的中を返す。的中でなければ null（外れは出さない）。
 */
export function raceHitOn(archive, date, nameIncludes) {
  const race = archiveRacesOn(archive, date).find((r) => String(r?.raceName ?? '').includes(nameIncludes));
  if (!race || !isHitRace(race)) return null;
  const payout = racePayout(race);
  if (payout <= 0) return null;
  return { date, raceNumber: raceNo(race), raceName: race.raceName, betType: race.betType || '', payout };
}

/** FAQPage の JSON-LD */
export function faqPageLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
}

/** BreadcrumbList の JSON-LD（path はサイト内の絶対パス） */
export function breadcrumbLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: `${SITE_ORIGIN}${it.path}`,
    })),
  };
}

/** JSON を <script type="application/ld+json"> に安全に埋める */
export const ldJson = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');

/** 競馬場の入口ページの FAQ（事実はコース記事の表・取込の流れ・公開範囲だけ） */
export function venueFaq(hub) {
  return [
    {
      q: `${hub.name}競馬の今日の予想は無料で見られますか？`,
      a: `はい。${hub.name}競馬の開催日は、全レースの AI の印と、出走馬の近走から見た距離・騎手・コースの替わりをこのページで無料公開しています。登録なしで見られます。`,
    },
    {
      q: `${hub.name}競馬の予想はいつ公開されますか？`,
      a: `出走表がそろいしだい、開催前日の夜から当日の朝に公開します。開催の無い日は、次の${hub.name}開催ぶんが出るまで最近の的中を載せています。`,
    },
    {
      q: 'AI の買い目や AI 総合指数はどこで見られますか？',
      a: 'レースごとの買い目と AI 総合指数は有料版（Premium）で公開しています。無料予想と同じレースを、本命・対抗・買い目まで見られます。',
    },
    {
      q: `${hub.name}競馬場のコースの特徴は？`,
      a: `${hub.name}競馬場は${hub.direction}、直線${hub.straight}m（${hub.note}）。距離ごとの1番人気の成績や有利な馬番はコース記事で解説しています。`,
    },
  ];
}
