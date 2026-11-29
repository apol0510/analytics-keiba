/**
 * premiumAnnualRenewalReport.js — 銀行振込の Premium 年払い 期限前リマインドの結果（更新率・復帰率）（純粋＋読み取り）
 *
 * 判定は Premium 月払いと同じ（src/lib/marketing/premiumRenewal/premiumRenewalReport.js が単一源）。単位は「会員 × 周期（有効期限）」。
 *   - renewed : 有効期限が周期より後に延び、最新の入金確認（PaidAt）が周期の終わりまで＝期限内に更新
 *   - returned: 有効期限が延びたが、入金確認が失効後＝復帰（再開）
 *   - lapsed  : 延びないまま失効後 30 日を過ぎた
 *   - open    : どちらでもなく、失効後 30 日以内＝結論前
 * 買い切り・月払い・自動更新の年額へ切り替えて延びた場合も renewed / returned に数え、`switchedPlanType` に内訳を出す。
 */
import { PREMIUM_ANNUAL_RENEWAL_CAMPAIGN_TYPE } from './premiumAnnualRenewalPolicy.js';
import { summarizePremiumRenewalOutcomes } from '../premiumRenewal/premiumRenewalReport.js';
import { loadRenewalReportData } from '../lightRenewal/lightRenewalReport.js';

export function summarizePremiumAnnualRenewalOutcomes({ deliveries, customersById, nowMs = Date.now() }) {
  return summarizePremiumRenewalOutcomes({
    deliveries, customersById, nowMs, campaignType: PREMIUM_ANNUAL_RENEWAL_CAMPAIGN_TYPE, basePlanType: 'annual',
  });
}

/** 集計に要るデータを読むだけで集める（読み取り専用トークンでも動く・メール / 氏名は読まない） */
export function loadPremiumAnnualRenewalReportData({ token, baseId, fetchImpl } = {}) {
  return loadRenewalReportData({
    token, baseId, fetchImpl, campaignType: PREMIUM_ANNUAL_RENEWAL_CAMPAIGN_TYPE,
    customerFields: ['プラン', 'PlanType', '有効期限', 'PaidAt'],
  });
}
