/**
 * lightUpgradeCta.test.mjs — Light 会員の Premium アップグレード導線は /pricing/・年払いは ¥44,820 に統一（2026-09-28 MK 確定）
 *
 * 経緯: Light ページの CTA「⬆️ Premiumにアップグレード」が /premium-upgrade/ を指し、そこでは年払い ¥49,800
 *       （乗り換え特典なし）が出ていた。/pricing/ の Light 表示は乗り換え特典 ¥44,820。
 *       同じ Light 会員が入口によって 2 つの価格を見ていた。
 * 決定: 正規導線は /pricing/。年払いは乗り換え特典 ¥44,820 に統一。
 *       ⚠️ Premium 30 日 ¥18,000・買い切り ¥78,000 等の既存商品は廃止しない。
 *
 * MK 2026-12-07: 7/31 版へ回帰。Light ページの CTA は 7/31 版どおり /premium-upgrade/ を指す。そこで年払いは
 *   乗り換え特典 ¥44,820（Premium Annual - Campaign）で申し込めることを確かめる形に、失敗していた 2 件を書き換えた。
 */
import { derivePlanFromProductName } from '../payments/productName.js';
import { normalizePlan } from '../auth/planNormalization.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), 'utf8');

test('Light ページ（南関・中央）の Premium アップグレード CTA は 7/31 版どおり /premium-upgrade/ を指す', () => {
  for (const f of ['src/pages/light-predictions.astro', 'src/pages/light-predictions-jra.astro']) {
    const src = read(f);
    assert.match(src, /<a href="\/premium-upgrade\/" class="btn-purchase-modal">/, f);
  }
  // 行き先は実在する（Light 会員向けのアップグレード案内）
  assert.match(read('src/pages/premium-upgrade.astro'), /openBankModal\(/);
});

test('/premium-upgrade/ の年払いは乗り換え特典 ¥44,820 を銀行振込で申し込む（¥49,800 で申し込ませない・商品名はサーバーの正規化を通る）', () => {
  const src = read('src/pages/premium-upgrade.astro');
  assert.equal(/openBankModal\([^)]*49800/.test(src), false, '¥49,800 の申込ボタンが残っている');
  assert.match(src, /<div class="plan-card-price">¥44,820<\/div>/);
  assert.match(src, /<span class="final-option-price">¥44,820<\/span>/);
  assert.match(src, /<button class="cta-button cta-secondary" onclick="openBankModal\('Premium Annual - Campaign', 44820, 'annual'\)">/);
  // 画面のボタンの商品名・金額は、申込 Function と同じ単一源で Premium の年払い・買い切り・30 日に読める
  for (const m of src.matchAll(/openBankModal\('([^']+)', (\d+), '(\w+)'\)/g)) {
    const period = m[3] === 'lifetime' ? '・永久アクセス' : m[3] === 'annual' ? '/年' : '/30日';
    const d = derivePlanFromProductName(`${m[1]} (¥${Number(m[2]).toLocaleString('ja-JP')}${period})`);
    assert.equal(normalizePlan(d.planName), 'premium', m[1]);
    assert.equal(d.planType, { lifetime: 'Lifetime', annual: 'Annual', monthly: 'Monthly' }[m[3]], m[1]);
  }
});

test('既存商品は廃止しない（買い切り ¥78,000 は残る）・新規の月払いは案内しない（2026-10-11 MK 確定）', () => {
  const src = read('src/pages/premium-upgrade.astro');
  assert.match(src, /openBankModal\('Premium 買い切り \(Light会員アップグレード\)', 78000, 'lifetime'\)/);
  // 銀行振込の 30 日 ¥18,000 は販売終了。月額はカード（Stripe）で /pricing/ から申し込む
  assert.equal(/openBankModal\([^)]*18000/.test(src), false, '販売終了した 30 日 ¥18,000 の申込ボタンが残っている');
  assert.equal(/¥4,980|¥2,980|Premium 月額|月額（カード）/.test(src), false, '月払いの案内が残っている');
});

test('/pricing/ の Light 向け乗り換え特典（¥44,820・Premium Annual - Campaign）は変えていない', () => {
  const src = read('src/pages/pricing.astro');
  assert.match(src, /openBankModal\('Premium Annual - Campaign', 44820, 'annual'\)/);
});
