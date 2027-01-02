import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCardNotifier } from './cardNotify.js';
import { makeStripeNotifier } from './stripeNotify.js';
import { applyCardGrant } from './entitlementLedger.js';

const failing = async () => { throw new Error('down'); };

test('通知は 1 回やり直し、届かなければ false を返す', async () => {
  let n = 0;
  assert.equal(await makeCardNotifier({}, { provider: 'paypal', send: async () => { n += 1; if (n === 1) throw new Error('x'); } })('conflict'), true);
  assert.equal(n, 2);
  assert.equal(await makeCardNotifier({}, { provider: 'paypal', send: failing })('conflict'), false);
  assert.equal(await makeCardNotifier({}, { provider: 'paypal' })('conflict'), false);
});

test('Stripe の要確認: webhook では例外（再送させる）・それ以外と新規契約の知らせでは止めない', async () => {
  await assert.rejects(makeStripeNotifier({}, { send: failing, strict: true })('conflict', { reason: 'no_email' }));
  await assert.rejects(makeStripeNotifier({}, { strict: true })('conflict', { reason: 'no_email' }));
  assert.equal(await makeStripeNotifier({}, { send: failing, strict: true })('attached'), false);
  assert.equal(await makeStripeNotifier({}, { send: failing })('conflict'), false);
});

test('権限を変えなかった決済の知らせが届かなければ、次の通知でもう一度知らせる（届いたら繰り返さない）', async () => {
  const kv = new Map();
  const redis = async ([cmd, key, value, ...rest]) => {
    if (cmd === 'GET') return kv.get(key) ?? null;
    if (cmd === 'SET') { if (rest.includes('NX')) return 'OK'; kv.set(key, value); return 'OK'; } // 排他（NX）は常に取れる
    return 1;
  };
  const at = { get: async () => ({ id: 'recAAAAAAAAAAAAAA', fields: { 'プラン': 'Premium', PlanType: 'Lifetime', '有効期限': '2099-12-31', Status: 'active' } }), patch: async () => { throw new Error('書いてはいけない'); } };
  const told = []; let up = false;
  const run = () => applyCardGrant({ redis, at, provider: 'paypal', paymentId: 'P1', recordId: 'recAAAAAAAAAAAAAA', productId: 'premium-annual', paidAt: new Date(), notify: async (k) => { told.push(k); return up; } });
  const first = await run();
  assert.match(first.result, /^conflict_/);
  up = true;
  await run();
  await run();
  assert.equal(told.length, 2);
});
