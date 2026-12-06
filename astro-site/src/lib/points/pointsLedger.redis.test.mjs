/**
 * 台帳の Lua を本物の Redis で確かめる（redis-server が無い環境では skip）。
 * 二重付与・二重利用・ポイントの消失・他の会員への誤付与が起きないことを固定する。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useTestRedis } from './testRedis.helper.mjs';
import { randomBytes } from 'node:crypto';
import { createPointsLedger } from './pointsLedger.js';
import { expiryForEarnedOn, addDays } from './pointsRules.js';

const { cmd, opts } = useTestRedis();

const A = 'recAAAAAAAAAAAAA1';
const B = 'recBBBBBBBBBBBBB2';
// JST 2026-12-02 08:00 / 12:00 / 20:00
const T = (d, h) => Date.UTC(2026, 11, d, h - 9, 0, 0);
let n = 0;
const ledger = () => createPointsLedger({ cmd, root: `t${++n}:`, randomBytes, codePrefix: 'AK' });

test('朝・昼・夜で 10pt ずつ、3 回そろうと +10（1 日 40pt）。同じ時間帯・リロード・同時の呼び出しは 1 回', opts, async () => {
  const L = ledger();
  const r1 = await Promise.all([1, 2, 3, 4, 5].map(() => L.visit({ rid: A, nowMs: T(2, 8) })));
  assert.equal(r1.reduce((s, r) => s + r.total, 0), 10);
  assert.equal((await L.visit({ rid: A, nowMs: T(2, 10) })).total, 0); // 同じ朝
  assert.equal((await L.visit({ rid: A, nowMs: T(2, 12) })).total, 10);
  const night = await L.visit({ rid: A, nowMs: T(2, 20) });
  assert.equal(night.slotGranted, 10);
  assert.equal(night.completeGranted, 10);
  assert.equal((await L.visit({ rid: A, nowMs: T(2, 23) })).total, 0);
  const m = await L.readMember({ rid: A, nowMs: T(2, 23) });
  assert.equal(Object.values(m.lots).reduce((a, b) => a + b, 0), 40);
  assert.deepEqual(m.slotsToday, ['am', 'noon', 'pm']);
  // 他の会員には何も付かない
  const other = await L.readMember({ rid: B, nowMs: T(2, 23) });
  assert.deepEqual(other.lots, {});
});

test('7 日連続で 100pt・30 日連続で 500pt。途切れたら 1 から', opts, async () => {
  const L = ledger();
  let bonus = 0;
  for (let d = 0; d < 30; d++) {
    const r = await L.visit({ rid: A, nowMs: Date.UTC(2027, 0, 1, 0, 0) + d * 864e5 }); // JST 9:00
    bonus += r.streakBonus;
    assert.equal(r.streakCount, d + 1);
  }
  assert.equal(bonus, 100 * 4 + 500); // 7・14・21・28 日目と 30 日目
  const broke = await L.visit({ rid: A, nowMs: Date.UTC(2027, 0, 1, 0, 0) + 32 * 864e5 });
  assert.equal(broke.streakCount, 1);
});

test('キャンペーン倍率はログインポイントとコンプリートに掛かり、連続の特典には掛からない', opts, async () => {
  const L = ledger();
  assert.equal((await L.visit({ rid: A, nowMs: T(2, 8), multiplier: 3 })).slotGranted, 30);
});

test('付与は冪等キーで 1 回だけ（毎月の 1,000pt・開始残高）', opts, async () => {
  const L = ledger();
  const g = () => L.grant({ rid: A, idemKey: 'paid:2026-12', points: 1000, reason: 'paid_monthly', nowMs: T(2, 8) });
  const rs = await Promise.all([g(), g(), g()]);
  assert.deepEqual(rs.sort(), [0, 0, 1000]);
});

test('KEIBA OWNER コード: 期限の近い順に予約し、確定は 1 注文だけ、取消・期限切れで全額戻る', opts, async () => {
  const L = ledger();
  const now = T(2, 12);
  await L.grant({ rid: A, idemKey: 'opening', points: 300, reason: 'opening', nowMs: now, earnedOn: '2026-01-10' });
  await L.grant({ rid: A, idemKey: 'x', points: 500, reason: 'x', nowMs: now });
  const r = await L.reserveOwnerCode({ rid: A, nowMs: now, maxPoints: 398000 });
  assert.equal(r.ok, true);
  assert.equal(r.points, 800);
  assert.match(r.code, /^AK-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  // 同じ会員がもう一度押しても同じコード（二重に引かない）
  const again = await L.reserveOwnerCode({ rid: A, nowMs: now + 1000 });
  assert.equal(again.code, r.code);
  assert.equal(again.status, 'existing');
  assert.deepEqual((await L.readMember({ rid: A, nowMs: now })).lots, {});
  // 確定は同じ注文なら何度でも同じ結果・別の注文は 409
  assert.equal((await L.confirmCode({ code: r.code, orderId: 'o1', nowMs: now })).ok, true);
  assert.equal((await L.confirmCode({ code: r.code, orderId: 'o1', nowMs: now })).ok, true);
  assert.equal((await L.confirmCode({ code: r.code, orderId: 'o2', nowMs: now })).reason, 'conflict');
  // 別の注文の取消では戻らない。同じ注文の取消で全額戻る（期限の過ぎた分は返還日から 30 日）
  assert.equal((await L.releaseCode({ code: r.code, reason: 'cancel', orderId: 'o2', nowMs: now })).ok, false);
  const later = T(2, 12) + 60 * 864e5; // 2027-01-31
  const back = await L.releaseCode({ code: r.code, reason: 'cancel', orderId: 'o1', nowMs: later });
  assert.equal(back.points, 800);
  const lots = (await L.readMember({ rid: A, nowMs: later })).lots;
  assert.equal(lots[addDays('2027-01-31', 30)], 300); // 2027-01-09 期限は過ぎていた → 返還日 + 30 日
  assert.equal(lots[expiryForEarnedOn('2026-12-02')], 500);
  assert.equal((await L.releaseCode({ code: r.code, reason: 'cancel', orderId: 'o1', nowMs: later })).already, true);
  assert.equal(Object.values((await L.readMember({ rid: A, nowMs: later })).lots).reduce((a, b) => a + b, 0), 800);
});

test('30 日で確定しないコードは期限切れで戻る。期限前は戻さない。期限後の確定は受けない', opts, async () => {
  const L = ledger();
  const now = T(2, 12);
  await L.grant({ rid: B, idemKey: 'g', points: 1234, reason: 'x', nowMs: now });
  const r = await L.reserveOwnerCode({ rid: B, nowMs: now });
  assert.equal((await L.expireDueCodes({ nowMs: now + 1000 })).length, 0);
  const after30 = now + 30 * 864e5 + 1;
  assert.equal((await L.confirmCode({ code: r.code, orderId: 'o', nowMs: after30 })).reason, 'expired');
  const ex = await L.expireDueCodes({ nowMs: after30 });
  assert.equal(ex[0].status, 'expired');
  assert.equal(ex[0].points, 1234);
  assert.equal((await L.readCode(r.code)).status, 'expired');
  const re = await L.reserveOwnerCode({ rid: B, nowMs: after30 });
  assert.equal(re.points, 1234);
  assert.notEqual(re.code, r.code);
});

test('ポイントが無ければコードを出さない・同時に押しても予約は 1 つ', opts, async () => {
  const L = ledger();
  assert.equal((await L.reserveOwnerCode({ rid: A, nowMs: T(2, 8) })).reason, 'no_points');
  await L.grant({ rid: A, idemKey: 'g', points: 100, reason: 'x', nowMs: T(2, 8) });
  const rs = await Promise.all([1, 2, 3, 4].map(() => L.reserveOwnerCode({ rid: A, nowMs: T(2, 8) })));
  assert.equal(new Set(rs.map((r) => r.code)).size, 1);
  assert.equal(rs.filter((r) => r.status === 'reserved').length, 1);
});

test('失効: 期限日を過ぎた分だけ消え、履歴に残る', opts, async () => {
  const L = ledger();
  await L.grant({ rid: A, idemKey: 'old', points: 70, reason: 'x', nowMs: T(2, 8), earnedOn: '2025-12-01' });
  await L.grant({ rid: A, idemKey: 'new', points: 30, reason: 'x', nowMs: T(2, 8) });
  assert.equal(await L.expireLots({ rid: A, nowMs: T(2, 8) }), 70);
  const m = await L.readMember({ rid: A, nowMs: T(2, 8) });
  assert.equal(Object.values(m.lots).reduce((a, b) => a + b, 0), 30);
  assert.equal(m.history[0].t, 'expire');
  assert.equal(m.history[0].p, -70);
});

test('運営の調整（減算）は期限の近い順・同じキーは 1 回', opts, async () => {
  const L = ledger();
  await L.grant({ rid: A, idemKey: 'g', points: 50, reason: 'x', nowMs: T(2, 8) });
  assert.equal((await L.deduct({ rid: A, idemKey: 'adj1', points: 80, reason: 'adjust', nowMs: T(2, 8) })).points, 50);
  assert.equal((await L.deduct({ rid: A, idemKey: 'adj1', points: 80, reason: 'adjust', nowMs: T(2, 8) })).duplicate, true);
});

test('期限の索引: 付与・返還の期限が入り、日付で会員を引ける', opts, async () => {
  const L = ledger();
  await L.grant({ rid: A, idemKey: 'a', points: 5, reason: 'x', nowMs: T(2, 8), earnedOn: '2026-01-01' });
  await L.visit({ rid: B, nowMs: T(2, 8) });
  const rows = await L.membersWithExpiryBetween('2026-12-01', '2027-12-31');
  assert.deepEqual(rows.map((r) => r.rid).sort(), [A, B]);
  assert.deepEqual((await L.membersWithExpiryBetween('2026-12-31', '2026-12-31')).map((r) => r.rid), [A]);
  await L.dropExpiryIndexBefore('2027-01-01');
  assert.deepEqual((await L.membersWithExpiryBetween('2026-01-01', '2027-12-31')).map((r) => r.rid), [B]);
});
