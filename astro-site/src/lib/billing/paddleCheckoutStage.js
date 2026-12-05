/**
 * paddleCheckoutStage.js — Paddle の決済画面（overlay）をどこまで進んでから閉じたかの段（単一源・純粋）
 *
 * 2026-12-05（AI SALES ENGINE ase-20261204-0ba232dd・KAO 350bc962）:
 * 28 日で card_checkout_click 8 → begin_checkout 5 → purchase 1。決済画面に入った後のどこで離れたかが見えず、
 * AK の決済画面（checkout.tirol.link/pay/）は閉じるとそのページに取り残されていた（KL・HIBI は閉じたら戻る）。
 * → 閉じたら中立の戻り先（/r/paddle/cancel）経由で料金ページへ戻し、到達した段を閉じた語彙の `stage` だけで渡す。
 *   料金ページは段ごとの GA4 イベントを送り、同じプランで「お申し込みを続ける」を出す。
 *
 * - 段は Paddle.js v2 の eventCallback の ev.name から決める。個人情報（メール・カード・国）は読まない・渡さない。
 * - 一度進んだ段は戻らない（最も先の段を残す）。支払いの失敗は最も先の段として残す。
 */

/** 段の並び（後ろほど先に進んだ）*/
export const PADDLE_CHECKOUT_STAGES = Object.freeze(['form', 'customer', 'payment', 'failed']);

/** Paddle.js の ev.name → 段 */
export const PADDLE_EVENT_STAGE = Object.freeze({
  'checkout.loaded': 'form',
  'checkout.customer.created': 'customer',
  'checkout.customer.updated': 'customer',
  'checkout.payment.selected': 'payment',
  'checkout.payment.initiated': 'payment',
  'checkout.payment.failed': 'failed',
  'checkout.error': 'failed',
});

/** いまの段と受けたイベントから次の段（進まないイベント・不明なイベントは今の段のまま）*/
export function nextPaddleStage(current, eventName) {
  const cur = PADDLE_CHECKOUT_STAGES.indexOf(current);
  const stage = Object.prototype.hasOwnProperty.call(PADDLE_EVENT_STAGE, eventName) ? PADDLE_EVENT_STAGE[eventName] : null;
  if (!stage) return cur >= 0 ? current : '';
  return PADDLE_CHECKOUT_STAGES.indexOf(stage) > cur ? stage : current;
}

/** 戻り先のクエリから段を読む（閉じた語彙以外は ''）*/
export function parsePaddleStage(value) {
  const v = String(value || '');
  return PADDLE_CHECKOUT_STAGES.includes(v) ? v : '';
}

/**
 * 決済ページ（静的 HTML の inline script）に埋める eventCallback の本体。
 * `cancelBase` は閉じたときの戻り先（クエリなし）。完了したら何もしない（successUrl が戻す）。
 * 生成する JS は ES5（古い端末でも動く）・外部の値は JSON で埋める。
 */
export function paddleCloseCallbackSource(cancelBase) {
  return `(function () {
    var order = ${JSON.stringify(PADDLE_CHECKOUT_STAGES)};
    var map = ${JSON.stringify(PADDLE_EVENT_STAGE)};
    var stage = '', completed = false;
    return function (ev) {
      var n = ev && ev.name;
      if (n === 'checkout.completed') { completed = true; return; }
      if (Object.prototype.hasOwnProperty.call(map, n) && order.indexOf(map[n]) > order.indexOf(stage)) stage = map[n];
      if (n === 'checkout.closed' && !completed) location.href = ${JSON.stringify(String(cancelBase))} + '?checkout=cancelled&provider=paddle' + (stage ? '&stage=' + stage : '');
    };
  })()`;
}
