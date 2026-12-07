/**
 * categoryParity.test.mjs — 日付別恒久ページの導線と中身を「中央・南関で同じ水準」に固定する
 *
 * 2026-09-28: 南関の日付ページ・一覧だけに結果・導線を付け、中央（JRA）の一覧が
 * どこからもリンクされず（旧 URL の 301 経由のみ）、日付ページに結果も無いまま残っていた。
 * 4 領域横断ルールの再発防止として、片方だけ直すと落ちるようにする。
 *
 * MK 2026-12-07: 7/31 版へ回帰。無料予想ページからの一覧導線は 7/31 版の旧 URL（中央 /free-prediction-jra/archive/・
 * 南関 /free-prediction/archive/）で、301 で今の一覧へ届くことを確かめる形にした。中央の日付ページ・一覧は 7/31 版
 * （結果・パンくず・前後日なし・独自のカード一覧）を期待し、南関（今の恒久ページ）は従来どおりの水準を確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildDayResultsView, loadResultsByDate } from '../dayResultsView.js';
import { isSitemapExcluded } from './sitemapPolicy.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, 'utf8');

const CATS = [
  {
    cat: 'jra', hub: '/free-prediction/jra/archive/', page: 'src/pages/free-prediction/jra/[date].astro', hubFile: 'src/pages/free-prediction/jra/archive.astro',
    // 7/31 版: 無料予想ページ・日付ページは旧 URL へリンクし、netlify.toml の 301（/free-prediction-jra/* → /free-prediction/jra/:splat）で一覧へ届く
    legacyLink: '/free-prediction-jra/archive/',
  },
  {
    cat: 'nankan', hub: '/free-prediction/nankan/archive/', page: 'src/pages/free-prediction/nankan/[date].astro', hubFile: 'src/pages/free-prediction/nankan/archive.astro',
    // 7/31 版: 無料予想ページは /free-prediction/archive/ へリンクし、ページ自身の 301 で一覧へ届く
    legacyLink: '/free-prediction/archive/',
  },
];

/** 7/31 版の旧 URL が 301 で今の一覧へ届くか */
function legacyLinkReachesHub(cat, legacyLink, hub) {
  if (cat === 'jra') {
    const toml = read('../netlify.toml');
    const rule = toml.split('[[redirects]]').find((b) => /from = "\/free-prediction-jra\/\*"/.test(b));
    assert.ok(rule, 'netlify.toml に /free-prediction-jra/* の 301 が無い');
    assert.match(rule, /to = "\/free-prediction\/jra\/:splat"/);
    assert.match(rule, /status = 301/);
    assert.match(read('src/pages/free-prediction-jra/archive.astro'), new RegExp(`Astro\\.redirect\\('${hub.replace(/\//g, '\\/')}', 301\\)`));
  } else {
    assert.match(read('src/pages/free-prediction/archive.astro'), new RegExp(`Astro\\.redirect\\('${hub.replace(/\//g, '\\/')}', 301\\)`));
  }
  assert.ok(legacyLink.endsWith('/archive/'));
}

for (const { cat, hub, page, hubFile, legacyLink } of CATS) {
  test(`${cat}: 一覧へは無料予想ページから 7/31 版のリンク（301 経由）で辿れる`, () => {
    const f = `src/pages/free-prediction/${cat}.astro`;
    assert.ok(read(f).includes(`href="${legacyLink}"`), `${f} → ${legacyLink} のリンクが無い`);
    legacyLinkReachesHub(cat, legacyLink, hub);
  });

  if (cat === 'jra') {
    test('jra: 日付ページは 7/31 版（静的生成・最新予想と一覧への導線・title に「中央競馬 AI予想」・結果は出さない）', () => {
      const src = read(page);
      assert.match(src, /export const prerender = true;/);
      assert.match(src, /export function getStaticPaths\(\)/);
      assert.ok(src.includes('href="/free-prediction/jra/"'), '最新予想へのリンクが無い');
      assert.ok(src.includes(`href="${legacyLink}"`), '一覧へのリンクが無い');
      assert.ok(src.includes('中央競馬 AI予想'), 'title に「中央競馬 AI予想」が無い');
      // 7/31 版の日付ページは予想だけ。的中・払戻・回収率を持たない
      assert.equal(/isHit|payout|払戻|回収率|returnRate/.test(src), false);
      assert.equal(/noindex/.test(src), false);
    });
  } else {
    test(`${cat}: 日付ページは静的生成・結果あり・パンくず・前後日・一覧リンク・title に「AI予想と結果」`, () => {
      const src = read(page);
      assert.match(src, /export const prerender = true;/);
      assert.match(src, /BreadcrumbList/);
      assert.match(src, /rel="prev"/);
      assert.match(src, /rel="next"/);
      assert.ok(src.includes(hub) || src.includes('NANKAN_ARCHIVE_HUB_PATH'), '一覧へのリンクが無い');
      assert.ok(src.includes('AI予想と結果'), 'title / h1 に「AI予想と結果」が無い');
      assert.ok(/buildDayResultsView|buildShowcaseDay|buildAllNankanDatePages/.test(src + read('src/lib/nankanDateArchive.js')), '結果の組み立てが無い');
      assert.equal(/noindex/.test(src), false);
    });
  }

  if (cat === 'jra') {
    test('jra: 一覧は 7/31 版（開催日ごとのカードが日付ページへリンク・的中率や回収率を出さない）し、sitemap に載る', () => {
      const src = read(hubFile);
      assert.match(src, /export const prerender = true;/);
      assert.ok(src.includes('href={`/free-prediction/jra/${item.date}/`}'), '日付ページへのリンクが無い');
      assert.match(src, /class="archive-card"/);
      assert.equal(/的中率|回収率|returnRate/.test(src), false);
      assert.equal(isSitemapExcluded(`https://analytics.keiba.link${hub}`), false);
    });
  } else {
    test(`${cat}: 一覧は各日付の的中を出し、sitemap に載る`, () => {
      const src = read(hubFile);
      assert.match(src, /的中/);
      assert.equal(isSitemapExcluded(`https://analytics.keiba.link${hub}`), false);
    });
  }

  test(`${cat}: 結果ビューは結果アーカイブと的中数が一致し、抑え・メイン以外の買い目を出さない`, () => {
    const byDate = loadResultsByDate(cat, ROOT);
    assert.ok(byDate.size > 30, `${cat} の結果が少なすぎる`);
    for (const [date, e] of [...byDate].slice(0, 20)) {
      const v = buildDayResultsView(e);
      assert.equal(v.hitRaces, e.races.filter((r) => r.isHit).length, `${cat} ${date}`);
      const json = JSON.stringify(v);
      for (const banned of ['抑え', 'bettingLines', 'computerIndex', '"pt"']) assert.equal(json.includes(banned), false, `${cat} ${date}: ${banned}`);
    }
  });
}

test('旧 URL /free-prediction-jra/ へのリンクは、すべて 301 で今の URL へ届く（7/31 版のリンクを行き止まりにしない）', () => {
  const walk = (dir) => readdirSync(`${ROOT}${dir}`, { withFileTypes: true }).flatMap((d) => (
    d.isDirectory() ? walk(`${dir}${d.name}/`) : d.name.endsWith('.astro') ? [`${dir}${d.name}`] : []));
  const hits = walk('src/pages/').filter((f) => read(f).includes('href="/free-prediction-jra/archive/"'));
  // 7/31 版では中央の無料予想ページと日付ページの 2 つが旧 URL を使う
  assert.deepEqual(hits.sort(), ['src/pages/free-prediction/jra.astro', 'src/pages/free-prediction/jra/[date].astro']);
  legacyLinkReachesHub('jra', '/free-prediction-jra/archive/', '/free-prediction/jra/archive/');
  // 301 の行き先（今の一覧ページ）が実在する
  assert.match(read('src/pages/free-prediction/jra/archive.astro'), /export const prerender = true;/);
});

test('結果表示の単一源は dayResultsView（南関の日付ページ）・7/31 版の中央の日付ページは結果を計算しない', () => {
  assert.match(read('src/lib/nankanDateArchive.js'), /from '\.\/dayResultsView\.js'/);
  // 7/31 版の中央の日付ページは予想だけ（結果・払戻を独自に組み立てない）
  assert.equal(/isHit|payout|払戻|buildDayResultsView/.test(read('src/pages/free-prediction/jra/[date].astro')), false);
  for (const f of ['src/lib/dayResultsView.js', 'src/components/DayResultsSummary.astro']) {
    const src = read(f).replace(/\/\*\*[\s\S]*?\*\//g, '');
    for (const w of ['computerIndex', 'sourceComputerIndex', 'getHorseAiIndex', 'osaeClassification', 'mainRaceBetting']) {
      assert.equal(src.includes(w), false, `${f}: ${w}`);
    }
  }
});

test('一覧の見た目: 南関は共通部品 DateArchiveHub（ガラスモーフィズム）・中央は 7/31 版のカード一覧', () => {
  assert.match(read('src/pages/free-prediction/nankan/archive.astro'), /<DateArchiveHub/);
  const c = read('src/components/DateArchiveHub.astro');
  assert.match(c, /backdrop-filter/);
  // 同系色で潰さない: 日付・競馬場・的中で色を分ける
  for (const v of ['--t-name', '--t-action', '--t-hit']) assert.ok(c.includes(v), v);
  const jra = read('src/pages/free-prediction/jra/archive.astro');
  for (const cls of ['card-grid', 'archive-card', 'card-date', 'card-venues']) assert.ok(jra.includes(`class="${cls}"`), cls);
});
