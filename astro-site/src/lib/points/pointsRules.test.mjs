import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  slotOf, jstDateKey, expiryForEarnedOn, nextStreak, streakBonuses, usableBalance, expiringSoon, ownerDiscount,
  generateOwnerCode, normalizeOwnerCode, LOGIN_POINTS, DAILY_MAX_BASE, OWNER_BUYOUT_PRICE_YEN, POINT_YEN,
} from './pointsRules.js';
import { validateCampaign, loginMultiplier, visitBonuses, campaignsForMember } from './pointsCampaigns.js';

const jst = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);

test('MK 12-02 の数値を固定する', () => {
  assert.equal(POINT_YEN, 1);
  assert.equal(OWNER_BUYOUT_PRICE_YEN, 398000);
  assert.deepEqual({ ...LOGIN_POINTS }, { slot: 10, complete: 10, streak7: 100, streak30: 500, paidMonthly: 1000 });
  assert.equal(DAILY_MAX_BASE, 40);
});

test('時間帯の境（JST）: 朝 0:00〜10:59・昼 11:00〜15:59・夜 16:00〜23:59', () => {
  assert.equal(slotOf(jst(2026, 12, 2, 0, 0)), 'am');
  assert.equal(slotOf(jst(2026, 12, 2, 10, 59)), 'am');
  assert.equal(slotOf(jst(2026, 12, 2, 11, 0)), 'noon');
  assert.equal(slotOf(jst(2026, 12, 2, 15, 59)), 'noon');
  assert.equal(slotOf(jst(2026, 12, 2, 16, 0)), 'pm');
  assert.equal(slotOf(jst(2026, 12, 2, 23, 59)), 'pm');
  assert.equal(jstDateKey(jst(2026, 12, 2, 0, 0)), '2026-12-02'); // UTC では前日
});

test('有効期限は獲得日から 365 日（期限日まで使える）', () => {
  assert.equal(expiryForEarnedOn('2026-12-02'), '2027-12-01');
  assert.equal(usableBalance({ '2026-12-01': 5, '2026-12-02': 7, '2027-01-01': 3 }, '2026-12-02'), 10);
  assert.deepEqual(expiringSoon({ '2026-12-20': 5, '2027-06-01': 9 }, '2026-12-02', 30), { points: 5, nearest: '2026-12-20' });
});

test('連続: 前日に受け取っていれば +1、空けば 1 から。7 の倍数で 100・30 の倍数で 500', () => {
  assert.equal(nextStreak({ lastDateKey: '2026-12-01', count: 6 }, '2026-12-02'), 7);
  assert.equal(nextStreak({ lastDateKey: '2026-11-30', count: 6 }, '2026-12-02'), 1);
  assert.equal(nextStreak({ lastDateKey: '2026-12-02', count: 6 }, '2026-12-02'), 6);
  assert.deepEqual(streakBonuses(7).map((b) => b.points), [100]);
  assert.deepEqual(streakBonuses(30).map((b) => b.points), [500]);
  assert.deepEqual(streakBonuses(210).map((b) => b.points), [100, 500]);
  assert.deepEqual(streakBonuses(8), []);
});

test('KEIBA OWNER の割引: 1pt＝1円・上限は買い切り価格', () => {
  assert.deepEqual(ownerDiscount(12345), { points: 12345, discountYen: 12345, priceAfterYen: 385655, priceYen: 398000 });
  assert.equal(ownerDiscount(500000).priceAfterYen, 0);
  assert.equal(ownerDiscount(-3).points, 0);
});

test('コードは AK-XXXX-XXXX（0/O/1/I を使わない）', () => {
  const c = generateOwnerCode('AK', () => Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 31]));
  assert.match(c, /^AK-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.doesNotMatch(c.slice(3), /[01OI]/);
  assert.equal(normalizeOwnerCode(' ak-abcd-efgh '), 'AK-ABCD-EFGH');
  assert.equal(normalizeOwnerCode('AK-ABC0-EFGH'), null);
  assert.equal(normalizeOwnerCode('KI-ABCD-EFGH'), 'KI-ABCD-EFGH');
});

test('キャンペーン: 倍率は重ねず大きい方・対象で絞る・期間外は効かない', () => {
  const mk = (o) => validateCampaign({ name: 'x', startDate: '2026-12-28', endDate: '2027-01-04', ...o, id: 'c-' + o.id }).campaign;
  const list = [
    mk({ id: 'a', kind: 'login_multiplier', multiplier: 2, target: 'all' }),
    mk({ id: 'b', kind: 'login_multiplier', multiplier: 3, target: 'paid' }),
    mk({ id: 'c', kind: 'visit_bonus', points: 300, target: 'free' }),
    mk({ id: 'd', kind: 'visit_bonus', points: 1000, target: 'new_paid' }),
    mk({ id: 'e', kind: 'visit_bonus', points: 500, target: 'dormant', dormantDays: 60 }),
  ];
  assert.equal(loginMultiplier(list, '2026-12-30', { memberType: 'paid' }), 3);
  assert.equal(loginMultiplier(list, '2026-12-30', { memberType: 'free' }), 2);
  assert.equal(loginMultiplier(list, '2027-01-05', { memberType: 'paid' }), 1);
  assert.deepEqual(visitBonuses(list, '2026-12-30', { memberType: 'free' }).map((c) => c.id), ['c-c']);
  assert.deepEqual(visitBonuses(list, '2026-12-30', { memberType: 'free', dormantEligible: true }).map((c) => c.id), ['c-c', 'c-e']);
  assert.deepEqual(visitBonuses(list, '2026-12-30', { memberType: 'paid' }).map((c) => c.id), []); // new_paid は定期処理が付与
  assert.ok(campaignsForMember(list, '2026-12-30', { memberType: 'free' }).some((c) => c.id === 'c-d')); // 無料会員に有料登録キャンペーンを見せる
});

test('キャンペーンの入力検証', () => {
  assert.equal(validateCampaign({ id: 'x', name: '', kind: 'nope' }).ok, false);
  assert.equal(validateCampaign({ id: 'nenmatsu-2026', name: '年末年始', kind: 'login_multiplier', multiplier: 2,
    target: 'all', startDate: '2026-12-28', endDate: '2027-01-04', announcement: '年末年始はログインポイント2倍' }).ok, true);
  assert.equal(validateCampaign({ id: 'bad-range', name: 'x', kind: 'visit_bonus', points: 10, startDate: '2026-12-05', endDate: '2026-12-01' }).ok, false);
});
