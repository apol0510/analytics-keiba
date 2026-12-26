/**
 * paddleClosedAccount.mjs — 閉鎖した Paddle アカウントの確定記録（売上・4 指標の集計用・read-only）
 *
 * 2026-12-23 14:58 UTC に Paddle が TIROL DATA LABO のアカウントを閉鎖し、取引一覧の API は全て 404 になった（MKD-0204）。
 * 閉鎖後に新しい取引は起きないので、閉鎖までの取引をここに確定値として残し、API が読めないときに使う。
 * これが無いと、支払い済みの会員 3 人と 12 月の売上が集計から消え、「有料会員 3 → 1」のような誤った減少になる（KAO 2e750d92）。
 *
 * 根拠: 11 月 2 件 ¥6,960 = revenue-2026-11-01.json の確定値／12 月の更新 2 件 ¥7,960 = 12-23 09:44 JST の速報（commit 30b54307）
 *       ／12-23 の Light 1 件 ¥4,980 = 会員台帳の PaidAt・商品の料金。返金は閉鎖前の最後の集計まで 0 件。
 * accessUntil = 会員台帳の有効期限（支払い済み期間 + 猶予 2 日）の 0:00 JST。
 *   PayPal へ移る会員の最初の請求はこの時刻に始まる（paypalSubscriptionCore.deferredStartFor・MKD-0212）ので、同じ契約の続きとして数えられる。
 *
 * 🔴 この repo は公開。会員 ID・購読 ID・取引 ID・メールは書かない（日時と金額だけ）。
 */
export const PADDLE_CLOSED_AT_MS = Date.parse('2026-12-23T14:58:00Z');

export const PADDLE_CLOSED_LEDGER = Object.freeze([
  // Premium 月額（中央）
  { monthlyJpy: 2980, payments: [{ at: '2026-11-15T05:57:50+09:00', jpy: 2980 }, { at: '2026-12-15T05:57:50+09:00', jpy: 2980 }], accessUntil: '2027-01-17T00:00:00+09:00' },
  // Premium 月額（初回は特別価格・更新は通常料金）
  { monthlyJpy: 4980, payments: [{ at: '2026-11-19T21:21:03+09:00', jpy: 3980 }, { at: '2026-12-19T21:21:03+09:00', jpy: 4980 }], accessUntil: '2027-01-21T00:00:00+09:00' },
  // Light 月額
  { monthlyJpy: 4980, payments: [{ at: '2026-12-23T14:42:15+09:00', jpy: 4980 }], accessUntil: '2027-01-25T00:00:00+09:00' },
]);

export const isPaddleClosed = (nowMs) => nowMs >= PADDLE_CLOSED_AT_MS;

export const PADDLE_CLOSED_NOTE = 'Paddle: 2026-12-23 のアカウント閉鎖までの確定記録から計上（閉鎖後の返金は含まない）';

/** 期間内の売上（summarizePaddle と同じ形） */
export function closedPaddleMonth(period, ledger = PADDLE_CLOSED_LEDGER) {
  const paid = ledger.flatMap((s) => s.payments).filter((p) => {
    const t = Date.parse(p.at);
    return t >= period.startMs && t < period.untilMs;
  });
  return { gross: paid.reduce((a, p) => a + p.jpy, 0), refunds: 0, payments: paid.length, note: PADDLE_CLOSED_NOTE };
}

/** 4 指標の共通の購読（subscriptionMetrics の正規化と同じ形）。最後の期間は accessUntil まで */
export function closedPaddleSubscriptions(ledger = PADDLE_CLOSED_LEDGER) {
  return ledger.map((s, i) => {
    const starts = s.payments.map((p) => Date.parse(p.at));
    return {
      provider: 'paddle', ref: `closed-${i + 1}`, member: null, firstPaidMs: starts[0], monthlyJpy: s.monthlyJpy,
      periods: starts.map((startMs, k) => ({ startMs, endMs: starts[k + 1] ?? Date.parse(s.accessUntil) })),
    };
  });
}

/**
 * PayPal へ移った会員を 1 つの契約にまとめる（解約 1・新規 1 と数えない）。
 * 目印は「閉鎖した Paddle の契約の accessUntil ちょうどに始まる PayPal の購読」。まとめた契約は PayPal のものとして数える。
 */
export function joinMovedToPaypal(closed, subs) {
  const rest = [...subs];
  const joined = closed.map((c) => {
    const end = c.periods[c.periods.length - 1].endMs;
    const i = rest.findIndex((s) => s.provider === 'paypal' && s.firstPaidMs === end);
    if (i < 0) return c;
    const [moved] = rest.splice(i, 1);
    return { ...moved, firstPaidMs: c.firstPaidMs, periods: [...c.periods, ...moved.periods] };
  });
  return [...rest, ...joined];
}
