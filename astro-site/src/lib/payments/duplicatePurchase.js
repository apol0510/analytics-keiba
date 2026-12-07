/**
 * duplicatePurchase.js — 「すでにお持ちの商品を、もう一度お申し込みしていないか」の単一源
 * （純粋関数・I/O なし）
 *
 * ## なぜ要るか（2026-08-25）
 *
 * 三連複は買い切りの**追加権**で、Airtable では `プラン` ではなく
 * 別フィールド `LifetimeSanrenpuku` が持つ。そのため購入後も `プラン` は `'Premium'` のまま。
 * 画面の出し分けがプラン名だけを見ていると、**買った当日でも
 * 「三連複 買い切り 10,000円OFF」の案内が出続ける**（実在の会員で発生）。
 *
 * 案内の側は直したが、それだけでは
 *   - 端末に残った古い契約情報
 *   - 古いタブ・ブックマーク・戻るボタン
 * から申込が飛ぶ経路が残る。**お金が動く側で止める**のが最後の砦。
 *
 * ⚠️ 判定材料は `resolveEntitlements()` の戻り値だけ。画面からの申告は見ない。
 * ⚠️ 権利を確認できないときは**止めない**（fail open）。
 *    ここで止めすぎると、本当に買いたい方の申込を落とす。
 *    二重課金は入金確認（人の目）で気づけるが、買えないことには誰も気づけない。
 */

/** 断る理由（呼び出し側はそのまま返す） */
export const DUPLICATE_PURCHASE = Object.freeze({
  SANRENPUKU_OWNED: 'sanrenpuku_already_owned',
  HIGHER_PLAN_ACTIVE: 'higher_plan_active',
});

const MESSAGE = Object.freeze({
  [DUPLICATE_PURCHASE.SANRENPUKU_OWNED]:
    '三連複プランはすでにお持ちです。マイページからご覧いただけます。'
    + 'ご不明な点がございましたら、お問い合わせください。',
  [DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE]:
    'すでに上位のプランをご利用中です。マイページからご覧いただけます。'
    + 'ご不明な点がございましたら、お問い合わせください。',
});

/**
 * @param {{ planName?: string, planType?: string, entitlements?: object, currentPlanType?: string|null }} input
 *   `planName` / `planType` は申込 Function の語彙（`RequestedPlan` / `RequestedPlanType`）。
 *   `currentPlanType` は会員レコードの今の `PlanType`（買い切りの判定に使う）
 * @returns {{ blocked: boolean, reason: string, message: string }}
 */
export function resolveDuplicatePurchase({ planName, planType, entitlements, currentPlanType = null } = {}) {
  const ok = { blocked: false, reason: '', message: '' };
  const e = entitlements || {};
  const name = String(planName || '').trim().toLowerCase();
  // 有料の Premium 買い切り（PlanType=Lifetime）の会員が Premium を申し込んだ: 入金確認で買い切りが
  // 月額・年払いに変わり、期限が縮む（2026-12-07 確認用サイト）。もう一度の買い切りも二重購入になる。
  if (name === 'premium' && String(currentPlanType || '').trim().toLowerCase() === 'lifetime'
      && (e.paidPremiumActive === true || e.paidPremiumVenueActive === true)) {
    return {
      blocked: true,
      reason: DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE,
      message: MESSAGE[DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE],
    };
  }

  // 有効な有料 Premium（両会場・会場限定とも）の会員が Light を申し込んだ: 入金確認で Light に下がり、
  // 期限も延びない（2026-12-07）。上位プランの更新・乗り換えではないので受け付けない。
  // ⚠️ 無料特典の Premium は有料契約ではないので止めない（Light の購入で特典は消えない）。
  if (name === 'light') {
    if (e.paidPremiumActive !== true && e.paidPremiumVenueActive !== true) return ok;
    return {
      blocked: true,
      reason: DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE,
      message: MESSAGE[DUPLICATE_PURCHASE.HIGHER_PLAN_ACTIVE],
    };
  }

  // 三連複の申込だけを見る（他の商品は更新・乗り換えがあるので止めない）
  if (name !== 'premium sanrenpuku') return ok;
  // ⚠️ true と**確認できたときだけ**止める（未確認・undefined では止めない）
  if (e.canViewSanrenpuku !== true) return ok;

  return {
    blocked: true,
    reason: DUPLICATE_PURCHASE.SANRENPUKU_OWNED,
    message: MESSAGE[DUPLICATE_PURCHASE.SANRENPUKU_OWNED],
  };
}
