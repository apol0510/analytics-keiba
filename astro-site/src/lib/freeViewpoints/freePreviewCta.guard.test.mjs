/**
 * freePreviewCta.guard.test.mjs
 *
 * MK 2026-12-07: 7/31 版へ回帰。`/free-prediction/` は 7/31 版どおり「無料予想」（会場ごとの全頭ページ）。
 *   本命◎は無登録で公開・残りの全頭は無料登録で解放（/free-signup/）・買い目は有料（/pricing/）。
 *   /free/・/free-prediction/all/・/free-prediction/view/ は 7/31 版に無いので /free-prediction/ 系へ 301。
 *   「有料項目の実データを無料ページに描画しない」性質は 7/31 版の形（公開 DTO＋ダミーのモザイク）で引き続き守る。
 *   取得一覧の部品（PremiumRaceBoard・Premium の /predictions/ で使用）の検査は今のまま。
 *
 * （旧: 2026-08-20〜10-04 の「有料版プレビュー（PremiumRaceBoard mode="preview"）」を無料ページに求めていた）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf-8');
const PAGES = ['nankan', 'jra'].map((c) => ({
  name: c,
  src: readFileSync(join(ROOT, `src/pages/free-prediction/${c}.astro`), 'utf-8'),
}));

const BOARD = readFileSync(join(ROOT, 'src/components/acquisition/PremiumRaceBoard.astro'), 'utf-8');
const LIST = readFileSync(join(ROOT, 'src/components/acquisition/AcquisitionRaceList.astro'), 'utf-8');
const NETLIFY = read('netlify.toml');

/** netlify.toml に from → to の 301 があるか */
const has301 = (from, to) => new RegExp(
  `from = "${from}"\\s*\\n\\s*to = "${to}"\\s*\\n\\s*status = 301`,
).test(NETLIFY);

test('7/31 版: 全頭は無料登録で解放し、買い目は有料（/pricing/）で解放する', () => {
  for (const { name, src } of PAGES) {
    // 無料登録で全頭を解放する枠（7/31 版の無料獲得の入口）
    const at = src.indexOf('<div class="locked-content locked-free">');
    assert.ok(at > -1, `${name}: 全頭解放の枠が無い`);
    const free = src.slice(at, at + 900);
    assert.match(free, /<h3>出走全頭をフル解放<\/h3>/, `${name}: 全頭解放の見出し`);
    assert.match(free, /<a href="\/free-signup\/" class="unlock-btn unlock-btn-free">無料登録で全頭を見る →<\/a>/, `${name}: 無料登録の導線`);
    // 買い目は有料の枠だけ（無料登録では解放しない）
    const pt = src.indexOf('<div class="locked-content locked-paid">');
    assert.ok(pt > -1, `${name}: 有料の枠が無い`);
    const paid = src.slice(pt, pt + 900);
    assert.match(paid, /<h3>AI予測買い目をフル解放<\/h3>/, `${name}: 買い目の見出し`);
    assert.match(paid, /<a href="\/pricing\/" class="unlock-btn unlock-btn-paid">🚀 高性能AIの買い目を見る<\/a>/, `${name}: 有料の導線`);
    assert.ok(!/href="\/free-signup\/"[^>]*>[^<]*買い目/.test(src), `${name}: 買い目を無料登録で解放すると書いている`);
  }
});

test('7/31 版: 無料予想は会場ごとのページで描く（7/31 版に無い一覧・詳細は 301）', () => {
  for (const { name, src } of PAGES) {
    assert.ok(!src.includes('<PremiumRaceBoard'), `${name}: 7/31 版に無い取得一覧の部品を使っている`);
    assert.match(src, /import \{ buildFreePublicRows \} from '\.\.\/\.\.\/lib\/freePublicView\.js';/, `${name}: 公開 DTO を使っていない`);
  }
  // Premium の取得一覧（/predictions/）は今の部品のまま。部品の中でカード・タブは 1 つ
  assert.match(read('src/pages/predictions/index.astro'), /<PremiumRaceBoard mode="premium" venue="all"/);
  assert.equal((BOARD.match(/<AcquisitionRaceList /g) || []).length, 1);
  assert.equal((BOARD.match(/<AcquisitionVenueTabs /g) || []).length, 1);
  // 7/31 版に無いページは 7/31 版の無料予想へ
  for (const from of ['/free-prediction/all/', '/free-prediction/view/']) {
    assert.ok(has301(from, '/free-prediction/'), `${from} → /free-prediction/ の 301 が無い`);
  }
  for (const p of ['src/pages/free-prediction/all.astro', 'src/pages/free-prediction/view.astro']) {
    assert.ok(read(p).includes("return Astro.redirect('/free-prediction/' + Astro.url.search, 301);"), `${p}: 301 になっていない`);
  }
});

test('有料 CTA（/pricing/）を Premium の取得ボタンと同じ位置に置く', () => {
  const preview = LIST.slice(LIST.indexOf('{isPreview ? ('), LIST.indexOf(') : r.acquired ? ('));
  assert.match(preview, /<a class="ag-cta acq-btn acq-btn-preview acq-btn-compact" href="\/pricing\/">Premiumで予想を取得<\/a>/);
  assert.match(preview, /この予想を取得するにはPremium/);
  for (const { name, src } of PAGES) assert.ok(src.includes('href="/pricing/"'), `${name}: 料金ページへの導線が無い`);
});

test('プレビューであることをページ上部で伝える（Premiumを体験）', () => {
  const banner = BOARD.indexOf('class="ag-glass ag-tint-blue preview-banner"');
  assert.ok(banner > -1, '上部バナーが無い');
  assert.ok(banner < BOARD.indexOf('<AcquisitionVenueTabs'), 'バナーが会場タブより後ろ');
  assert.ok(banner < BOARD.indexOf('<AcquisitionRaceList'), 'バナーが一覧より後ろ');
  const seg = BOARD.slice(banner, banner + 700);
  assert.ok(seg.includes('PREVIEW'), 'バナーのラベルが無い');
  assert.ok(seg.includes('Premiumを体験'), '見出しが無い');
  assert.ok(seg.includes('1 件ずつ取得'), '取得の説明が無い');
  assert.ok(seg.includes('/pricing/'), 'バナーから料金ページへ行けない');
});

test('有料項目の実データを描画しない（公開 DTO とダミーのモザイクだけ）', () => {
  for (const { name, src } of PAGES) {
    for (const w of ['bettingLines', 'buildPredictionContent', 'AcquiredPredictionBody', 'readAcquired', 'acquisitionStore']) {
      assert.equal(src.includes(w), false, `${name}: ${w}`);
    }
    // AI 総合指数・コンピ指数の値を画面に差し込まない（import・未使用の定義だけは可）
    for (const re of [/\{getHorseAiIndex\(/, /\{getDisplayIndex\(/, /\{getDisplayComputerIndex\(/, /\.computerIndex\}/]) {
      assert.doesNotMatch(src, re, `${name}: ${re}`);
    }
    // 全馬の行は公開 DTO（pt/CI/特徴量/役割を含まない）から作る
    assert.match(src, /buildFreePublicRows\(/, `${name}: 公開 DTO を通していない`);
    // pt・指数はダミー値をモザイクで描く
    assert.match(src, /<span class="masked-eval masked-num" aria-hidden="true">88<\/span>/, `${name}: pt/指数のダミー`);
    assert.match(src, /\.masked-eval \{\s*filter: blur\(3px\);/, `${name}: モザイクの CSS`);
    // 買い目はダミー 1 本のモザイク（実データではない）・料金ページへ
    const at = src.indexOf('<div class="betting-teaser">');
    assert.ok(at > -1, `${name}: 買い目の誘導枠が無い`);
    const teaser = src.slice(at, at + 900);
    assert.match(teaser, /<span class="betting-teaser-nums masked-eval">● → ●\.●\.●\.●\.●<\/span>/, `${name}: 買い目のダミー`);
    assert.match(teaser, /<a href="\/pricing\/" class="unlock-btn unlock-btn-paid betting-teaser-btn">/, `${name}: 料金ページへの導線`);
  }
  // 公開 DTO は pt・AI 総合指数・特徴量・役割を持たない
  assert.match(read('src/lib/freePublicView.js'), /は \*\*DTO に一切含めない\*\*/);
});

// ─── サイト全体の呼び方（7/31 版: 無料予想 = /free-prediction/） ───────────────────

test('「無料予想」は /free-prediction/ の呼び名（ナビ・入口ページ・7/31 版）', () => {
  const layout = read('src/layouts/BaseLayout.astro');
  const hub = read('src/pages/free-prediction/index.astro');
  assert.match(layout, /<a href="\/free-prediction\/"><span class="nav-icon">🎁<\/span> <span class="nav-text">無料予想<\/span>/, 'ナビの「無料予想」');
  assert.match(hub, /<h1 class="page-title">🎁 無料AI予想<\/h1>/, '入口ページの見出し');
  // 使っていないモデル名を入口ページに出さない（MK 2026-12-07 の文言 6 種）
  assert.doesNotMatch(hub, /XGBoost|LSTM|ニューラル/);
});

test('「無料予想」というラベルのリンクは /free-prediction/ を指す（7/31 版に無い /free/ を指さない）', () => {
  const layout = read('src/layouts/BaseLayout.astro');
  const home = read('src/pages/index.astro');
  for (const [name, src] of [['BaseLayout', layout], ['index', home]]) {
    const labels = [...src.matchAll(/href="([^"]*)"[^>]*>((?:\s*<span[^>]*>[^<]*<\/span>)*[^<]*)/g)]
      .filter(([, , label]) => label.replace(/<[^>]+>/g, '').includes('無料予想'));
    assert.ok(labels.length > 0, `${name}: 「無料予想」のリンクが無い`);
    for (const [, href, label] of labels) {
      assert.ok(href.startsWith('/free-prediction/'), `${name}: 「${label.replace(/<[^>]+>/g, '').trim()}」が ${href} を指している`);
    }
  }
  // 7/31 版に無い /free/ 系は 7/31 版の無料予想へ 301（リンク切れにしない）
  for (const [from, to] of [['/free/', '/free-prediction/'], ['/free/jra/', '/free-prediction/jra/'], ['/free/nankan/', '/free-prediction/nankan/']]) {
    assert.ok(has301(from, to), `${from} → ${to} の 301 が無い`);
  }
});

test('トップページから会場ごとの無料予想へ到達できる', () => {
  const home = read('src/pages/index.astro');
  assert.match(home, /<a href="\/free-prediction\/jra\/">🎁 無料で中央競馬予想を見る →<\/a>/);
  assert.match(home, /<a href="\/free-prediction\/nankan\/">🎁 無料で南関競馬予想を見る →<\/a>/);
  assert.match(home, /<a href="\/free-prediction\/jra\/" class="free-cta-button">/);
  assert.match(home, /<a href="\/free-prediction\/nankan\/" class="free-cta-button"/);
});

test('2 ページの title（中央は 7/31 版の「無料予想」・南関は「南関競馬の無料AI予想」＋当日のレース名）', () => {
  const titleOf = (src) => {
    const m = src.match(/title=(?:"([^"]*)"|\{`([^`]*)`\})/);
    return m ? (m[1] || m[2] || '') : null;
  };
  const byName = Object.fromEntries(PAGES.map(({ name, src }) => [name, titleOf(src)]));
  assert.equal(byName.jra, '中央競馬 無料予想 - KEIBA Analytics');
  assert.equal(byName.nankan, '南関競馬の無料AI予想 | ${raceInfo.title}');
});

test('2 ページの description は無料で見られる範囲を書く（7/31 版の文言・使っていないモデル名は出さない）', () => {
  const descOf = (name) => {
    const m = PAGES.find((p) => p.name === name).src.match(/description=(?:"([^"]*)"|\{`([^`]*)`\})/);
    return m ? (m[1] || m[2] || '') : '';
  };
  const jra = descOf('jra');
  const nankan = descOf('nankan');
  assert.ok(jra.includes('無料公開') && jra.includes('馬単買い目は有料プランで提供'), `jra: ${jra}`);
  assert.ok(nankan.includes('無料で提供中'), `nankan: ${nankan}`);
  for (const d of [jra, nankan]) assert.doesNotMatch(d, /XGBoost|LSTM|ニューラル/);
});
