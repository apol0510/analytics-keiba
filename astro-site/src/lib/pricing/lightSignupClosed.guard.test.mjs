/**
 * Light 新規募集停止に伴う CTA 横断監査（2026-10-02 MK 確定・PR #677）の固定。
 *
 * - 新規・無料ユーザーに Light の購入 CTA を出さない（有料 CTA は中央版・南関版・Premium）
 * - Light の新規購入はサーバー側でも成立しない（申込 Function の判定は discontinuedBankProducts.test.mjs）
 * - 既存の有料 Light 会員の更新・再開は残す / 永久無料・無償付与 Light の権利は変えない
 * - Premium 会員に同じプランの購入 CTA を出さず、次段（三連複）へ
 * - 旧 Light キャンペーン URL は新料金導線へ
 *
 * MK 2026-12-07: 7/31 版へ回帰（commit 236d7e72・Light ¥4,980/30日 の新規を銀行振込で受け付ける）。
 *   /pricing/ の Light・Light 会員・Premium 会員向けの 3 件と、Light ページの未加入案内の 1 件を 7/31 版の画面へ書き換えた。
 *   権利（resolveEntitlements）・キャンペーンで Light を案内しない・旧 URL の 301 の検査は変えていない。
 */
import { decideBankProductAvailability } from '../payments/discontinuedBankProducts.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { resolveEntitlements, fromAirtableFields } from '../entitlements/resolveEntitlements.js';
import { resolveCampaignOfferIdsFor, CAMPAIGN_OFFER_IDS } from '../promotions/campaignOffers.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => readFileSync(`${ROOT}${rel}`, 'utf8');
const pricing = read('src/pages/pricing.astro');

test('サイト全体で Light の購入ボタン（openBankModal Light）は /pricing/ の更新用カード 1 か所だけ', () => {
  const out = execFileSync('git', ['grep', '-n', '-E', "openBankModal\\(\\s*'(Light|Standard|ライト)", '--', 'src/pages', 'src/components', 'src/layouts', 'public'], { cwd: ROOT, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean);
  assert.deepEqual(out.map((l) => l.split(':')[0]), ['src/pages/pricing.astro'], out.join('\n'));
});

test('/pricing/（7/31 版）の Light ¥4,980/30日 はプラン一覧の通常のカード（新規も申し込める・Light 会員には上位だけを出す）', () => {
  const i = pricing.indexOf("openBankModal('Light', 4980, 'monthly')");
  assert.ok(i > 0, 'Light の申込ボタンが無い');
  const cardStart = pricing.lastIndexOf('<div class="plan-card', i);
  assert.equal(pricing.slice(cardStart, pricing.indexOf('>', cardStart) + 1), '<div class="plan-card" data-plan-tier="1">', 'Light のカードがプラン一覧の通常のカードでない');
  const card = pricing.slice(cardStart, i);
  assert.match(card, /<span class="price-amount">¥4,980<\/span>\s*<span class="price-period">\/30日<\/span>/);
  assert.equal(/data-only-for|style="display: none;"/.test(card), false, 'Light のカードが一部の人にしか見えない');
  // Light 会員（tier 1）には現在プランと無料のカードを出さず、上位（Premium 年払い）だけを出す
  assert.match(pricing, /:global\(:root\[data-plan-tier="1"\]\) \.plan-card\[data-plan-tier="1"\]/);
  // サーバーも新規の Light を受け付ける（236d7e72）
  assert.equal(decideBankProductAvailability({ planName: 'Light', planType: 'monthly', fields: null }).ok, true);
});

test('有料 Light 会員には Premium 年払い（乗り換え特典 ¥44,820）への変更を案内する（7/31 版の案内と価格）', () => {
  const note = pricing.slice(pricing.indexOf('<p class="pricing-upgrade-note">'), pricing.indexOf('</p>', pricing.indexOf('<p class="pricing-upgrade-note">')));
  assert.match(note, /乗り換え特典 ¥4,980 OFF/);
  assert.equal(/¥4,980\/月|月払い/.test(note), false, '月払いを案内している');
  assert.match(pricing, /data-only-for="light">\s*<span>🔁 乗り換え特典<\/span>/);
  // Light 会員にだけ出る価格は ¥49,800 − ¥4,980 = ¥44,820/年
  assert.match(pricing, /<div class="plan-price" data-only-for="light">\s*<div class="price-strike">¥49,800<\/div>\s*<span class="price-amount">¥44,820<\/span>\s*<span class="price-period">\/年<\/span>/);
  assert.match(pricing, /data-only-for="light" onclick="openBankModal\('Premium Annual - Campaign', 44820, 'annual'\)"/);
});

test('新規・無料向けの有料 CTA は銀行振込の年払い・買い切りだけ（新規の月払いは全面停止・2026-10-11 MK 確定）', () => {
  assert.equal(/data-checkout=/.test(pricing), false, 'Stripe 月額の申込ボタンが残っている');
  assert.equal(/stripe-create-checkout'/.test(pricing.replace(/\/\/.*$/gm, '')), false, 'ブラウザから Checkout を呼んでいる');
  assert.equal(/¥2,980|¥4,980<\/span>\s*<span class="price-period">\/月/.test(pricing), false, '月額の価格カードが残っている');
  assert.match(pricing, /openBankModal\('Premium Annual', 49800, 'annual'\)/);
  assert.match(pricing, /openBankModal\('Premium Lifetime', 78000, 'lifetime'\)/);
});

test('Premium をご契約中の方（7/31 版）: 料金ページは全プランを表示し、同じ商品の二重購入はサーバーの申込判定で止める', () => {
  // 7/31 版の出し分けは Light 会員（tier 1）だけ。Premium 系は上位プランが無いので全プランを表示する
  assert.equal(/data-premium-active/.test(pricing), false);
  assert.match(pricing, /プレミアム系\(tier 2 以上\)は上位プランが存在しないため、意図的に全プランを表示する/);
  // 有効な同じ商品への申込は銀行振込の申込 Function が判定する（画面では止めない）
  const fn = read('netlify/functions/bank-transfer-application.js');
  assert.match(fn, /import \{ resolveDuplicatePurchase \} from '\.\.\/\.\.\/src\/lib\/payments\/duplicatePurchase\.js';/);
  // 今の PlanType（買い切りの判定）も渡す（2026-12-07 確認用サイトの検証）
  assert.match(fn, /resolveDuplicatePurchase\(\{\s*planName, planType, entitlements: ownedEnt,\s*currentPlanType:/);
});

test('旧 Light キャンペーン URL は削除し、新料金導線（/pricing/）へ 301', () => {
  assert.equal(existsSync(`${ROOT}src/pages/light-campaign.astro`), false);
  const toml = read('netlify.toml');
  for (const from of ['/light-campaign', '/light-campaign/']) {
    assert.match(toml, new RegExp(`from = "${from}"\\s+to = "/pricing/"\\s+status = 301`), from);
  }
});

test('キャンペーン割引でも Light を案内しない（無料・期限切れ・会場限定のいずれでも）', () => {
  for (const e of [{}, { canViewLight: false }, { canViewPremiumJra: true }]) {
    assert.equal(resolveCampaignOfferIdsFor(e).includes(CAMPAIGN_OFFER_IDS.LIGHT_MONTHLY), false, JSON.stringify(e));
  }
});

// 2026-12-07 例外 9（顧客視点の最終検査）: ログイン済みの会員には「このコンテンツは「Lightプラン」でご覧いただけます」と
// アップグレードのボタンを出す（「会員登録が必要です」「ログイン」は出さない・accessControlMemberDenied.guard.test.mjs）。
test('Light 向けページの未加入案内は「Lightプラン」として出す（Light は申し込める・MK 2026-12-07）', () => {
  const ac = read('src/components/AccessControl.astro');
  assert.match(ac, /'standard': 'Lightプラン',/);
  assert.match(ac, /const memberTitle = `このコンテンツは「\$\{requiredPlanName\}」でご覧いただけます`;/);
});

test('既存の権利は変えない: 永久無料 Light・期限付き無償 Light・有料 Light は閲覧できる', () => {
  const now = Date.parse('2026-10-02T03:00:00Z');
  const lifetime = resolveEntitlements(fromAirtableFields({ 'プラン': 'Free', Status: 'active', LightGrantLifetime: true }), now);
  assert.equal(lifetime.canViewLight, true, '永久無料 Light');
  const until = resolveEntitlements(fromAirtableFields({ 'プラン': 'Free', Status: 'active', LightGrantUntil: '2026-12-31' }), now);
  assert.equal(until.canViewLight, true, '期限付き無償 Light');
  const paid = resolveEntitlements(fromAirtableFields({ 'プラン': 'Light', PlanType: 'Monthly', Status: 'active', '有効期限': '2026-10-20', PaidAt: 'x' }), now);
  assert.equal(paid.canViewLight, true, '有料 Light');
  // Light の権利は Premium（会場別）を開けない＝他プランの権利に波及しない
  assert.equal(lifetime.canViewPremiumJra || lifetime.canViewPremiumNankan, false);
});
