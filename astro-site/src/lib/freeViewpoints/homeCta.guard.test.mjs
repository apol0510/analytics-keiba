/**
 * homeCta.guard.test.mjs — トップの無料導線と索引ページを固定する（2026-08-21）
 *
 * 【なぜ必要か】
 *   1. ヒーロー（H1 セクション）に**押せる要素が 1 つも無く**、本文で最初の無料CTAが
 *      3.8 画面ぶん下（y=3240）にあった。しかもそれより上に見えるのは有料実績のみで、
 *      「無料で試す前に有料を見せる」順番になっていた。
 *   2. `/free/` は **404** で、nav「無料予想」もフッターも南関固定。
 *      中央競馬目当ての人が南関に着地していた。
 *
 * どちらも UI 改修や revert で静かに戻りやすいのでテストで固定する。
 *
 * MK 2026-12-07: 7/31 版へ回帰。7/31 版の無料予想は /free-prediction/（索引）と /free-prediction/{jra,nankan}/。
 *   /free/・/race-viewpoints/ は 7/31 版の無料予想へ 301。トップの無料導線はヒーロー直後の会場別カード、
 *   ナビは「無料予想 → サイト紹介 → 実績 → ご質問 → プラン」。各項目をこの 7/31 版の実物を確かめる形に書き換えた。
 */
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const R = (p) => resolve(HERE, '../../', p);
const index = readFileSync(R('pages/index.astro'), 'utf8');
const layout = readFileSync(R('layouts/BaseLayout.astro'), 'utf8');

let passed = 0;
const t = (name, fn) => { fn(); passed += 1; console.log(`  ✓ ${name}`); };

console.log('homeCta.guard');

t('索引ページ /free-prediction/ が存在し、/free/ は索引へ 301（404 に戻さない）', () => {
  assert.ok(existsSync(R('pages/free-prediction/index.astro')),
    'pages/free-prediction/index.astro が無い。nav が南関固定に戻り JRA 目当てを取りこぼす');
  assert.ok(readFileSync(R('pages/free/index.astro'), 'utf8').includes("return Astro.redirect('/free-prediction/' + Astro.url.search, 301);"),
    '/free/ が 7/31 版の索引へ 301 していない');
});

t('索引ページは中央・南関の両方へリンクする', () => {
  const idx = readFileSync(R('pages/free-prediction/index.astro'), 'utf8');
  assert.match(idx, /<a href="\/free-prediction\/jra\/" class="btn-primary">/, '中央競馬へのリンクが無い');
  assert.match(idx, /<a href="\/free-prediction\/nankan\/" class="btn-primary">/, '南関競馬へのリンクが無い');
});

t('索引ページは買い目・評価数値を出さない', () => {
  const idx = readFileSync(R('pages/free-prediction/index.astro'), 'utf8');
  // 「買い目は有料版で公開」という**案内文**は許可。実データの描画が無いことを見る。
  for (const banned of ['bettingLines', 'computerIndex', 'sourceComputerIndex', 'aiIndex', 'horse.pt', 'importance']) {
    assert.equal(idx.includes(banned), false, `索引ページに ${banned} が現れている`);
  }
});

t('7/31 版: ヒーロー直後の会場別カードに無料予想（中央・南関）への CTA がある', () => {
  const sel = index.slice(index.indexOf('<section class="venue-selector">'), index.indexOf('<!-- 的中実績セクション -->'));
  assert.ok(sel.length > 0, '会場別導線の範囲を特定できない');
  assert.match(sel, /<a href="\/free-prediction\/jra\/">🎁 無料で中央競馬予想を見る →<\/a>/);
  assert.match(sel, /<a href="\/free-prediction\/nankan\/">🎁 無料で南関競馬予想を見る →<\/a>/);
});

t('無料 CTA は有料の実績・プレビューより前にある（順序の逆転を防ぐ）', () => {
  const cta = index.indexOf('🎁 無料で中央競馬予想を見る');
  const hero = index.indexOf('<section class="hero-section">');
  assert.ok(hero > -1 && cta > hero, 'CTA がヒーローより前にある');
  assert.ok(cta < index.indexOf('<!-- 的中実績セクション -->'), 'CTA が的中実績より後ろにある');
  assert.ok(cta < index.indexOf('<section class="live-prediction-section"'), 'CTA が予想プレビューより後ろにある');
});

t('nav の親「無料予想」とモバイルは索引を指す（7/31 版のフッターは南関の無料予想）', () => {
  assert.match(layout, /<a href="\/free-prediction\/"><span class="nav-icon">🎁<\/span> <span class="nav-text">無料予想<\/span>/, 'PC nav の親項目が索引を指していない');
  assert.match(layout, /<li><a href="\/free-prediction\/nankan\/">無料予想<\/a><\/li>/, 'フッターの無料予想が無い');
  assert.match(layout, /<a href="\/free-prediction\/"[^>]*><span class="mobile-nav-icon">🎁<\/span> 無料予想<\/a>/, 'モバイル nav の親項目が索引を指していない');
});

t('子項目（中央 / 南関）は直リンクのまま残る', () => {
  assert.match(layout, /href="\/free-prediction\/jra\/"/);
  assert.match(layout, /href="\/free-prediction\/nankan\/"/);
});

console.log(`homeCta.guard: ${passed} 件すべて通過\n`);

/* ── 名称の一致（2026-08-21 追加） ────────────────────────────────
   nav の文字と着地ページの H1 がズレていると「押した先に来た」が確定しない。
   nav = 無料予想 / H1 = 今日のレースの見どころ で 1 日ズレていた。 */
const board = readFileSync(R('components/RaceViewpointsBoard.astro'), 'utf8');
let passed2 = 0;
const t2 = (name, fn) => { fn(); passed2 += 1; console.log(`  ✓ ${name}`); };

console.log('homeCta.guard（名称の一致）');

t2('H1 が nav と同じ「無料予想」である', () => {
  // 2026-09-27 MK 追記 7: 「無料予想」は H1 の中で黄緑の pill（span）に入れる。文字は nav と同じ
  assert.match(board, /<h1 class="rvb-title">(?:<span class="rvb-title-badge">)?無料予想/,
    'nav は「無料予想」なので H1 も一致させる');
});

// 2026-09-27 MK: 副題「今日のレースの見どころ」は /free/ の目的とずれるため不採用（2026-08-21 の併記決定を上書き）。
// 「無料予想」単独で買い目を期待させない役目は、上部カード内の「買い目は有料版で公開」が担う。
t2('副題「今日のレースの見どころ」を出さず、上部カードで「買い目は有料版」を併記する', () => {
  assert.equal(board.includes('rvb-subtitle'), false, '不採用の副題が残っている');
  const head = board.slice(board.indexOf('<header class="rvb-head">'), board.indexOf('</header>'));
  assert.ok(head.includes('LIST_COPY.headPaid'), '「無料予想」の見出しに「買い目は有料版」を併記していない');
});

t2('買い目は有料版である旨の案内が残っている', () => {
  assert.ok(board.includes('PAID_CTA'), '有料版への案内が消えている');
});

t2('7/31 版の無料予想ページも「無料予想」の名前で呼ぶ（中央の title・索引の見出し）', () => {
  assert.match(readFileSync(R('pages/free-prediction/jra.astro'), 'utf8'), /title="中央競馬 無料予想 - KEIBA Analytics"/);
  assert.match(readFileSync(R('pages/free-prediction/index.astro'), 'utf8'), /<h1 class="page-title">🎁 無料AI予想<\/h1>/);
});

console.log(`homeCta.guard（名称の一致）: ${passed2} 件すべて通過\n`);

/* ── URL 変更と 301（2026-08-21 追加） ────────────────────────────
   /race-viewpoints/ → /free/ へ移した。既に共有されたリンクを死なせないため
   301 を恒久的に残す。ワイルドカードのフォールバックは**禁止**
   （過去に `/* /index.html 200` が全 SSR ページをトップに化けさせた事故がある）。 */
const toml = readFileSync(resolve(HERE, '../../../netlify.toml'), 'utf8');
let passed3 = 0;
const t3 = (name, fn) => { fn(); passed3 += 1; console.log(`  ✓ ${name}`); };

console.log('homeCta.guard（URL と 301）');

t3('旧 URL から 7/31 版の無料予想への 301 が 3 経路とも残っている', () => {
  for (const [from, to] of [
    ['/race-viewpoints/', '/free-prediction/'],
    ['/race-viewpoints/jra/', '/free-prediction/jra/'],
    ['/race-viewpoints/nankan/', '/free-prediction/nankan/'],
  ]) {
    const re = new RegExp(`from = "${from.replace(/\//g, '\\/')}"[\\s\\S]{0,80}?to = "${to.replace(/\//g, '\\/')}"[\\s\\S]{0,40}?status = 301`);
    assert.match(toml, re, `${from} → ${to} の 301 が無い`);
  }
});

t3('末尾スラッシュ無しの旧 URL も 301 でひろう', () => {
  for (const from of ['/race-viewpoints', '/race-viewpoints/jra', '/race-viewpoints/nankan']) {
    assert.ok(toml.includes(`from = "${from}"`), `${from}（末尾スラッシュ無し）の 301 が無い`);
  }
});

t3('_redirects にワイルドカードのフォールバックを入れない', () => {
  const rd = readFileSync(resolve(HERE, '../../../public/_redirects'), 'utf8');
  const live = rd.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  for (const line of live) {
    assert.equal(/^\/\*\s/.test(line.trim()), false,
      `SPA フォールバックは禁止（全 SSR ページがトップに化ける）: ${line}`);
  }
});

t3('301 の行き先（7/31 版の無料予想）にページ実体がある', () => {
  for (const f of ['pages/free-prediction/index.astro', 'pages/free-prediction/jra.astro', 'pages/free-prediction/nankan.astro']) {
    assert.ok(existsSync(R(f)), `${f} が無い`);
  }
});

t3('コード内に旧 URL の参照が残っていない', () => {
  for (const f of ['layouts/BaseLayout.astro', 'pages/index.astro', 'pages/free-signup.astro']) {
    const src = readFileSync(R(f), 'utf8');
    assert.equal(src.includes('/race-viewpoints/'), false, `${f} に旧 URL が残っている`);
  }
});

console.log(`homeCta.guard（URL と 301）: ${passed3} 件すべて通過\n`);

/* ── ナビの並び（2026-08-21 追加） ────────────────────────────────
   以前は「AI予想プレビュー」と「無料予想」が隣り合い、どちらも 中央/南関 の
   同じ形の submenu で見分けが付かず、有料への導線が先頭に来ていた。
   無料を先頭に、プレビューは「有料版」へ統合した。 */
let passed4 = 0;
const t4 = (name, fn) => { fn(); passed4 += 1; console.log(`  ✓ ${name}`); };

console.log('homeCta.guard（ナビの並び）');

/**
 * nav-menu 内のトップ項目の並び（nav-text の中身）を取り出す。
 *
 * ⚠️ `nav-login` / `nav-dashboard` は**ログイン状態で入れ替わる同じ 1 枠**（どちらも「マイページ」）。
 *    両方数えると実際より 1 個多くなるので、初期表示で隠れているものは除く。
 *    ログアウトはスクリプトが後から差し込むため静的 HTML には無い。
 */
function topLevelNavTexts(src) {
  const start = src.indexOf('<ul class="nav-menu"');
  // ⚠️ 範囲は `</nav>` で切る。`nav-dashboard` は後半のスクリプトにも出てくるため、
  //    それを目印にすると JS 側のテンプレート文字列（ログアウト等）まで拾ってしまう。
  const end = src.indexOf('</nav>', start);
  const menu = src.slice(start, end);
  const items = menu.split(/<li\b/).slice(1);
  return items
    .filter((li) => !/style="display:\s*none/.test(li.slice(0, li.indexOf('>'))))
    .map((li) => (li.match(/<span class="nav-text">([^<]+)<\/span>/) || [])[1])
    .filter(Boolean);
}

t4('7/31 版の並び: 無料予想が先頭で、プランより前にある', () => {
  const texts = topLevelNavTexts(layout);
  assert.deepEqual(texts.slice(0, 5), ['無料予想', 'サイト紹介', '実績', 'ご質問', 'プラン'], `7/31 版の並びと違う: ${texts.join(' / ')}`);
});

t4('プレビューはトップ項目に置かない（7/31 版は無料予想に一本化）', () => {
  const texts = topLevelNavTexts(layout);
  assert.equal(texts.includes('AI予想プレビュー'), false,
    'プレビューがトップ項目に戻っている（有料導線が無料より前に出る）');
});

t4('料金プランへの導線が消えていない', () => {
  assert.match(layout, /<a href="\/pricing\/"><span class="nav-icon">💰<\/span> <span class="nav-text">プラン<\/span><\/a>/);
  assert.ok(layout.includes('href="/pricing/"'), 'pricing へのリンクが無い');
});

t4('トップ項目が 7 個以内（はみ出し防止）', () => {
  const texts = topLevelNavTexts(layout);
  assert.ok(texts.length <= 7,
    `トップ項目が ${texts.length} 個。1009px でナビが画面外にはみ出す: ${texts.join(' / ')}`);
});

t4('モバイル nav も同じ並びになっている', () => {
  // ⚠️ 'mobile-nav-menu' はハンバーガーの onclick にも出てくる。
  //    id 属性を目印にして本体の <nav> から切り出す。
  const start = layout.indexOf('<nav class="mobile-nav-menu"');
  assert.ok(start > -1, 'モバイル nav 本体が見つからない');
  const mb = layout.slice(start, layout.indexOf('</nav>', start));
  assert.ok(mb.indexOf('🎁</span> 無料予想') > -1 && mb.indexOf('🎁</span> 無料予想') < mb.indexOf('💰</span> プラン'),
    'モバイルでも無料予想を先に出す');
  assert.equal(mb.includes('AI予想プレビュー'), false,
    'モバイル nav にプレビューがトップ項目として残っている');
});

console.log(`homeCta.guard（ナビの並び）: ${passed4} 件すべて通過\n`);

/* ── フッターの名称も nav と揃える（2026-08-21 追加） ──────────────
   nav を「無料予想 / 有料版」に整理したのに、フッターだけ旧名称
   「AI予想プレビュー」が残り、同じものが 2 つの名前で呼ばれていた。 */
let passed5 = 0;
const t5 = (name, fn) => { fn(); passed5 += 1; console.log(`  ✓ ${name}`); };

console.log('homeCta.guard（フッターの名称）');

t5('サイト全体から旧名称「AI予想プレビュー」が消えている', () => {
  // ⚠️ HTML コメント `<!-- -->` は配信 HTML にそのまま出るので、
  //    説明用の注記は Astro の JSX コメント `{/* */}` で書くこと。
  //    ここでは JSX コメントだけを取り除いて、実際に配信される文字列を見る。
  const visible = layout.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  assert.equal(visible.includes('AI予想プレビュー'), false,
    'nav は「有料版」なのに旧名称が残っている（同じものが 2 つの名前で呼ばれる）');
});

t5('フッターでも無料予想が料金プランより先にある（7/31 版）', () => {
  const i = layout.lastIndexOf('footer-links');
  const foot = layout.slice(layout.indexOf('footer-links'));
  assert.ok(i > -1, 'フッターが見つからない');
  const free = foot.indexOf('>無料予想<');
  const paid = foot.indexOf('>料金プラン<');
  assert.ok(free > -1, 'フッターに「無料予想」が無い');
  assert.ok(paid > -1, 'フッターに「料金プラン」が無い');
  assert.ok(free < paid, 'フッターでも無料を先に出す');
});

console.log(`homeCta.guard（フッターの名称）: ${passed5} 件すべて通過\n`);
