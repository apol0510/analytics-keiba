// MK 2026-12-07: 7/31 版へ回帰。7/31 版の /pricing/ はカード申込（monthly-create-checkout）を呼ばないため、
//   料金ページの 1 件を「price を読む画面ではなく、カード申込の入口と begin_checkout を持たない」形に書き換えた。入口の Function の検査は不変。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkoutResponseBody, publicCheckoutPrice } from './checkoutResponse.js';

const base = { url: 'https://checkout.example/x', subscriptionId: 'txn_01abc', provider: 'paddle', recordId: 'recSECRETAAAAAAAA', guest: true };

test('Paddle の申込結果の price（請求される額・特別価格の有無）を返す。会員 ID・guest は返さない', () => {
  const body = checkoutResponseBody({ ...base, price: { firstYen: 2980, regularYen: 2980, discountYen: 0, campaign: false } });
  assert.deepEqual(body, { url: base.url, subscription: 'txn_01abc', provider: 'paddle', price: { firstYen: 2980, regularYen: 2980, discountYen: 0, campaign: false } });
  assert.doesNotMatch(JSON.stringify(body), /rec[A-Za-z0-9]{14}|guest/);
});

test('特別価格が付いた申込はその額を返す', () => {
  assert.deepEqual(checkoutResponseBody({ ...base, price: { firstYen: 2480, regularYen: 2980, discountYen: 500, campaign: true } }).price,
    { firstYen: 2480, regularYen: 2980, discountYen: 500, campaign: true });
});

test('price が無い（PayPal）・形が崩れた price は返さない（従来の 3 項目のまま）', () => {
  assert.deepEqual(Object.keys(checkoutResponseBody(base)).sort(), ['provider', 'subscription', 'url']);
  for (const bad of [null, 'x', { firstYen: '2980', regularYen: 2980, discountYen: 0, campaign: false }, { firstYen: 2980, regularYen: 2980, discountYen: 0 }, { firstYen: -1, regularYen: 2980, discountYen: 0, campaign: false }]) {
    assert.equal(publicCheckoutPrice(bad), null);
  }
  const extra = publicCheckoutPrice({ firstYen: 2980, regularYen: 2980, discountYen: 0, campaign: false, recordId: 'recX', email: 'a@b.c' });
  assert.deepEqual(Object.keys(extra).sort(), ['campaign', 'discountYen', 'firstYen', 'regularYen']);
});

test('入口（monthly-create-checkout）は checkoutResponseBody で返す（price を落とさない）', () => {
  const src = readFileSync(fileURLToPath(new URL('../../../netlify/functions/monthly-create-checkout.js', import.meta.url)), 'utf8');
  assert.match(src, /import \{ checkoutResponseBody \} from '\.\.\/\.\.\/src\/lib\/billing\/checkoutResponse\.js'/);
  assert.match(src, /checkoutResponseBody\(r\)/);
  assert.doesNotMatch(src, /\{ url: r\.url, subscription: r\.subscriptionId, provider: r\.provider \}/);
});

test('料金ページのカード申込（Light）は、請求額をサーバーの返した値だけから使う（画面で金額・特別価格を作らない）', () => {
  const src = readFileSync(fileURLToPath(new URL('../../pages/pricing.astro', import.meta.url)), 'utf8');
  assert.match(src, /checkoutStart\(planId, provider, data\.price && data\.price\.firstYen\)/);
  assert.doesNotMatch(src, /data-campaign-first|specialYen/);
});
