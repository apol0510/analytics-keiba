import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isOtherGroupUnsubscribeDrop, toBlacklistBounceType } from './blacklistBounceType.js';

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

test('別ブランドの group だけを止めた人への dropped は AK の台帳に書かない', () => {
  const drop = (asm_group_id, reason = 'Group Unsubscribe') => ({ event: 'dropped', reason, asm_group_id });
  for (const id of [35896, '35896', 29174, 28368, undefined, '', 'x']) {
    assert.equal(isOtherGroupUnsubscribeDrop(drop(id)), true, `group=${id}`);
  }
});

test('AK Marketing を止めた人・全体の配信停止・不達への dropped は従来どおり書く', () => {
  const keep = [
    { event: 'dropped', reason: 'Group Unsubscribe', asm_group_id: 34108 },
    { event: 'dropped', reason: 'group unsubscribe', asm_group_id: '34108' },
    { event: 'dropped', reason: 'Unsubscribed Address', asm_group_id: 35896 },
    { event: 'dropped', reason: 'Bounced Address', asm_group_id: 35896 },
    { event: 'dropped', reason: 'Spam Reporting Address', asm_group_id: 35896 },
    { event: 'dropped' },
    { event: 'unsubscribe' },
    { event: 'spamreport', asm_group_id: 35896 },
    { event: 'bounce', reason: 'group unsubscribe', asm_group_id: 35896 },
    null,
  ];
  for (const e of keep) assert.equal(isOtherGroupUnsubscribeDrop(e), false, JSON.stringify(e));
});

test('guard: sendgrid-webhook は台帳へ書く前に別ブランドの group 停止を除く', () => {
  const fn = readFileSync(fileURLToPath(new URL('../../../netlify/functions/sendgrid-webhook.js', import.meta.url)), 'utf8');
  const skip = fn.indexOf('if (isOtherGroupUnsubscribeDrop(event)) continue;');
  assert.ok(skip > 0 && skip < fn.indexOf('await processFailureEvent(event);'));
});
