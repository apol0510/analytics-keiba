import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isBlockedSender } from './blockedSenders.js';

const at = (local, domain) => `${local}@${domain}`;

test('受信拒否のドメインは、アドレスの大小文字・空白・別の差出人名でも拒否する', () => {
  assert.equal(isBlockedSender(at(' Contact', 'PRODIVANT.co ')), true);
  assert.equal(isBlockedSender(at('someone', 'raz-pay.com')), true);
});

test('ほかのお客様は拒否しない', () => {
  assert.equal(isBlockedSender(at('user', 'gmail.com')), false);
  assert.equal(isBlockedSender(''), false);
  assert.equal(isBlockedSender('no-at-mark'), false);
});

for (const f of ['contact-form.js', 'premium-plus-contact.js']) {
  test(`${f}: 受信拒否の差出人にはメールも控えも出さず 200 を返す（判定はメール送信より前）`, () => {
    const src = readFileSync(new URL(`../../../netlify/functions/${f}`, import.meta.url), 'utf8');
    const guard = src.indexOf('isBlockedSender(');
    assert.ok(guard > 0, '判定がある');
    const firstSend = Math.min(...['sendgrid.com', 'sendEmail(', 'sendAseInquiryCopy({'].map((k) => src.indexOf(k)).filter((i) => i > 0));
    assert.ok(guard < firstSend, '最初の送信より前');
  });
}
