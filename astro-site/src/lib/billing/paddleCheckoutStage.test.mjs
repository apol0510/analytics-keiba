// paddleCheckoutStage.js — 決済画面をどこまで進んでから閉じたか（2026-12-05・KAO 350bc962）
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { PADDLE_CHECKOUT_STAGES, nextPaddleStage, parsePaddleStage, paddleCloseCallbackSource } from './paddleCheckoutStage.js';

test('段は進む方向にだけ変わる・不明なイベントでは変わらない', () => {
  let s = '';
  s = nextPaddleStage(s, 'checkout.loaded'); assert.equal(s, 'form');
  s = nextPaddleStage(s, 'checkout.items.updated'); assert.equal(s, 'form');
  s = nextPaddleStage(s, 'checkout.customer.created'); assert.equal(s, 'customer');
  s = nextPaddleStage(s, 'checkout.loaded'); assert.equal(s, 'customer', '戻らない');
  s = nextPaddleStage(s, 'checkout.payment.initiated'); assert.equal(s, 'payment');
  s = nextPaddleStage(s, 'checkout.payment.failed'); assert.equal(s, 'failed');
  s = nextPaddleStage(s, 'checkout.payment.selected'); assert.equal(s, 'failed', '失敗は最も先の段として残す');
  assert.equal(nextPaddleStage('', 'toString'), '');
  assert.equal(nextPaddleStage('bogus', 'nope'), '');
});

test('戻り先のクエリは閉じた語彙だけ受ける', () => {
  for (const s of PADDLE_CHECKOUT_STAGES) assert.equal(parsePaddleStage(s), s);
  for (const v of ['', null, undefined, 'Form', 'a@b.c', 'payment ', '<x>']) assert.equal(parsePaddleStage(v), '');
});

function runCallback(cancelBase, events) {
  const location = { href: 'about:blank' };
  const cb = vm.runInNewContext(paddleCloseCallbackSource(cancelBase), { location });
  for (const e of events) cb(e);
  return location.href;
}

test('決済ページの eventCallback: 完了せずに閉じたら到達した段を付けて戻り先へ・完了したら移さない', () => {
  assert.equal(runCallback('/r/paddle/cancel', [{ name: 'checkout.loaded' }, { name: 'checkout.closed' }]),
    '/r/paddle/cancel?checkout=cancelled&provider=paddle&stage=form');
  assert.equal(runCallback('/r/paddle/cancel', [{ name: 'checkout.loaded' }, { name: 'checkout.customer.created', data: { customer: { email: 'a@example.com' } } },
    { name: 'checkout.payment.initiated' }, { name: 'checkout.payment.failed' }, { name: 'checkout.closed' }]),
    '/r/paddle/cancel?checkout=cancelled&provider=paddle&stage=failed');
  assert.equal(runCallback('/pricing/', [{ name: 'checkout.closed' }]), '/pricing/?checkout=cancelled&provider=paddle');
  assert.equal(runCallback('/r/paddle/cancel', [{ name: 'checkout.loaded' }, { name: 'checkout.completed' }, { name: 'checkout.closed' }]), 'about:blank');
  assert.equal(runCallback('/r/paddle/cancel', [null, {}, { name: 'checkout.loaded' }]), 'about:blank');
});

test('戻り先 URL に個人情報（イベントの data）を入れない', () => {
  const href = runCallback('/r/paddle/cancel', [{ name: 'checkout.customer.created', data: { customer: { email: 'a@example.com' }, items: [{ price_name: 'x' }] } }, { name: 'checkout.closed' }]);
  assert.doesNotMatch(href, /@|example|price/);
  assert.doesNotMatch(paddleCloseCallbackSource('/r/paddle/cancel'), /ev\.data|email/);
});
