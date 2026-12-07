// MK 2026-12-07: 7/31 版の商品構成へ戻す（Light 新規・Premium 月払いの銀行振込を受け付ける。2026-10-02 の停止は置き換え）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decideBankProductAvailability, isPaidLightMember } from './discontinuedBankProducts.js';

const fnSrc = () => readFileSync(fileURLToPath(new URL('../../../netlify/functions/bank-transfer-application.js', import.meta.url)), 'utf8');

test('Premium 月払い ¥18,000 の銀行振込を受け付ける（MK 2026-12-07・7/31 版の商品構成）', () => {
  assert.equal(decideBankProductAvailability({ planName: 'Premium', planType: 'Monthly', fields: null }).ok, true);
});

test('Premium 年払い・買い切り・三連複は従来どおり受け付ける', () => {
  for (const [p, t] of [['Premium', 'Annual'], ['Premium', 'Lifetime'], ['Premium Sanrenpuku', 'Lifetime']]) {
    assert.equal(decideBankProductAvailability({ planName: p, planType: t, fields: null }).ok, true, `${p}/${t}`);
  }
});

test('Light ¥4,980 は新規（未登録・無料・無償付与）も既存の有料 Light 会員も受け付ける（MK 2026-12-07）', () => {
  for (const fields of [
    null,
    { 'プラン': 'Free' },
    { 'プラン': 'Light' },
    { 'プラン': 'Light', PaidAt: '2026-09-01T00:00:00Z', '有効期限': '2026-10-01' },
  ]) {
    assert.equal(decideBankProductAvailability({ planName: 'Light', planType: 'Monthly', fields }).ok, true, JSON.stringify(fields));
  }
  assert.equal(isPaidLightMember({ 'プラン': 'Standard', PaidAt: 'x' }), true);
});

test('申込 Function は Light の申込にログインを求めない（7/31 版と同じ）', () => {
  assert.doesNotMatch(fnSrc(), /LOGIN_REQUIRED\.lightMessage/);
});

test('申込 Function は判定をメール送信・Airtable 書き込みより前に行い、止めたら 409 で返す', () => {
  const src = fnSrc();
  const gate = src.indexOf('decideBankProductAvailability({');
  assert.ok(gate > 0);
  for (const effect of ["fetch('https://api.sendgrid.com/v3/mail/send'", "method: 'PATCH'", "method: 'POST',\n", 'createReservation(', 'recordOrderOnApplication(']) {
    const at = src.indexOf(effect);
    assert.ok(at === -1 || gate < at, `${effect.trim()} が判定より前にある`);
  }
  assert.match(src.slice(gate, gate + 600), /statusCode: 409/);
});
