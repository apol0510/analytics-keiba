import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toBlacklistBounceType } from './blacklistBounceType.js';

test('BounceType は Airtable の選択肢（hard / soft）だけを返す', () => {
  const allowed = new Set(['hard', 'soft']);
  for (const type of ['hard', 'soft', 'blocked', 'dropped', 'spam', 'spamreport', 'unsubscribe', 'deferred', '', undefined]) {
    assert.ok(allowed.has(toBlacklistBounceType({ type })), `type=${type}`);
  }
});

test('送ってはいけない宛先（hard bounce・blocked・dropped・spam・unsubscribe）は hard', () => {
  for (const type of ['hard', 'blocked', 'dropped', 'spam', 'unsubscribe']) {
    assert.equal(toBlacklistBounceType({ type, severity: 'high' }), 'hard', type);
  }
  assert.equal(toBlacklistBounceType({ type: 'x', severity: 'critical' }), 'hard');
});

test('soft bounce は soft のまま', () => {
  assert.equal(toBlacklistBounceType({ type: 'soft', severity: 'medium' }), 'soft');
});

test('guard: sendgrid-webhook は BounceType に生の bounceInfo.type を書かない', () => {
  const fn = readFileSync(fileURLToPath(new URL('../../../netlify/functions/sendgrid-webhook.js', import.meta.url)), 'utf8');
  assert.ok(!/BounceType:\s*bounceInfo\.type/.test(fn), 'BounceType に生の種別を書いている（422 の原因）');
  assert.equal((fn.match(/BounceType:\s*toBlacklistBounceType\(bounceInfo\)/g) || []).length, 2, '作成と更新の両方で写す');
});
