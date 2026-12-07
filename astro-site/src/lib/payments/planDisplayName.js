/**
 * お客様に見せるプラン名（料金ページと同じ日本語の名前）。
 *
 * 2026-12-07 顧客視点の最終検査（復元仕様 §8.1 例外 9）: 料金ページは「プレミアム年払い」なのに、
 * 申込の受付メール・入金確認メールには内部の識別子（`Premium Annual` / お支払い区分 `Annual`）が出ていた。
 * ⚠️ 表示だけの変換。申込・昇格・集計が読む productName / プラン / PlanType の値は変えない。
 */

/** 商品名の先頭にある内部名 → 料金ページの名前（長い方から照合する） */
const PRODUCT_PREFIXES = Object.freeze([
  ['Premium Annual - Campaign', 'プレミアム年払い'],
  ['Premium Annual', 'プレミアム年払い'],
  ['Premium Monthly', 'プレミアム月払い'],
  ['Premium Lifetime', 'プレミアム買い切り'],
]);

/** 'Premium Annual (¥49,800/年)' → 'プレミアム年払い (¥49,800/年)'。対象外の名前はそのまま返す */
export function customerProductName(productName) {
  const s = String(productName == null ? '' : productName);
  for (const [from, to] of PRODUCT_PREFIXES) {
    if (s === from || s.startsWith(from + ' ')) return to + s.slice(from.length);
  }
  return s;
}

const PLAN_TYPE_LABEL = Object.freeze({ annual: '年払い', monthly: '月払い', lifetime: '買い切り' });

/** PlanType（'Annual' 等）→ '年払い' 等。未知の値はそのまま */
export function customerPlanTypeLabel(planType) {
  const s = String(planType == null ? '' : planType);
  return PLAN_TYPE_LABEL[s.trim().toLowerCase()] || s;
}

/** Airtable のプラン（'Premium'）と PlanType（'Annual'）→ 'プレミアム年払い'。それ以外のプラン名はそのまま */
export function customerPlanName(plan, planType) {
  const p = String(plan == null ? '' : plan);
  if (p.trim().toLowerCase() !== 'premium') return p;
  const t = PLAN_TYPE_LABEL[String(planType == null ? '' : planType).trim().toLowerCase()];
  return t ? `プレミアム${t}` : 'プレミアム';
}
