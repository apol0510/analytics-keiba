/**
 * 的中実績アーカイブの日別カード「月間累積回収率」（MK 2026-12-08 確定・#984 の「全カードに最新の月間回収率」を置き換え）。
 * - 各日別カードは、月初からその開催日までの月間累積回収率（払戻合計 ÷ 購入金額合計・既存の計算方式。日別の率の平均にしない）
 * - 新しい開催結果を足しても、それより前の開催日の値は変わらない。最新の開催日の値 = ページ上部の月間回収率
 * - 翌月は月初から積み上げ直す
 * - 日別カードに合計配当は出さない。日別の的中率・的中レース数・各レースの的中配当と、上部の月間合計配当は出す
 * 予想・的中判定・買い目・購入点数・回収率の基本の計算方式・実績データは変えない（表示だけ）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildMergedMonthData, dayKeyToInt } from '../archiveMonthlyView.js';
import { umatanRecovery, umatanCumulativeRecovery, RECOVERY_MODES } from '../results/recoveryMode.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (s) => s
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*\*?[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const NANKAN_PAGE = 'src/pages/archive/nankan/[year]/[month]/index.astro';
const JRA_PAGE = 'src/pages/archive/jra/[year]/[month]/index.astro';
const SAN_NANKAN = 'src/pages/archive-sanrenpuku/[year]/[month].astro';
const SAN_JRA = 'src/pages/archive-sanrenpuku-jra/[year]/[month].astro';
/** 日別カードのある月ページと、日別カードに出す累積の値 */
const PAGES = [
  { path: NANKAN_PAGE, dayVar: 'cumulativeRate' },
  { path: JRA_PAGE, dayVar: 'cumulativeRate' },
  { path: SAN_NANKAN, dayVar: 'cumulativeRateByDay[day]' },
  { path: SAN_JRA, dayVar: 'cumulativeRateByDay[day]' },
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parts(path) {
  const s = stripComments(read(path));
  const tpl = s.slice(s.lastIndexOf('---') + 3);
  const at = tpl.indexOf('<div class="day-summary">');
  const daySummary = tpl.slice(at, tpl.indexOf('<div class="races-grid">', at));
  const dayStart = tpl.indexOf('day-section');
  return { s, daySummary, top: tpl.slice(0, dayStart), day: tpl.slice(dayStart, tpl.indexOf('<style')) };
}

test('日別カードの見出しは「月間累積回収率」で、値はその日までの累積（上部の月間回収率の変数をそのまま出さない）', () => {
  for (const { path, dayVar } of PAGES) {
    const { s, daySummary } = parts(path);
    assert.ok(daySummary.length > 0, `${path}: 日別カードが見つからない`);
    assert.match(daySummary, /📈 月間累積回収率※?: <span/, `${path}: 見出しが「月間累積回収率」でない`);
    assert.match(daySummary, new RegExp(`\\{${esc(dayVar)}\\}%`), `${path}: 値が累積（${dayVar}）でない`);
    assert.doesNotMatch(daySummary, /📈 (月間)?回収率※?:/, `${path}: 「回収率」「月間回収率」の見出しが残っている`);
    assert.doesNotMatch(daySummary, /\{(recoveryRateMonth|monthStats\.returnRate|mRecovery)\}/, `${path}: 上部の月間回収率を全カードに出している`);
    assert.doesNotMatch(s, /umatanDayRecovery|dayReturnRate|dayRecovery/, `${path}: 日別の回収率を数えている`);
  }
  for (const p of [NANKAN_PAGE, JRA_PAGE]) {
    assert.match(read(p), /umatanCumulativeRecovery\(/, `${p}: 累積の単一源（recoveryMode.js）を通っていない`);
  }
});

test('三連複の累積は月間回収率と同じ式（払戻合計 ÷ 購入金額合計）を古い順に積み上げ、表示の切り替えに従う', () => {
  for (const [p, inv] of [[SAN_NANKAN, 'investedOfDay(dd)'], [SAN_JRA, '(dd.totalBetPoints || 0) * 100']]) {
    const s = stripComments(read(p));
    assert.match(s, /for \(const \{ day, dd \} of \[\.\.\.days\]\.reverse\(\)\)/, `${p}: 古い順に積み上げていない`);
    assert.ok(s.includes(`cInvested += ${inv};`), `${p}: 購入金額が月間回収率と同じ式でない`);
    assert.match(s, /cumulativeRateByDay\[day\] = SANRENPUKU_RECOVERY_SHOWN && cInvested > 0 \? Math\.round\(\(cPayout \/ cInvested\) \* 100\) : null;/, `${p}: 累積の式`);
  }
});

test('日別カードに「合計配当」を出さない・ページ上部の月間合計配当は出す', () => {
  for (const { path } of PAGES) {
    const { daySummary, top } = parts(path);
    assert.doesNotMatch(daySummary, /合計配当|totalPayout/, `${path}: 日別カードに合計配当が残っている`);
    assert.match(top, /合計配当<\/div>/, `${path}: ページ上部の合計配当が無い`);
  }
});

test('日別の的中率・的中レース数・各レースの的中配当は今のまま出す（的中率 → 月間累積回収率の順）', () => {
  for (const { path } of PAGES) {
    const { daySummary, day } = parts(path);
    assert.match(daySummary, /📊 的中率: <span class="summary-value">\{[\w.]*[hH]itRate\}%<\/span>/, `${path}: 日別の的中率`);
    assert.match(day, /<div class="perfect-badge">🏆 \{\w+\.hitRaces\}\/\{\w+\.totalRaces\} ?的中<\/div>/, `${path}: 日別の的中レース数`);
    assert.match(day, /<div class="hit-badge">✅ 的中<\/div>/, `${path}: 各レースの的中`);
    assert.match(day, /<div class="payout">¥\{[^}]*payout[^}]*\.toLocaleString\(\)\}<\/div>/, `${path}: 各レースの的中配当`);
    assert.ok(daySummary.indexOf('的中率') < daySummary.indexOf('月間累積回収率'), `${path}: 並び`);
  }
  for (const { path } of PAGES) assert.doesNotMatch(parts(path).s, /prerender = true/, `${path}: 結果の追加に連動しない`);
});

// ── ページと同じ手順で、実際の archive で数える ──
/** 南関: buildMergedMonthData → 日を古い順に → 累積 / 上部 */
function nankanMonth(archive, y, m) {
  const md = buildMergedMonthData(archive, {}, y, m);
  const asc = Object.keys(md).sort((a, b) => dayKeyToInt(a) - dayKeyToInt(b) || a.localeCompare(b));
  const entries = asc.map((k) => md[k]);
  return { keys: asc, cumulative: umatanCumulativeRecovery(entries), top: umatanRecovery(entries), fmt: (r) => r?.percent ?? null };
}
/** 中央: その年月の日を古い順に → 累積 / 上部 */
function jraMonth(archive, y, m) {
  const entries = archive.filter((e) => { const [ey, em] = e.date.split('-'); return ey === y && em === m; })
    .sort((a, b) => a.date.localeCompare(b.date));
  return { keys: entries.map((e) => e.date), cumulative: umatanCumulativeRecovery(entries), top: umatanRecovery(entries), fmt: (r) => r?.percent1 ?? null };
}
const MARKETS = () => [
  ['南関', JSON.parse(read('src/data/archiveResults.json')), nankanMonth, '大井'],
  ['中央', JSON.parse(read('src/data/archiveResultsJra.json')), jraMonth, '中山'],
];
const monthsOf = (archive) => [...new Set(archive.map((e) => e.date.slice(0, 7)))].filter((ym) => ym >= '2026-05').sort();

test('最新の開催日の月間累積回収率は、ページ上部の月間回収率と一致する（全月）', () => {
  for (const [name, archive, calc] of MARKETS()) {
    for (const ym of monthsOf(archive)) {
      const v = calc(archive, ...ym.split('-'));
      assert.ok(v.top, `${name} ${ym}: 月間回収率`);
      assert.equal(v.fmt(v.cumulative.at(-1)), v.fmt(v.top), `${name} ${ym}: 最新の日の累積 ≠ 上部`);
    }
  }
});

test('各日の値は月初からその日までの払戻合計 ÷ 購入金額合計（その日までの日だけ・後の日を含まない）', () => {
  for (const [name, archive, calc] of MARKETS()) {
    for (const ym of monthsOf(archive)) {
      const v = calc(archive, ...ym.split('-'));
      v.cumulative.forEach((r, i) => {
        if (!r) return;
        assert.equal(r.rate, Math.round((r.payout / r.investment) * 1000) / 10, `${name} ${ym} ${v.keys[i]}: 払戻合計 ÷ 購入金額合計`);
        assert.ok(r.days <= i + 1, `${name} ${ym} ${v.keys[i]}: 後の日を含んでいる`);
        const prev = v.cumulative[i - 1];
        if (prev) {
          assert.ok(r.payout >= prev.payout && r.investment >= prev.investment, `${name} ${ym} ${v.keys[i]}: 積み上げになっていない`);
        }
      });
    }
  }
});

test('日別の率の単純平均ではなく、合計の払戻 ÷ 合計の購入金額で数える', () => {
  const day = (date, payout) => ({
    date, venue: '中山', totalRaces: 10, hitRaces: 1,
    races: Array.from({ length: 10 }, (_, i) => ({ raceNumber: i + 1, isHit: i === 0, umatan: { payout: i === 0 ? payout : 0 } })),
  });
  const a = day('2026-11-01', 3000);
  const b = day('2026-11-02', 60000);
  const [, cum] = umatanCumulativeRecovery([a, b], RECOVERY_MODES.SIM_V2);
  const ra = umatanRecovery([a], RECOVERY_MODES.SIM_V2);
  const rb = umatanRecovery([b], RECOVERY_MODES.SIM_V2);
  assert.notEqual(ra.investment, rb.investment, 'この例は 2 日の購入金額が違う');
  assert.equal(cum.payout, 63000);
  assert.equal(cum.investment, ra.investment + rb.investment);
  assert.equal(cum.rate, Math.round((63000 / (ra.investment + rb.investment)) * 1000) / 10);
  assert.notEqual(cum.rate, Math.round(((ra.rate + rb.rate) / 2) * 10) / 10, '単純平均になっている');
});

/** 新しい開催日（全レース的中・高配当）を足す。元の配列は変えない */
function withAddedDay(archive, date, venue) {
  const base = archive.find((e) => e.date.startsWith(date.slice(0, 7))) || archive[0];
  const races = base.races.map((r) => ({ ...r, isHit: true, umatan: { ...(r.umatan || {}), payout: 50000 } }));
  return [{ ...base, date, venue, venues: [venue], races, hitRaces: races.length, totalRaces: races.length, totalPayout: 50000 * races.length }, ...archive];
}

test('新しい開催結果を足しても、それより前の開催日の値は変わらない・新しい日の値が上部の月間回収率になる・他の月は変わらない', () => {
  for (const [name, fullArchive, calc, venue] of MARKETS()) {
    const latest = fullArchive.map((e) => e.date).sort().at(-1);
    const [y, m, d] = latest.split('-');
    // 足す日は「最新の開催日の翌日」。最新日が月末なら、その日を外して同じ日付で足す（固定の日付だと、その日の実結果が入った時点で落ちる）
    const isMonthEnd = Number(d) === new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
    const archive = isMonthEnd ? fullArchive.filter((e) => e.date !== latest) : fullArchive;
    const addedDate = isMonthEnd ? latest : `${y}-${m}-${String(Number(d) + 1).padStart(2, '0')}`;
    const prevYm = monthsOf(archive).filter((ym) => ym < `${y}-${m}`).at(-1);
    const before = calc(archive, y, m);
    const prevBefore = calc(archive, ...prevYm.split('-'));
    const added = withAddedDay(archive, addedDate, venue);
    const after = calc(added, y, m);
    assert.equal(after.keys.length, before.keys.length + 1, `${name}: 追加した日`);
    assert.deepEqual(after.cumulative.slice(0, -1).map(after.fmt), before.cumulative.map(before.fmt), `${name}: 前の開催日の値が変わった`);
    assert.equal(after.fmt(after.cumulative.at(-1)), after.fmt(after.top), `${name}: 新しい日 ≠ 上部`);
    assert.notEqual(after.fmt(after.top), before.fmt(before.top), `${name}: 上部の月間回収率が更新されない`);
    assert.deepEqual(calc(added, ...prevYm.split('-')).cumulative.map(prevBefore.fmt), prevBefore.cumulative.map(prevBefore.fmt), `${name}: 前の月が変わった`);
  }
});

test('翌月は月初から積み上げ直す（各月の最初の開催日の値 = その日 1 日分）', () => {
  for (const [name, archive, calc] of MARKETS()) {
    for (const ym of monthsOf(archive)) {
      const v = calc(archive, ...ym.split('-'));
      const first = v.cumulative.find(Boolean);
      assert.ok(first, `${name} ${ym}`);
      assert.ok(first.from.startsWith(ym), `${name} ${ym}: 前の月から積み上げている`);
      assert.equal(first.days, 1, `${name} ${ym}: 最初の日は 1 日分`);
    }
  }
});
