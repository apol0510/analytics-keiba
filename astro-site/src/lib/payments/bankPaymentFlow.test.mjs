import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addMonthsJst,
  addOneYearJst,
  buildApplicationFields,
  buildConfirmationFields,
  computeExpiration,
  isActiveStatus,
  LIFETIME_EXPIRATION,
  renewalBaseDate,
} from './bankPaymentFlow.js';

const PREMIUM_ANNUAL = { planName: 'Premium', planType: 'Annual', amount: 44820 };

// ─── 申込時: 有料権限を付与しない ───────────────────────────────

test('active Light 会員が振込報告しても即 Premium にならない', () => {
  const f = buildApplicationFields({
    currentStatus: 'active',
    fullName: '山田 太郎',
    ...PREMIUM_ANNUAL,
  });

  // プラン / PlanType / 有効期限 / Status を一切書かない = Light active のまま維持
  for (const forbidden of ['プラン', 'PlanType', '有効期限', 'Status']) {
    assert.equal(forbidden in f, false, `申込時に ${forbidden} を書いてはいけない`);
  }
  assert.equal(f.RequestedPlan, 'Premium');
  assert.equal(f.RequestedPlanType, 'Annual');
  assert.equal(f.RequestedAmount, 44820);
  assert.equal(f.PaymentConfirmed, false);
});

test('新規ユーザーが振込報告しても即 active にならない', () => {
  const f = buildApplicationFields({
    currentStatus: null,
    fullName: '新規 太郎',
    email: 'new@example.com',
    isNewRecord: true,
    ...PREMIUM_ANNUAL,
  });

  assert.equal(f.Status, 'pending');
  assert.notEqual(f.Status, 'active');
  assert.equal(f.Email, 'new@example.com');
  for (const forbidden of ['プラン', 'PlanType', '有効期限']) {
    assert.equal(forbidden in f, false, `申込時に ${forbidden} を書いてはいけない`);
  }
});

test('無料 / 期限切れ / 退会済みの既存ユーザーは pending になる（active にはしない）', () => {
  for (const status of ['', null, 'expired', 'cancelled', 'withdrawn', 'suspended']) {
    const f = buildApplicationFields({ currentStatus: status, fullName: 'X', ...PREMIUM_ANNUAL });
    assert.equal(f.Status, 'pending', `status=${status}`);
  }
});

test('申込時に退会フラグをリセットしない（未入金で退会申請が消えない）', () => {
  const f = buildApplicationFields({ currentStatus: 'active', fullName: 'X', ...PREMIUM_ANNUAL });
  assert.equal('WithdrawalRequested' in f, false);
});

test('金額が数値でなければ RequestedAmount を書かない', () => {
  const f = buildApplicationFields({
    currentStatus: 'active', fullName: 'X', planName: 'Premium', planType: 'Annual', amount: null,
  });
  assert.equal('RequestedAmount' in f, false);
});

// ─── 入金確認時: そのときだけ昇格する ───────────────────────────

test('入金確認時だけ Premium / Annual / active / 有効期限1年後になる', () => {
  const confirmedAt = new Date('2026-07-10T05:00:00Z'); // JST 14:00
  const r = buildConfirmationFields({
    requestedPlan: 'Premium',
    requestedPlanType: 'Annual',
    confirmedAt,
  });

  assert.notEqual(r, null);
  assert.equal(r.fields['プラン'], 'Premium');
  assert.equal(r.fields['PlanType'], 'Annual');
  assert.equal(r.fields['Status'], 'active');
  assert.equal(r.fields['有効期限'], '2027-07-10');
  assert.equal(r.expiration, '2027-07-10');
  assert.equal(r.fields['PaymentEmailSent'], true); // 既存 Automation の二重送信ガード
  assert.equal(r.fields['WithdrawalRequested'], false);
});

test('有効期限は入金確認日（JST）基準の1年後', () => {
  // JST 00:30（= UTC 前日 15:30）。UTC 基準だと前日になってしまうケース
  const jstEarlyMorning = new Date('2026-07-09T15:30:00Z');
  const r = buildConfirmationFields({
    requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt: jstEarlyMorning,
  });
  assert.equal(r.fields['有効期限'], '2027-07-10', 'JST の暦日 7/10 を基準にすること');

  // 参考: 既存実装の UTC 基準だと 1 日ズレる
  const utcBased = new Date(jstEarlyMorning);
  utcBased.setFullYear(utcBased.getFullYear() + 1);
  assert.equal(utcBased.toISOString().split('T')[0], '2027-07-09');
});

test('承認時に Requested* をクリアし、二重実行で有効期限が再延長されない', () => {
  const first = buildConfirmationFields({
    requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt: new Date('2026-07-10T05:00:00Z'),
  });
  assert.equal(first.fields['RequestedPlan'], '');
  assert.equal(first.fields['RequestedPlanType'], '');
  assert.equal(first.fields['RequestedAmount'], null);
  // PaymentConfirmed は承認済みの痕跡として残す（Automation の再発火も起きない）
  assert.equal('PaymentConfirmed' in first.fields, false);

  // クリア後にもう一度 PaymentConfirmed を押しても昇格処理は走らない
  const second = buildConfirmationFields({
    requestedPlan: first.fields['RequestedPlan'],
    requestedPlanType: first.fields['RequestedPlanType'],
    confirmedAt: new Date('2027-01-01T05:00:00Z'),
  });
  assert.equal(second, null, '二重実行で有効期限が再延長されてはいけない');
});

test('申込内容が無い / PlanType 不明なら昇格しない（fail closed）', () => {
  const at = new Date('2026-07-10T05:00:00Z');
  assert.equal(buildConfirmationFields({ requestedPlan: '', requestedPlanType: 'Annual', confirmedAt: at }), null);
  assert.equal(buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: '', confirmedAt: at }), null);
  assert.equal(buildConfirmationFields({ requestedPlan: null, requestedPlanType: null, confirmedAt: at }), null);
  assert.equal(buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Weekly', confirmedAt: at }), null);
});

// ─── 有効期限の計算 ─────────────────────────────────────────

test('computeExpiration: PlanType ごとの有効期限', () => {
  const at = new Date('2026-07-10T05:00:00Z');
  assert.equal(computeExpiration('Annual', at), '2027-07-10');
  assert.equal(computeExpiration('Monthly', at), '2026-08-10');
  assert.equal(computeExpiration('Lifetime', at), LIFETIME_EXPIRATION);
  assert.equal(computeExpiration('annual', at), '2027-07-10'); // 大小文字非依存
  assert.equal(computeExpiration('unknown', at), null);
  assert.equal(computeExpiration(null, at), null);
});

test('addOneYearJst: 閏日 2/29 は 2/28 に丸める（3/1 へ繰り上げない）', () => {
  assert.equal(addOneYearJst(new Date('2028-02-29T05:00:00Z')), '2029-02-28');

  // 参考: setFullYear は 3/1 に繰り上がる
  const naive = new Date('2028-02-29T05:00:00Z');
  naive.setFullYear(naive.getFullYear() + 1);
  assert.equal(naive.toISOString().split('T')[0], '2029-03-01');
});

test('addMonthsJst: 月末の繰り上がりを丸める / 年跨ぎ', () => {
  assert.equal(addMonthsJst(new Date('2026-01-31T05:00:00Z'), 1), '2026-02-28');
  assert.equal(addMonthsJst(new Date('2026-12-15T05:00:00Z'), 1), '2027-01-15');
  assert.equal(addMonthsJst(new Date('2026-12-31T15:30:00Z'), 12), '2028-01-01'); // JST で 2027-01-01
});

test('isActiveStatus: 大小文字・空白に依存しない', () => {
  assert.equal(isActiveStatus('active'), true);
  assert.equal(isActiveStatus(' Active '), true);
  assert.equal(isActiveStatus('pending'), false);
  assert.equal(isActiveStatus(null), false);
});

// ─── 乗り換えキャンペーンとの整合 ────────────────────────────

test('Premium Annual - Campaign も planName=Premium / planType=Annual として扱われる', () => {
  // bank-transfer-application.js の正規化結果を入力として受け取る
  const productName = 'Premium Annual - Campaign (¥44,820/年)';
  const fullPlanName = productName.replace(/\s*\(.*\)$/, '').trim();
  const planType = fullPlanName.includes('Annual') ? 'Annual' : 'Monthly';
  const planName = fullPlanName
    .replace(/\s*\(Standard Upgrade\)/, '')
    .replace(/\s*-\s*Campaign/, '')
    .replace(/\s+(Lifetime|Annual|Monthly|買い切り|年払い|30日)$/, '')
    .trim();

  const applied = buildApplicationFields({
    currentStatus: 'active', fullName: 'Light 会員', planName, planType, amount: 44820,
  });
  assert.equal(applied.RequestedPlan, 'Premium');
  assert.equal(applied.RequestedPlanType, 'Annual');
  assert.equal(applied.RequestedAmount, 44820);

  const confirmed = buildConfirmationFields({
    requestedPlan: applied.RequestedPlan,
    requestedPlanType: applied.RequestedPlanType,
    confirmedAt: new Date('2026-07-10T05:00:00Z'),
  });
  assert.equal(confirmed.fields['プラン'], 'Premium');
  assert.equal(confirmed.fields['PlanType'], 'Annual');
  assert.equal(confirmed.fields['有効期限'], '2027-07-10');
});

// ─── 三連複（買い切り永久権）の入金確認: フラグのみ付与・会員ランク不変・メール不変 ─────

test('三連複購入の確認: LifetimeSanrenpuku=true のみ付与し 会員ランク/契約/メール状態を変更しない', () => {
  const r = buildConfirmationFields({
    requestedPlan: 'Premium Sanrenpuku',
    requestedPlanType: 'Lifetime',
    confirmedAt: new Date('2026-07-18T00:00:00Z'),
  });
  assert.ok(r, '確認フィールドが返る');
  assert.equal(r.sanrenpuku, true);
  assert.equal(r.fields['LifetimeSanrenpuku'], true);
  // 会員ランク・契約情報・**メール状態**は不変（キー自体を書かない）
  for (const forbidden of ['プラン', 'PlanType', '有効期限', 'PaidAt', 'Status', 'WithdrawalRequested',
                           'PaymentEmailSent', 'PaymentEmailStatus']) {
    assert.ok(!(forbidden in r.fields), `三連複付与時に ${forbidden} を書いてはいけない`);
  }
  // 冪等性: 申込内容はクリア
  assert.equal(r.fields['RequestedPlan'], '');
  assert.equal(r.fields['RequestedPlanType'], '');
  assert.equal(r.fields['RequestedAmount'], null);
  // 書くのは LifetimeSanrenpuku + Requested* クリアの計4キーだけ（メール系は含まない）
  assert.deepEqual(
    Object.keys(r.fields).sort(),
    ['LifetimeSanrenpuku', 'RequestedAmount', 'RequestedPlan', 'RequestedPlanType'].sort(),
  );
});

test('三連複: PaymentEmailSent を絶対に書かない（メール未送信で true にしない）', () => {
  const r = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku', requestedPlanType: 'Lifetime', confirmedAt: new Date() });
  assert.ok(!('PaymentEmailSent' in r.fields));
});

test('三連複: RequestedPlanType が空でも付与できる（Premium本体のPlanTypeを変えない＝planType非依存）', () => {
  const r = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku', requestedPlanType: '', confirmedAt: new Date() });
  assert.ok(r, 'planType 無しでも三連複は付与される');
  assert.equal(r.fields['LifetimeSanrenpuku'], true);
});

test('三連複: 旧 Premium Combo は互換で同扱い（exact canonical 一致）', () => {
  const r = buildConfirmationFields({ requestedPlan: 'Premium Combo', requestedPlanType: 'Lifetime', confirmedAt: new Date() });
  assert.equal(r.fields['LifetimeSanrenpuku'], true);
  assert.ok(!('プラン' in r.fields));
});

test('通常の Premium 購入は従来どおり プラン/有効期限 を書く（三連複分岐に誤って入らない）', () => {
  const r = buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt: new Date('2026-07-18T00:00:00Z') });
  assert.equal(r.fields['プラン'], 'Premium');
  assert.equal(r.fields['Status'], 'active');
  assert.ok(r.fields['有効期限']);
  assert.ok(!('LifetimeSanrenpuku' in r.fields), '通常購入で三連複フラグを立ててはいけない');
});

test('不明プランは fail closed（会員ランクを推測で書かない）', () => {
  assert.equal(buildConfirmationFields({ requestedPlan: 'GarbagePlanXYZ', requestedPlanType: 'Annual', confirmedAt: new Date() }), null);
});

test('通常購入で PlanType 欠落は fail closed（従来契約を維持）', () => {
  assert.equal(buildConfirmationFields({ requestedPlan: 'Premium', requestedPlanType: '', confirmedAt: new Date() }), null);
});

// 申込フォームの契約: 三連複申込は RequestedPlan='Premium Sanrenpuku'（Lifetime 付き planType）を書く
test('申込: 三連複の buildApplicationFields は RequestedPlan/RequestedPlanType を残す', () => {
  const f = buildApplicationFields({ currentStatus: 'active', fullName: '氏名', planName: 'Premium Sanrenpuku', planType: 'Lifetime', amount: 78000 });
  assert.equal(f['RequestedPlan'], 'Premium Sanrenpuku');
  assert.equal(f['RequestedPlanType'], 'Lifetime');
});

// 実 CTA ラベル 'Premium Sanrenpuku Lifetime' が confirm に届いても正しく処理する（堅牢化）
test('三連複: RequestedPlan="Premium Sanrenpuku Lifetime" でも フラグのみ付与・会員ランク/メール不変', () => {
  const r = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku Lifetime', requestedPlanType: 'Lifetime', confirmedAt: new Date() });
  assert.ok(r);
  assert.equal(r.fields['LifetimeSanrenpuku'], true);
  for (const forbidden of ['プラン', 'PlanType', '有効期限', 'PaidAt', 'Status', 'PaymentEmailSent']) {
    assert.ok(!(forbidden in r.fields), `${forbidden} を書いてはいけない`);
  }
});

test('銀行振込の Light / Premium 承認は VenueAccess を空（=両会場）に戻す（Stripe 会場限定からの移行・2026-10-02）', () => {
  const at = new Date('2026-10-02T03:00:00Z');
  for (const [plan, type] of [['Premium', 'Annual'], ['Premium', 'Lifetime'], ['Light', 'Monthly']]) {
    const r = buildConfirmationFields({ requestedPlan: plan, requestedPlanType: type, confirmedAt: at });
    assert.equal(r.fields.VenueAccess, '', `${plan}/${type}`);
  }
  // 三連複（追加の買い切り権）は会場を触らない
  const s = buildConfirmationFields({ requestedPlan: 'Premium Sanrenpuku', requestedPlanType: 'Lifetime', confirmedAt: at });
  assert.equal('VenueAccess' in s.fields, false);
});

// ─── 更新時の残日数の繰り越し（/pricing「再度お振込みいただくことで延長できます」）───

const CONFIRMED_JST_1205 = new Date('2026-12-05T03:00:00Z'); // JST 12:00

test('年払いの期限前更新: 現在の有効期限から 1 年延長する（残日数を失わない）', () => {
  const r = buildConfirmationFields({
    requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt: CONFIRMED_JST_1205,
    current: { status: 'active', plan: 'Premium', expiration: '2026-12-12' },
  });
  assert.equal(r.fields['有効期限'], '2027-12-12');
  assert.equal(r.expiration, '2027-12-12');
  assert.equal(r.carriedFrom, '2026-12-12');
  // PaidAt は実際の入金確認日時のまま
  assert.equal(r.fields['PaidAt'], CONFIRMED_JST_1205.toISOString());
});

test('繰り越し: プランの表記揺れ（大小・別名）でも同じプランなら繰り越す', () => {
  const r = buildConfirmationFields({
    requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt: CONFIRMED_JST_1205,
    current: { status: ' Active ', plan: 'premium', expiration: '2027-01-31' },
  });
  assert.equal(r.fields['有効期限'], '2028-01-31');
});

test('繰り越さない: 期限切れ・当日期限・非 active・別プラン・不正な日付は入金確認日起点（従来どおり）', () => {
  const cases = [
    { status: 'active', plan: 'Premium', expiration: '2026-12-01' }, // 期限切れ
    { status: 'active', plan: 'Premium', expiration: '2026-12-05' }, // 当日（JST）
    { status: 'pending', plan: 'Premium', expiration: '2026-12-20' }, // 非 active
    { status: 'expired', plan: 'Premium', expiration: '2026-12-20' },
    { status: 'active', plan: 'Light', expiration: '2026-12-20' }, // Light → Premium の切替
    { status: 'active', plan: 'Premium', expiration: '2026-02-30' }, // 実在しない日付
    { status: 'active', plan: 'Premium', expiration: 'not-a-date' },
    { status: 'active', plan: 'Premium', expiration: null },
    null,
  ];
  for (const current of cases) {
    const r = buildConfirmationFields({
      requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt: CONFIRMED_JST_1205, current,
    });
    assert.equal(r.fields['有効期限'], '2027-12-05', JSON.stringify(current));
    assert.equal(r.carriedFrom, null, JSON.stringify(current));
  }
});

test('永久（買い切り）の有効な Premium は、期間のある Premium で上書きしない（2026-12-07・昇格しない）', () => {
  for (const requestedPlanType of ['Annual', 'Monthly']) {
    const r = buildConfirmationFields({
      requestedPlan: 'Premium', requestedPlanType, confirmedAt: CONFIRMED_JST_1205,
      current: { status: 'active', plan: 'Premium', expiration: LIFETIME_EXPIRATION },
    });
    assert.equal(r, null, requestedPlanType);
  }
});

test('繰り越し: 月払いの同プラン更新も現在の期限から 1 ヶ月（月末は丸める）', () => {
  const r = buildConfirmationFields({
    requestedPlan: 'Premium', requestedPlanType: 'Monthly', confirmedAt: CONFIRMED_JST_1205,
    current: { status: 'active', plan: 'Premium', expiration: '2027-01-31' },
  });
  assert.equal(r.fields['有効期限'], '2027-02-28');
});

test('繰り越し: Lifetime の申込は常に永久（繰り越しの影響を受けない）', () => {
  const r = buildConfirmationFields({
    requestedPlan: 'Premium', requestedPlanType: 'Lifetime', confirmedAt: CONFIRMED_JST_1205,
    current: { status: 'active', plan: 'Premium', expiration: '2027-03-01' },
  });
  assert.equal(r.fields['有効期限'], LIFETIME_EXPIRATION);
});

test('繰り越し: 入金確認が JST 早朝（UTC 前日）でも JST の暦日で比較する', () => {
  // JST 12-05 00:30 = UTC 12-04 15:30。期限 12-05 は「当日」なので繰り越さない
  const early = new Date('2026-12-04T15:30:00Z');
  const same = renewalBaseDate({
    confirmedAt: early, requestedPlan: 'Premium',
    currentStatus: 'active', currentPlan: 'Premium', currentExpiration: '2026-12-05',
  });
  assert.equal(same.carriedFrom, null);
  // 期限 12-06 は翌日なので繰り越し、起点の暦日は 12-06（JST）
  const next = renewalBaseDate({
    confirmedAt: early, requestedPlan: 'Premium',
    currentStatus: 'active', currentPlan: 'Premium', currentExpiration: '2026-12-06',
  });
  assert.equal(next.carriedFrom, '2026-12-06');
  assert.equal(addOneYearJst(next.base), '2027-12-06');
});

test('繰り越し: 二重実行しても再延長しない（承認で Requested* を空にする既存の冪等性を保つ）', () => {
  const first = buildConfirmationFields({
    requestedPlan: 'Premium', requestedPlanType: 'Annual', confirmedAt: CONFIRMED_JST_1205,
    current: { status: 'active', plan: 'Premium', expiration: '2026-12-12' },
  });
  const second = buildConfirmationFields({
    requestedPlan: first.fields['RequestedPlan'], requestedPlanType: first.fields['RequestedPlanType'],
    confirmedAt: CONFIRMED_JST_1205,
    current: { status: 'active', plan: 'Premium', expiration: first.fields['有効期限'] },
  });
  assert.equal(second, null);
});

// 2026-12-07: 定期課金（PayPal・Paddle・Stripe）の会員が銀行振込を申し込んでも、支払い方法を上書きしない
// （上書きするとマイページの解約ボタンが消え、外部の定期課金だけが続いて二重課金になる）
test('buildApplicationFields: 定期課金中の会員の PaymentMethod は上書きしない', async () => {
  const { buildApplicationFields } = await import('./bankPaymentFlow.js');
  for (const m of ['PayPal', 'paddle', 'Stripe']) {
    const f = buildApplicationFields({ currentStatus: 'active', fullName: 'x', planName: 'Premium', planType: 'Monthly', amount: 18000, currentPaymentMethod: m });
    assert.equal('PaymentMethod' in f, false, m);
    assert.equal(f.RequestedPlan, 'Premium');
  }
  for (const m of [null, 'Bank Transfer', '']) {
    const f = buildApplicationFields({ currentStatus: 'active', fullName: 'x', planName: 'Premium', planType: 'Monthly', amount: 18000, currentPaymentMethod: m });
    assert.equal(f.PaymentMethod, 'Bank Transfer', String(m));
  }
});
