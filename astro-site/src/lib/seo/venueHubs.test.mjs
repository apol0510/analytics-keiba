/**
 * 南関 4 場の入口ページ（/free/nankan/<venue>/）と重賞ページ（/jushou/<slug>/）の固定（2026-12-05 MK「訪問者を増やして」）
 *
 * - 的中だけを出す（外れ・分母を出さない・共通 A-2）
 * - 入口は SSR ＋ setPublicCdnCache（Function を増やさない）・重賞は prerender
 * - 事実（日付・距離・競馬場）がリポジトリのデータと一致する
 *
 * MK 2026-12-07: 画面は 7/31 版。重賞ページ（/jushou/<slug>/）は 7/31 版の無料予想（/free-prediction/）へ 301。
 * 2026-12-30: 競馬場の入口ページ（/free/nankan/<venue>/）は検索から来る人の入口として復活。7/31 版の画面からはリンクしない。
 * 的中だけを出す規則・データの事実（日付・距離・前年の的中）の検査は変えていない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import {
  VENUE_HUBS, hubById, venueRecentHits, raceHitOn, archiveRacesOn, venueFaq, faqPageLd, breadcrumbLd, jpDate, venueCourseLinks,
} from './venueHubs.mjs';
import { BIG_RACES, upcomingBigRaces, bigRacePath } from './bigRaces.mjs';
import { pickHubDate, nankanVenueDates, buildNankanVenueViewpoints } from '../freeViewpoints/loadRaceViewpoints.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

test('入口は南関 4 場・URL は /free/nankan/<slug>/・slug は予想データ・コース記事と同じ', () => {
  assert.deepEqual(VENUE_HUBS.map((h) => h.id), ['ooi', 'kawasaki', 'funabashi', 'urawa']);
  for (const h of VENUE_HUBS) {
    assert.equal(h.path, `/free/nankan/${h.id}/`);
    assert.ok(existsSync(join(ROOT, `src/pages/free/nankan/${h.id}.astro`)), `${h.id}: ページが無い`);
    for (const c of venueCourseLinks(h.id)) {
      const slug = c.url.replace('/blog/course/', '').replace(/\/$/, '');
      assert.ok(existsSync(join(ROOT, `src/pages/blog/course/${slug}.astro`)), `${slug}: 記事が無い`);
    }
  }
});

const day = (date, venue, races) => ({ date, venue, races });
const r = (n, hit, payout, extra = {}) => ({ raceNumber: n, raceName: `R${n}`, betType: '馬単', isHit: hit, umatan: { combination: '1-2', payout }, ...extra });

test('最近の的中: 的中だけ・新しい開催日から・直近 N 開催日まで・最高配当', () => {
  const days = [
    day('2026-12-04', '大井', [r(1, false, 9000), r(2, true, 1510), r(3, true, 6990)]),
    day('2026-12-03', '川崎', [r(1, true, 99999)]),
    day('2026-12-02', '大井', [r(5, true, 800)]),
    day('2026-11-30', '大井', [r(7, true, 50000)]),
  ];
  const v = venueRecentHits(days, '大井', { meetings: 2, limit: 10 });
  assert.deepEqual(v.hits.map((h) => `${h.date}:${h.raceNumber}`), ['2026-12-04:3R', '2026-12-04:2R', '2026-12-02:5R']);
  assert.equal(v.best.payout, 6990, '外れ・他場・範囲外の開催日を拾っている');
  assert.ok(v.hits.every((h) => h.payout > 0));
});

test('最近の的中: 複数会場の日はレースの venue で分ける・旧形式（hit / payout）も読む', () => {
  const days = [day('2026-12-01', '大井・船橋', [
    { raceNumber: '1R', raceName: 'a', venue: '船橋', hit: true, payout: 1200 },
    { raceNumber: '2R', raceName: 'b', venue: '大井', hit: true, payout: 3400 },
  ])];
  assert.deepEqual(venueRecentHits(days, '船橋').hits.map((h) => h.payout), [1200]);
  assert.deepEqual(venueRecentHits(days, '浦和').hits, []);
});

test('本番データ: どの競馬場でも的中が拾え、外れは 1 件も混ざらない', () => {
  const days = JSON.parse(read('src/data/archiveResults.json'));
  for (const h of VENUE_HUBS) {
    const v = venueRecentHits(days, h.name);
    assert.ok(v.hits.length > 0, `${h.name}: 的中が 0 件（読み方がずれている）`);
    for (const x of v.hits) {
      const src = days.find((d) => d.date === x.date).races.find((rr) => `${String(rr.raceNumber).replace(/R$/, '')}R` === x.raceNumber && (rr.venue ?? h.name) === h.name);
      assert.ok(src && (src.isHit ?? src.hit), `${h.name} ${x.date} ${x.raceNumber}: 外れを出している`);
    }
  }
});

test('入口に出す開催日: 今日 → 先の日 → 無し（過去の開催は今日の予想として出さない）', () => {
  assert.equal(pickHubDate(['2026-12-03', '2026-12-05', '2026-12-08'], '2026-12-05'), '2026-12-05');
  assert.equal(pickHubDate(['2026-12-03', '2026-12-08', '2026-12-07'], '2026-12-05'), '2026-12-07');
  assert.equal(pickHubDate(['2026-12-03'], '2026-12-05'), null);
  assert.equal(pickHubDate([], '2026-12-05'), null);
});

test('本番データ: 会場別の見どころは /free/nankan/ と同じ組み立て（1 会場ぶん・公開範囲の DTO だけ）', () => {
  const dates = nankanVenueDates('ooi', ROOT);
  assert.ok(dates.length > 0);
  const view = buildNankanVenueViewpoints('ooi', dates[0], ROOT);
  assert.equal(view.venues.length, 1);
  assert.equal(view.venues[0].venue, '大井');
  const row = view.venues[0].races[0].horseRows[0];
  for (const k of ['pt', 'aiScore', 'role', 'features', 'bets', 'bettingLines']) assert.equal(k in row, false, `${k} が混ざっている`);
  assert.equal(buildNankanVenueViewpoints('ooi', '1999-01-01', ROOT), null);
  assert.equal(buildNankanVenueViewpoints('../x', dates[0], ROOT), null);
});

test('入口ページ: SSR ＋ CDN キャッシュ・Cookie / 会員判定なし・301 が残っていない・リンク先は 7/31 版のページ', () => {
  const toml = read('netlify.toml');
  for (const h of VENUE_HUBS) {
    const s = read(`src/pages/free/nankan/${h.id}.astro`);
    assert.match(s, /export const prerender = false;/);
    assert.match(s, /setPublicCdnCache\(Astro\)/);
    assert.equal(toml.includes(`from = "/free/nankan/${h.id}`), false, `${h.id}: netlify.toml の 301 がページより先に効く`);
    for (const w of ['Astro.cookies', 'gatePaidPage', 'verifyPlanAccess']) assert.equal(s.includes(w), false, `${h.id}: ${w}`);
  }
  const body = read('src/components/seo/VenueHubPage.astro');
  for (const w of ['Astro.cookies', 'gatePaidPage', 'verifyPlanAccess', 'AccessControl', "credentials: 'include'", 'searchParams']) {
    assert.equal(body.includes(w), false, w);
  }
  // 301 になっているページ・終了したキャンペーンへ案内しない
  for (const w of ['"/free/"', "'/free/'", '/free/nankan/"', '/free/jra/', '/course/compare/', 'PremiumCampaignCard']) assert.equal(body.includes(w), false, w);
  for (const w of ['/free-prediction/nankan/', '/free-prediction/jra/', '/pricing/']) assert.ok(body.includes(w), w);
});

test('入口・重賞ページに分母・外れの表示を書かない（共通 A-2）', () => {
  for (const p of ['src/components/seo/VenueHubPage.astro', 'src/pages/jushou/[slug].astro']) {
    const s = read(p).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(s, /不的中|✗|❌|的中率|hitRate|totalRaces|missRaces|レース中/, p);
    assert.doesNotMatch(s, /\{[^}]*\}\s*\/\s*\{[^}]*\}\s*R/, `${p}: 分母`);
  }
});

test('FAQ・パンくずの構造化データ', () => {
  const faq = venueFaq(hubById('kawasaki'));
  assert.ok(faq.length >= 3);
  const ld = faqPageLd(faq);
  assert.equal(ld['@type'], 'FAQPage');
  assert.equal(ld.mainEntity[0].acceptedAnswer.text, faq[0].a);
  const bc = breadcrumbLd([{ name: 'ホーム', path: '/' }, { name: '川崎競馬予想', path: '/free/nankan/kawasaki/' }]);
  assert.equal(bc.itemListElement[1].item, 'https://analytics.keiba.link/free/nankan/kawasaki/');
  assert.equal(bc.itemListElement[1].position, 2);
});

test('日付表記: 曜日は暦から', () => {
  assert.equal(jpDate('2026-12-29'), '12月29日（火）');
  assert.equal(jpDate('2026-12-05', { weekday: false }), '12月5日');
});

test('東京大賞典: 競馬場・距離が前年の記録と一致・前年の的中が archive から読める', () => {
  const race = BIG_RACES.find((x) => x.slug === 'tokyo-daishoten');
  assert.equal(bigRacePath(race), '/jushou/tokyo-daishoten/');
  assert.equal(race.date, '2026-12-29');
  // 前年の記録（horseHistories の過去走）: 2025-12-29 大井 ダ2000 東京大賞典
  const dir = join(ROOT, 'src/data/horseHistories/jra/2026/11');
  const found = readdirSync(dir).some((f) => {
    const s = readFileSync(join(dir, f), 'utf8');
    return /"date":\s*"2025-12-29",\s*"venue":\s*"大井",\s*"raceName":\s*"東京大賞典",\s*"surface":\s*"ダ",\s*"distanceMeters":\s*2000/.test(s);
  });
  assert.ok(found, '前年の東京大賞典（大井ダ2000）の記録が見つからない');
  assert.equal(race.venueName, '大井');
  assert.equal(race.distance, 2000);
  // コース記事の基本情報
  const article = read('src/pages/blog/course/ooi-2000m.astro');
  assert.equal(race.course.direction, '右回り・外回り');
  assert.ok(article.includes('右回り（外回り）') && article.includes('386m') && article.includes(`${race.course.favoriteTop3}%`));

  const prev = raceHitOn(JSON.parse(read('src/data/archiveResults_2025-12.json')), '2025-12-29', race.match);
  assert.equal(prev.payout, 17890);
  const prevS = raceHitOn(JSON.parse(read('src/data/archiveSanrenpukuResults_2025-12.json')), '2025-12-29', race.match);
  assert.equal(prevS.payout, 2750);
  assert.equal(archiveRacesOn(JSON.parse(read('src/data/archiveResults_2025-12.json')), '2025-12-29')[0].venue, '大井');
});

test('重賞: 的中でなければ出さない・開催後は入口に出さない・ページは prerender', () => {
  const archive = [{ date: '2026-12-29', venue: '大井', races: [{ raceNumber: 9, raceName: '東京大賞典（ＧI）', isHit: false, umatan: { payout: 5000 } }] }];
  assert.equal(raceHitOn(archive, '2026-12-29', '東京大賞典'), null);
  assert.equal(upcomingBigRaces('ooi', '2026-12-29').length, 1);
  assert.equal(upcomingBigRaces('ooi', '2026-12-30').length, 0);
  assert.equal(upcomingBigRaces('kawasaki', '2026-12-05').length, 0);
  // 7/31 版に重賞ページは無い: /free-prediction/ へ 301（クエリを引き継ぐ）
  const jushou = read('src/pages/jushou/[slug].astro');
  assert.match(jushou, /export const prerender = false;/);
  assert.match(jushou, /return Astro\.redirect\('\/free-prediction\/' \+ Astro\.url\.search, 301\);/);
});

test('内部リンク: 7/31 版の画面から入口・重賞ページへ内部リンクを張らない（トップ・フッター・コース記事）', () => {
  const files = ['src/layouts/BaseLayout.astro', 'src/pages/index.astro',
    ...readdirSync(join(ROOT, 'src/pages/blog/course')).map((f) => `src/pages/blog/course/${f}`)];
  assert.ok(files.length > 20);
  for (const f of files) {
    const s = read(f);
    for (const h of VENUE_HUBS) assert.equal(s.includes(`href="${h.path}"`), false, `${f}: ${h.path}`);
    assert.equal(s.includes('href="/jushou/'), false, `${f}: /jushou/`);
  }
  // 南関の無料予想へはトップから辿れる
  assert.ok(read('src/pages/index.astro').includes('href="/free-prediction/nankan/"'));
});
