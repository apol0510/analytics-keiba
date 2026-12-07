/**
 * pricingMobileWidth.guard.test.mjs — /pricing/ は主要スマホ幅（320 / 360 / 390px）で横スクロールしない（2026-09-27）。
 *
 * 事象: 無料プランのボタンだけ <a> 要素で既定の box-sizing: content-box のため、
 *       `.plan-button { width: 100% }` ＋ 余白 ＋ 枠でカードからはみ出し、ページが 401px（390px 画面）まで広がった。
 *       <button> 要素はブラウザ既定で border-box なので、他のプランのボタンでは起きていなかった。
 * 修正: `.plan-button` に box-sizing: border-box。
 *
 * 実測（プラン出し分け 5 状態・銀行振込モーダル表示中）は PR で実施。ここでは再発の原因を固定する。
 *
 * MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md §3・§4「見た目の改善はしない」）。
 * 同日の顧客視点の最終検査（§8.1 例外 9・スマホ表示の崩れ）: 料金ページが横にずれるのは購入の妨げなので、
 * PC の見た目を変えない最小の CSS で直す。PC（基本の指定）は 7/31 版のまま box-sizing なし、
 * スマホ（max-width: 768px）だけ `.plan-button { box-sizing: border-box; }`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const page = readFileSync(join(ROOT, 'src/pages/pricing.astro'), 'utf-8');
const style = page.slice(page.indexOf('<style'), page.lastIndexOf('</style>')).replace(/\/\*[\s\S]*?\*\//g, '');
const rules = (sel) => [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1].split(',').map((x) => x.trim()).includes(sel)).map((m) => m[2]);

// @media の中身を切り出す（入れ子の { } を数える）。基本の指定 = @media を除いた残り
const mediaBlocks = [];
let baseStyle = '';
{
  let pos = 0;
  for (const m of style.matchAll(/@media[^{]*\{/g)) {
    if (m.index < pos) continue;
    baseStyle += style.slice(pos, m.index);
    let depth = 0; let i = m.index + m[0].length - 1;
    for (; i < style.length; i++) { if (style[i] === '{') depth++; else if (style[i] === '}' && --depth === 0) break; }
    mediaBlocks.push({ query: m[0], body: style.slice(m.index + m[0].length, i) });
    pos = i + 1;
  }
  baseStyle += style.slice(pos);
}
const mobileBlock = mediaBlocks.filter((b) => /max-width:\s*768px/.test(b.query)).map((b) => b.body).join('\n');
const mobileStart = mobileBlock.length;
const rulesIn = (css, sel) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1].split(',').map((x) => x.trim()).includes(sel)).map((m) => m[2]);

test('.plan-button: PC（基本の指定）は 7/31 版のまま（width: 100%・box-sizing の指定なし）', () => {
  const decl = rulesIn(baseStyle, '.plan-button').join(';');
  assert.doesNotMatch(decl, /box-sizing/, 'PC の見た目が 7/31 版から変わる');
  assert.match(decl, /width:\s*100%/, '前提（width: 100%）が変わった');
});

test('.plan-button: スマホ（max-width: 768px）だけ border-box で、無料会員登録のボタンが横にはみ出さない', () => {
  assert.ok(mobileStart > 0, 'スマホの @media が無い');
  assert.match(rulesIn(mobileBlock, '.plan-button').join(';'), /box-sizing:\s*border-box/);
});

test('<a> で作ったプランボタンがある限り、上の指定が要る', () => {
  const anchors = [...page.matchAll(/<a\b[^>]*class="[^"]*\bplan-button\b[^"]*"/g)];
  assert.ok(anchors.length >= 1, '<a> のプランボタンが無くなった（前提が変わったらこのテストを見直す）');
  // どのプランボタンも box-sizing を content-box に戻していない
  for (const sel of ['.plan-button-free', '.plan-button-standard', '.plan-button-annual', '.plan-button-monthly', '.plan-button-credit', '.plan-button-lifetime', '.plan-button-premium']) {
    assert.equal(/box-sizing:\s*content-box/.test(rules(sel).join(';')), false, `${sel} が content-box に戻している`);
  }
});

test('無料プランの CTA の文言とリンク先は変えていない', () => {
  assert.ok(/<a href="\/free-signup\/" class="plan-button plan-button-free">\s*無料会員登録\s*<\/a>/.test(page), '無料プランの CTA が変わった');
});
