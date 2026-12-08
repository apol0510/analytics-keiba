/**
 * 的中実績アーカイブの日別カード（MK 2026-12-08）。
 * - 日別カードの回収率は「月間回収率」にし、ページ上部の月間回収率と同じ値（同じ変数）を出す。
 *   結果が追加されるたびに月の全カードの値が変わり、過去月のカードはその月の月間回収率を出す。
 * - 日別カードの「合計配当」は出さない。ページ上部の月間合計配当は出す。
 * - 日別の的中率・的中レース数・各レースの的中配当は今のまま。
 * 予想・的中判定・買い目・購入点数・回収率の計算方式・過去の実績データは変えない（表示の構成だけ）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildMergedMonthData } from '../archiveMonthlyView.js';
import { umatanRecovery } from '../results/recoveryMode.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (s) => s
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*\*?[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

/** 日別カードのある月ページと、上部の月間回収率の変数 */
const PAGES = [
  { path: 'src/pages/archive/nankan/[year]/[month]/index.astro', monthVar: 'recoveryRateMonth' },
  { path: 'src/pages/archive/jra/[year]/[month]/index.astro', monthVar: 'monthStats.returnRate' },
  { path: 'src/pages/archive-sanrenpuku/[year]/[month].astro', monthVar: 'mRecovery' },
  { path: 'src/pages/archive-sanrenpuku-jra/[year]/[month].astro', monthVar: 'mRecovery' },
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** テンプレートの日別カード（day-summary）と、ページ上部の統計 */
function parts(path) {
  const s = stripComments(read(path));
  const tpl = s.slice(s.lastIndexOf('---') + 3);
  const daySummary = tpl.slice(tpl.indexOf('<div class="day-summary">'), tpl.indexOf('<div class="races-grid">', tpl.indexOf('<div class="day-summary">')));
  const dayStart = tpl.indexOf('day-section');
  const top = tpl.slice(0, dayStart);
  const day = tpl.slice(dayStart, tpl.indexOf('</style>') > 0 ? tpl.indexOf('<style') : undefined);
  return { s, tpl, daySummary, top, day };
}

test('日別カードの回収率は「月間回収率」で、ページ上部の月間回収率と同じ変数を出す（日別の回収率を数えない）', () => {
  for (const { path, monthVar } of PAGES) {
    const { s, daySummary, top } = parts(path);
    assert.ok(daySummary.length > 0, `${path}: 日別カードが見つからない`);
    assert.match(daySummary, /月間回収率/, `${path}: 日別カードの見出しが「月間回収率」でない`);
    assert.match(daySummary, new RegExp(`\\{${esc(monthVar)}\\}%`), `${path}: 日別カードの値が上部の月間回収率（${monthVar}）でない`);
    assert.match(top, new RegExp(`\\{${esc(monthVar)}\\}%`), `${path}: 上部の月間回収率が ${monthVar} でない`);
    assert.doesNotMatch(daySummary, /📈 回収率/, `${path}: 日別の「回収率」が残っている`);
    assert.doesNotMatch(s, /umatanDayRecovery|dayReturnRate|dayRecovery/, `${path}: 日別の回収率を数えている`);
  }
});

test('日別カードに「合計配当」を出さない・ページ上部の月間合計配当は出す', () => {
  for (const { path } of PAGES) {
    const { daySummary, top } = parts(path);
    assert.doesNotMatch(daySummary, /合計配当|totalPayout/, `${path}: 日別カードに合計配当が残っている`);
    assert.match(top, /合計配当<\/div>/, `${path}: ページ上部の合計配当が無い`);
  }
});

test('日別の的中率・的中レース数・各レースの的中配当は今のまま出す', () => {
  for (const { path } of PAGES) {
    const { daySummary, day } = parts(path);
    assert.match(daySummary, /📊 的中率: <span class="summary-value">\{[\w.]*[hH]itRate\}%<\/span>/, `${path}: 日別の的中率`);
    assert.match(day, /<div class="perfect-badge">🏆 \{\w+\.hitRaces\}\/\{\w+\.totalRaces\} ?的中<\/div>/, `${path}: 日別の的中レース数`);
    assert.match(day, /<div class="hit-badge">✅ 的中<\/div>/, `${path}: 各レースの的中`);
    assert.match(day, /<div class="payout">¥\{[^}]*payout[^}]*\.toLocaleString\(\)\}<\/div>/, `${path}: 各レースの的中配当`);
    // 的中率 → 月間回収率 の順
    if (/月間回収率/.test(daySummary)) assert.ok(daySummary.indexOf('的中率') < daySummary.indexOf('月間回収率'), `${path}: 並び`);
  }
});

test('月ページは表示ごとに archive の JSON を読み、その月の日だけで月間回収率を数える（SSR・固定値を書かない）', () => {
  for (const { path } of PAGES) {
    const { s } = parts(path);
    assert.doesNotMatch(s, /prerender = true/, `${path}: 静的生成だと結果の追加に連動しない`);
    assert.doesNotMatch(s, /月間回収率※?: <span class="summary-value">\d/, `${path}: 固定値`);
  }
  const nankan = stripComments(read(PAGES[0].path));
  assert.match(nankan, /const recoveryMonth = umatanRecovery\(days\.map\(\(k\) => monthData\[k\]\)\)/);
  const jra = stripComments(read(PAGES[1].path));
  assert.match(jra, /const rec = umatanRecovery\(monthData\)/);
  assert.match(jra, /return y === year && m === month;/);
});

// ページ（南関）と同じ手順: buildMergedMonthData → 月の全日 → umatanRecovery
const nankanMonth = (archive, y, m) => {
  const md = buildMergedMonthData(archive, {}, y, m);
  return umatanRecovery(Object.keys(md).map((k) => md[k]));
};
// ページ（中央）と同じ手順: その年月の日 → umatanRecovery
const jraMonth = (archive, y, m) => umatanRecovery(archive.filter((e) => {
  const [ey, em] = e.date.split('-');
  return ey === y && em === m;
}));

/** 新しい開催日（全レース的中・高配当）を足す。元の配列は変えない */
function withAddedDay(archive, date, venue) {
  const base = archive.find((e) => e.date.startsWith(date.slice(0, 7))) || archive[0];
  const races = base.races.map((r) => ({ ...r, isHit: true, umatan: { ...(r.umatan || {}), payout: 50000 } }));
  return [{ ...base, date, venue, venues: [venue], races, hitRaces: races.length, totalRaces: races.length, totalPayout: 50000 * races.length }, ...archive];
}

test('開催結果が追加されると、その月の月間回収率（全日別カードに出す値）が変わり、他の月は変わらない', () => {
  const nankan = JSON.parse(read('src/data/archiveResults.json'));
  const jra = JSON.parse(read('src/data/archiveResultsJra.json'));
  for (const [name, archive, calc, venue] of [['南関', nankan, nankanMonth, '大井'], ['中央', jra, jraMonth, '中山']]) {
    const latest = archive.map((e) => e.date).sort().at(-1);
    const [y, m] = latest.split('-');
    const prev = archive.map((e) => e.date).filter((d) => d.slice(0, 7) < `${y}-${m}`).sort().at(-1);
    const [py, pm] = prev.split('-');
    const before = calc(archive, y, m);
    const prevBefore = calc(archive, py, pm);
    assert.ok(before && prevBefore, `${name}: 月間回収率を数えられる`);
    const added = withAddedDay(archive, `${y}-${m}-28`, venue);
    const after = calc(added, y, m);
    assert.ok(after.rate > before.rate, `${name}: 追加した開催の結果で月間回収率が更新される（${before.rate} → ${after.rate}）`);
    assert.equal(after.days, before.days + 1, `${name}: 追加した日を数える`);
    assert.deepEqual(calc(added, py, pm), prevBefore, `${name}: 過去月の月間回収率は変わらない`);
  }
});

test('過去月のカードは、それぞれの月の月間回収率（その月の日だけで数えた値）を出す', () => {
  const nankan = JSON.parse(read('src/data/archiveResults.json'));
  const jra = JSON.parse(read('src/data/archiveResultsJra.json'));
  for (const [name, archive, calc] of [['南関', nankan, nankanMonth], ['中央', jra, jraMonth]]) {
    const months = [...new Set(archive.map((e) => e.date.slice(0, 7)))].filter((ym) => ym >= '2026-05').sort();
    assert.ok(months.length >= 3, `${name}: 複数の月がある`);
    const values = months.map((ym) => calc(archive, ...ym.split('-')));
    for (let i = 0; i < months.length; i++) {
      const own = archive.filter((e) => e.date.startsWith(months[i]));
      assert.ok(values[i], `${name} ${months[i]}: 月間回収率`);
      assert.ok(values[i].days > 0 && values[i].days <= own.length, `${name} ${months[i]}: その月の日だけで数える`);
      assert.ok(values[i].from.startsWith(months[i]) && values[i].to.startsWith(months[i]), `${name} ${months[i]}: 他の月の日を含まない`);
    }
    assert.ok(new Set(values.map((v) => v.percent1)).size > 1, `${name}: 月ごとに別の値`);
  }
});
