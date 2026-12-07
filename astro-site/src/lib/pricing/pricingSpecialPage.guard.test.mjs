/**
 * 特別価格は限定ページだけ（2026-11-25 MK 行動原則 A-2）
 *   - 公開の料金ページ（/pricing/）は通常価格だけ。特別価格は /pricing/special/（noindex・サイトマップ外）だけで案内し、適用する
 *   - 申込に offer（受付中のキャンペーン ID）を付けるのは限定ページだけ。サーバーは offer が無ければ通常価格（paddleSubscription.test.mjs）
 *   - 無料予想の案内カード（PremiumCampaignCard）の行き先は限定ページ
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isSitemapExcluded } from '../seo/sitemapPolicy.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const pricing = read('../../pages/pricing.astro');
const special = read('../../pages/pricing/special.astro');
const card = read('../../components/PremiumCampaignCard.astro');
const fn = read('../../../netlify/functions/monthly-create-checkout.js');

test('公開の /pricing/ は特別価格を出さない: showCampaign は special のときだけ', () => {
  assert.match(pricing, /const special = Astro\.props\.special === true;/);
  assert.match(pricing, /const showCampaign = special && /, 'special なしで特別価格を出している');
  assert.match(pricing, /<BaseLayout title="料金プラン" noindex=\{special\}>/, '限定ページが noindex でない');
});

test('限定ページは料金ページを special 付きで描く・サイトマップに載せない', () => {
  assert.match(special, /import PricingPage from '\.\.\/pricing\.astro';/);
  assert.match(special, /<PricingPage special=\{true\} \/>/);
  assert.equal(isSitemapExcluded('https://analytics.keiba.link/pricing/special/'), true);
  assert.equal(isSitemapExcluded('https://analytics.keiba.link/pricing/'), false, '公開の料金ページはサイトマップに残す');
});

test('申込の offer は限定ページの data-campaign-offer からだけ（公開ページには属性が出ない）', () => {
  assert.match(pricing, /data-campaign-offer=\{showCampaign \? SUBSCRIPTION_CAMPAIGN\.id : undefined\}/);
  assert.match(pricing, /offer \? \{ offer: offer \} : \{\}/);
  assert.doesNotMatch(pricing, /offer:\s*['"]special-/, 'キャンペーン ID を画面に直書きしている');
  assert.match(fn, /offer, redis: makeRedisCmd\(env\)/, 'checkout 関数が offer をサーバーへ渡していない');
});

test('無料予想の案内カードは限定ページへ（公開の /pricing/ へは送らない）', () => {
  assert.match(card, /href=\{`\/pricing\/special\/\?suggest=\$\{id\}#credit-payment`\}/);
  assert.match(card, /href="\/pricing\/special\/#credit-payment"/);
  assert.doesNotMatch(card, /href=\{?[`"]\/pricing\/[?#"]/, 'カードが公開の料金ページへ送っている');
});
