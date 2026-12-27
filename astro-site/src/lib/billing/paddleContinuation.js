/**
 * paddleContinuation.js — Paddle の定期課金の会員が、同じ商品・同じ価格のまま PayPal の自動更新へ移るための商品の決め方（純粋）
 *
 * 2026-12-23 に Paddle が TIROL DATA LABO のアカウントを閉鎖した（MKD-0204）。Paddle の購読は次回から更新されない。
 * 既存会員の権利（同じ商品・同じ価格）を保つため、マイページ（本人だけ・ログイン後）に
 * 「PayPal で自動更新を続ける」を出し、共通入口 monthly-create-checkout へ**今と同じ商品**で申し込ませる。
 * 公開の料金ページには出さない（Premium 月額は公開の販売商品ではない）。価格は PayPal の既存 Plan と同じ（¥4,980 等）。
 */
import { normalizePlan } from '../auth/planNormalization.js';

/**
 * @param {{ plan?: string|null, planType?: string|null, venue?: 'jra'|'nankan'|null }} input
 * @returns {'light'|'premium'|'premium-jra'|'premium-nankan'|'premium-annual'|null}
 */
export function paddleContinuationPlanId({ plan, planType, venue = null } = {}) {
  const tier = normalizePlan(String(plan || ''));
  const type = String(planType || '').trim().toLowerCase();
  if (tier === 'light' && type === 'monthly') return 'light';
  if (tier !== 'premium') return null;
  if (type === 'annual') return 'premium-annual';
  if (type !== 'monthly') return null;
  if (venue === 'jra') return 'premium-jra';
  if (venue === 'nankan') return 'premium-nankan';
  return 'premium';
}
