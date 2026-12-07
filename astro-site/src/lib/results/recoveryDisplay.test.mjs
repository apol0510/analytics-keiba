/**
 * 回収率の表示形式（docs/ak-restore-202607.md §5・§8.1・MK 2026-12-07）の自動検査と、配信全組の成績・静的ページの差し込みの検査
 *   1. 見出しは「回収率」のまま
 *   2. 数値の横に文言を足さない（「（シミュレーション）」「※」を置かない）
 *   3. 掲載欄の下にも説明文を置かない（「払戻確定後の参考試算」は外した）
 *   4. 算定条件（算定方法・配信全組の成績・集計期間）はページ最下部に 1 か所だけ
 *   5. 表示する値がデータから数えた値と一致（動的なページは値の出どころ・静的ページは差し込み後の HTML）
 * ビルド後の HTML（dist）の検査は scripts/check-recovery-display.mjs（build の後・確認用サイトでも同じ検査を回す）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { umatanRecovery } from './recoveryMode.js';
import { deliveredRecovery, raceDelivered, OSAE_SHOWN_FROM } from './deliveredRecovery.js';
import { buildRecoveryFooterItems } from './recoveryDisclosure.js';
import { flattenArchive, periodRecovery } from './periodRecovery.js';
import { staticRecoveryTokens, applyStaticRecovery, simDays } from './staticRecovery.js';
import { summarizeSimulationV2 } from './simulatedRecoveryV2.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const data = (f) => JSON.parse(read(`src/data/${f}`));
const nankan = data('archiveResults.json');
const jra = data('archiveResultsJra.json');
const monthlySnapshots = readdirSync(join(ROOT, 'src/data')).filter((f) => /^archiveResults_\d{4}-\d{2}\.json$/.test(f)).sort().map(data);

/** 回収率（馬単・方式 C）を載せる 7/31 版のページ */
const SITE_PAGES = [
  'src/pages/index.astro', 'src/pages/technology.astro', 'src/pages/course.astro',
  'src/pages/light-predictions.astro', 'src/pages/light-predictions-jra.astro',
  'src/pages/light-predictions-urawa.astro', 'src/pages/light-predictions-funabashi.astro',
  'src/pages/results-showcase/nankan.astro', 'src/pages/results-showcase/jra.astro',
  'src/pages/archive/nankan/[year]/index.astro', 'src/pages/archive/nankan/[year]/[month]/index.astro',
  'src/pages/archive/jra/index.astro', 'src/pages/archive/jra/[year]/index.astro', 'src/pages/archive/jra/[year]/[month]/index.astro',
  'src/pages/free-prediction/nankan.astro', 'src/pages/free-prediction/jra.astro',
];
const BLOG = readdirSync(join(ROOT, 'src/pages/blog/course')).filter((f) => f.endsWith('.astro'))
  .map((f) => `src/pages/blog/course/${f}`).filter((p) => read(p).includes('RECOVERY_ALL'));
const LESSONS = ['01', '02', '04', '05', '06', '07'].map((n) => `src/pages/beginner/lesson-${n}.astro`);
const STATIC = [...readdirSync(join(ROOT, 'public/seo')).map((d) => `public/seo/${d}/index.html`), 'public/lp/index.html']
  .filter((p) => existsSync(join(ROOT, p)));
const template = (s) => {
  const t = s.startsWith('---') ? s.slice(s.indexOf('\n---', 3) + 4) : s;
  return t.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
};

test('1・2: 見出しは「回収率」のまま・数値の横に「（シミュレーション）」「※」を置かない（馬単の全ページ・静的ページ）', () => {
  for (const p of [...SITE_PAGES, ...BLOG, ...LESSONS, 'src/components/ResultsShowcaseBanner.astro']) {
    const t = template(read(p));
    assert.doesNotMatch(t, /(平均|月間|年間|通算)?回収率(（シミュレーション）|※|（参考試算）|\(参考試算\))/, `${p}: 見出しの括弧書き・※`);
    assert.doesNotMatch(t, /%(<\/[a-z]+>)?\s*(（シミュレーション）|※)/, `${p}: 数値の横の文言`);
    assert.doesNotMatch(t, /投資効率最大化（シミュレーション）|回収率 \(%・シミュレーション\)|回収率（%・シミュレーション）/, `${p}: 補助の文言`);
  }
  for (const p of STATIC) {
    const s = read(p);
    assert.doesNotMatch(s, /シミュレーション/, `${p}: 静的ページの「シミュレーション」`);
    assert.doesNotMatch(s, /回収率(<\/div>)?<div[^>]*>?\s*※|%（|%※/, `${p}: 数値の横の文言`);
  }
});

test('3: 見出し・数値の横・掲載欄の下に説明文を置かない（「払戻確定後の参考試算」などは MK 2026-12-07 に外した・§5・§8.1）', () => {
  assert.equal(existsSync(join(ROOT, 'src/components/RecoveryCondition.astro')), false, '掲載欄の下の一言の部品');
  for (const p of [...SITE_PAGES, ...BLOG, ...LESSONS, 'src/components/ResultsShowcaseBanner.astro']) {
    const t = template(read(p));
    assert.doesNotMatch(t, /RecoveryCondition|参考試算|recovery-subnote|recovery-condition/, `${p}: 掲載欄の下の説明`);
  }
  for (const p of STATIC) assert.doesNotMatch(read(p), /参考試算|recovery-subnote/, `${p}: 掲載欄の下の説明`);
});

test('4: 算定条件はページ最下部に 1 か所だけ（算定方法・配信全組の成績・集計期間を簡潔に・繰り返さない）', () => {
  const items = buildRecoveryFooterItems({
    nankan: umatanRecovery(nankan), jra: umatanRecovery(jra),
    deliveredNankan: deliveredRecovery(nankan), deliveredJra: deliveredRecovery(jra),
  });
  assert.equal(items.length, 3);
  assert.match(items[0], /^払戻の確定後に.*購入点数.*で計算しています/);
  assert.match(items[1], /^集計期間: 南関 2026年4月15日〜/, '南関は今の買い目の基準の 2026-04-15 以降');
  assert.match(items[2], /^発走前に配信した全組を各 100円で購入した場合の回収率は /);
  assert.ok(items[2].includes(`南関 ${deliveredRecovery(nankan).percent1}%`));
  assert.ok(items[2].includes(`中央 ${deliveredRecovery(jra).percent1}%`));
  // 同じ説明を繰り返さない・説明語を置かない
  const all = items.join('');
  assert.doesNotMatch(all, /参考試算|シミュレーション|※|すべて公開|透明性/);
  assert.equal((all.match(/払戻の確定後/g) || []).length, 1);
  assert.equal((all.match(/集計期間/g) || []).length, 1);
  // 配信全組の期間が集計期間と同じなら繰り返さない（違うときだけ書く）
  const span = (r) => `${Number(r.from.slice(5, 7))}月${Number(r.from.slice(8))}日〜`;
  if (deliveredRecovery(nankan).from === umatanRecovery(nankan).from) {
    assert.equal(items[2].includes(span(deliveredRecovery(nankan))), false, '期間の繰り返し');
  }
  assert.equal(buildRecoveryFooterItems({}), null, '回収率を出さない方式では出さない');
  // Premium Plus は算定を 1 項目で足す
  const pp = buildRecoveryFooterItems({ premiumPlus: { from: '2026-10-01', to: '2026-11-30', races: 20 } });
  assert.equal(pp.length, 1);
  assert.match(pp[0], /^Premium Plus: 配信した 1 鞍の買い目を 1 点 1,000円で購入した場合/);
  for (const p of [...SITE_PAGES, ...BLOG, ...LESSONS]) {
    assert.equal((template(read(p)).match(/<RecoveryFooter\b/g) || []).length, 1, `${p}: 最下部の算定条件はページに 1 か所`);
  }
  for (const p of LESSONS) assert.ok(read(p).includes('<RecoveryFooter period="lesson"'), `${p}: 講座の期間`);
  for (const p of STATIC.filter((x) => read(x).includes('%%AK:seo.'))) {
    assert.equal((read(p).match(/<!--%%AK:recovery-footer%%-->/g) || []).length, 1, `${p}: 最下部の算定条件`);
  }
  const footer = read('src/components/RecoveryFooter.astro');
  assert.match(footer, /font-size: 0\.75rem/, '小さめ');
  assert.match(footer, /#94a3b8/, '暗い背景で控えめ・読める色');
});

test('5: 表示する値はデータから数えた値（動的なページは方式の単一源・入門講座と記事は期間の値・静的ページは差し込み後の HTML）', () => {
  // サイトの通算は recoveryMode.js（方式 C）・入門講座は 2025-10〜12・記事は 2026-01〜03
  const site = read('src/lib/marketing/siteHitRate.js');
  assert.match(site, /RECOVERY_NANKAN = umatanRecovery\(/);
  assert.match(site, /DELIVERED_NANKAN = deliveredRecovery\(/);
  assert.match(site, /LESSON_PERIOD = Object\.freeze\(\{ from: '2025-10-01', to: '2025-12-31' \}\)/);
  const entries = monthlySnapshots.flatMap(flattenArchive);
  const lesson = periodRecovery(entries, { from: '2025-10-01', to: '2025-12-31' });
  assert.equal(lesson.races, 780, '入門講座の「780レース」と同じ範囲');
  // 静的ページ: 目印を置き換えた後の HTML の値が、データから数えた値と一致・古い値と目印が残らない
  const tokens = staticRecoveryTokens({ monthlySnapshots, nankanEntries: nankan, jraEntries: jra });
  const seo = periodRecovery(entries, { from: '2026-01-01', to: '2026-03-31' });
  assert.equal(seo.races, 780, '記事の「780レース」と同じ範囲');
  assert.equal(tokens['seo.percent'], String(seo.percent));
  assert.equal(tokens['seo.profit'], seo.profit.toLocaleString('ja-JP'));
  for (const p of STATIC) {
    const out = applyStaticRecovery(read(p), tokens);
    assert.doesNotMatch(out, /%%AK:|251%|976,060/, `${p}: 目印・記録の点数による値`);
    for (const m of out.matchAll(/回収率\s*(\d{2,3})%/g)) {
      if (['100', '150', '80'].includes(m[1])) continue; // 目標・一般論の値（「回収率150%を目指す」「回収率80%以下」）
      assert.ok([tokens['seo.percent'], tokens['seo.mmin.percent']].includes(m[1]), `${p}: 回収率 ${m[1]}% が計算値でない`);
    }
    if (out.includes('累計')) assert.ok(out.includes(`+${tokens['seo.profit']}円`) || out.includes(`+¥${tokens['seo.profit']}`), `${p}: 収支`);
  }
  assert.throws(() => applyStaticRecovery('%%AK:unknown%%', tokens), /知らない目印/);
  // 最下部の算定条件はコメントの目印ごと置き換わり、表示される（コメントの中に残らない）
  const page = applyStaticRecovery('<body><p>x</p><!--%%AK:recovery-footer%%-->\n</body>', tokens);
  assert.ok(page.replace(/<!--[\s\S]*?-->/g, '').includes('data-recovery-footer'), '算定条件がコメントの中');
  assert.equal((page.match(/data-recovery-footer-item=/g) || []).length, 3);
});

test('方式 C の値: 決定時の期間の切り方（南関 04-15〜・中央全期間）と、日ごとの点数・レースごとの収支', () => {
  const s = summarizeSimulationV2(nankan.filter((e) => e.date >= '2026-04-15'));
  assert.equal(umatanRecovery(nankan).rate, s.weightedRate);
  const days = simDays([
    { date: '2026-01-05', totalRaces: 2, races: [{ isHit: true, umatan: { payout: 6000 }, raceNumber: '1R' }, { isHit: false, raceNumber: '2R' }] },
    { date: '2026-01-06', totalRaces: 2, races: [{ isHit: false, raceNumber: '1R' }, { isHit: false, raceNumber: '2R' }] },
  ]);
  // 6,000 円 ≧ 2R × 18 点 × 100 円 × 125%（4,500）→ 18 点（26 点は 6,500 で届かない）
  assert.equal(days[0].points, 18);
  assert.deepEqual(days[0].races, [{ no: '1', profit: 4200 }, { no: '2', profit: -1800 }]);
});

test('配信全組の成績: 2026-11-05 までは本線・11-06 からは本線＋抑え・同じ組は 1 回・払戻表で精算・記録の無いレースは数えない', () => {
  assert.equal(OSAE_SHOWN_FROM, '2026-11-06');
  const race = { bettingLines: ['1→2.3(抑え4)'], umatan: { combination: '1-4', payout: 2000 } };
  const before = raceDelivered(race, '2026-11-05');
  const after = raceDelivered(race, '2026-11-06');
  assert.deepEqual([before.points, before.payout], [2, 0]);
  assert.deepEqual([after.points, after.payout], [3, 2000]);
  assert.equal(raceDelivered({ bettingLines: [], umatan: { combination: '1-2', payout: 500 } }, '2026-11-06'), null);
  assert.equal(raceDelivered({ bettingLines: ['1→2'] }, '2026-11-06'), null);
  const n = deliveredRecovery(nankan);
  assert.equal(n.from >= '2026-04-15', true, '南関は回収率と同じ期間');
  assert.ok(n.rate > 0 && n.rate < 100);
  assert.equal(deliveredRecovery([]), null);
});

test('実績の月ページ: 画面用にまとめた日（buildMergedMonthData）でも、元の archive と同じ回収率になる（日付を落とすと南関が 0 件になる）', async () => {
  const { buildMergedMonthData } = await import('../archiveMonthlyView.js');
  for (const [y, m] of [['2026', '11'], ['2026', '06']]) {
    const md = buildMergedMonthData(nankan, null, y, m);
    const merged = umatanRecovery(Object.keys(md).map((k) => md[k]));
    const raw = umatanRecovery(nankan.filter((e) => e.date.startsWith(`${y}-${m}`)));
    assert.ok(raw && merged, `${y}-${m}: 回収率が出ていない`);
    assert.equal(merged.rate, raw.rate, `${y}-${m}`);
  }
});

// ── 実績の年・月のカードの回収率（MK 2026-12-07「回収率カード入れて」）と「詳細を見る」の幅 ──────────────

test('実績の年・月のカード: 南関・中央とも的中率の次に回収率のカード（同じ形・説明文なし）・値は方式 C の計算値', async () => {
  const { cardExpected } = await import('../../../scripts/check-recovery-display.mjs');
  const CARDS = [
    ['src/pages/archive/nankan/index.astro', 'year-stat', '年間的中率', '年間回収率', /summary\.recovery\.percent/],
    ['src/pages/archive/nankan/[year]/index.astro', 'month-stat', '的中率', '回収率', /summary\.recovery\.percent/],
    ['src/pages/archive/jra/index.astro', 'month-stat', '的中率', '回収率', /monthData\.returnRate/],
    ['src/pages/archive/jra/[year]/index.astro', 'month-stat', '的中率', '回収率', /m\.returnRate/],
  ];
  for (const [p, cls, before, label, value] of CARDS) {
    const t = template(read(p));
    const i = t.indexOf(`<div class="${cls}-label">${before}</div>`);
    assert.ok(i > 0, `${p}: ${before}のカード`);
    const next = t.slice(i, i + 700);
    const card = new RegExp(`<div class="${cls}">\\s*<div class=(?:"${cls}-value"|\\{\`${cls}-value [^\`]*\`\\})>\\{[^}]*\\}%</div>\\s*<div class="${cls}-label">${label}</div>\\s*</div>`);
    assert.match(next, card, `${p}: ${before}の次に「${label}」のカード（ほかのカードと同じ形）`);
    assert.match(next, value, `${p}: 値はデータから数えた値`);
    assert.doesNotMatch(next, /参考試算|シミュレーション|※/, `${p}: カードの中の説明文`);
  }
  // 南関は旧基準の月（2025 年・2026-04-15 より前）も払戻だけで数える。講座の 2025-10〜12 と同じ値
  const y2025 = cardExpected('nankan', '2025');
  assert.equal(y2025.percent1, periodRecovery(monthlySnapshots.flatMap(flattenArchive), { from: '2025-10-01', to: '2025-12-31' }).percent1);
  // 現在基準の年はサイトの通算（2026-04-15 以降）と同じ
  assert.equal(cardExpected('nankan', '2026').percent1, umatanRecovery(nankan).percent1);
  for (const m of ['10', '11', '12']) assert.ok(cardExpected('nankan', '2025', m), `2025-${m}`);
  for (const m of ['01', '02', '03', '04', '05', '11']) assert.ok(cardExpected('nankan', '2026', m), `2026-${m}`);
  assert.equal(cardExpected('jra', '2026', '11').percent1, umatanRecovery(jra.filter((e) => e.date.startsWith('2026-11'))).percent1);
});

test('「詳細を見る」のボタンはカードの幅を越えない（幅 100% のボタンは PC でも border-box）', () => {
  const pages = ['src/pages/archive/nankan/index.astro', 'src/pages/archive/nankan/[year]/index.astro', 'src/pages/archive/jra/index.astro',
    'src/pages/archive/jra/[year]/index.astro', 'src/pages/archive-sanrenpuku/2025/index.astro', 'src/pages/archive-sanrenpuku/2026/index.astro'];
  for (const p of pages) {
    const css = (read(p).match(/<style[\s\S]*?<\/style>/g) || []).join('\n');
    // メディアクエリの外の基本の規則（PC にも効く）
    const base = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    const rule = /\.view-details-button\s*\{([^}]*)\}/.exec(base);
    assert.ok(rule, `${p}: .view-details-button の規則`);
    const body = rule[1].replace(/\s+/g, '');
    if (/width:100%/.test(body)) assert.match(body, /box-sizing:border-box/, `${p}: 幅 100% + padding + border でカードの右の枠を越える`);
  }
});

test('南関の一覧の年のカードは 6 枚（回収率を含む）を 3 枚 × 2 行で並べる（1 行 6 枚だと的中レース数がカードの幅を越える）', () => {
  const css = (read('src/pages/archive/nankan/index.astro').match(/<style[\s\S]*?<\/style>/g) || []).join('\n');
  const base = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  assert.match(base, /\.year-stats-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
});
