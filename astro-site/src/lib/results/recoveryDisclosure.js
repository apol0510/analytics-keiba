/**
 * recoveryDisclosure.js — 回収率のページ最下部の算定条件（3 項目）の文（純粋関数・MK 2026-12-07 最終指示）
 *
 * 1. 算定条件: 払戻の確定後に購入点数を調整する方式（ak-sim-v2）であること・対象期間
 * 2. 配信した全組を購入した場合の回収率とは異なること
 * 3. 配信全組の成績: 発走前に配信した全組を各 100 円で購入した場合の回収率（deliveredRecovery.js の値）
 * 値は呼び出し側（RecoveryFooter.astro → siteHitRate.js）がビルドのたびに archive から数えて渡す。
 */
import { SIMULATION_V2 } from './simulatedRecoveryV2.js';
import { OSAE_SHOWN_FROM } from './deliveredRecovery.js';

const fmt = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''));
  return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : String(d || '');
};
const span = (r) => (r && r.from && r.to ? `${fmt(r.from)}〜${fmt(r.to)}` : '');
const races = (r) => `${Number(r.races).toLocaleString('ja-JP')}レース`;
const dayBefore = (ymd) => {
  const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  return fmt(d.toISOString().slice(0, 10));
};

/** 最下部の 3 項目の文。回収率を出さない方式（値が無い）なら null */
export function buildRecoveryFooterItems({
  nankan = null, jra = null, deliveredNankan = null, deliveredJra = null, article = null,
} = {}) {
  if (!nankan && !jra && !article) return null;
  const tiers = SIMULATION_V2.tiers.join('・');
  // 期間を決めて書いた記事（入門講座・SEO 記事・LP）は、その期間の南関の値（periodRecovery.js）
  const periods = article
    ? `南関 ${span(article)}（${races(article)}）`
    : [nankan && `南関 ${span(nankan)}（${races(nankan)}）`, jra && `中央 ${span(jra)}（${races(jra)}）`]
      .filter(Boolean).join('・');
  const item1 = `回収率は、払戻の確定後に、その日の払戻に応じて 1 レースの購入点数を ${tiers} 点から選んで計算した参考試算です`
    + `（払戻合計 ÷（レース数 × 選んだ点数 × ${SIMULATION_V2.unitYen}円）${article ? '' : '・的中は本線＋抑えで判定'}）。対象: ${periods}。`;
  const item2 = '配信した買い目の全組を購入した場合の回収率とは異なります。';
  const d = [deliveredNankan && `南関 ${deliveredNankan.percent1}%（${span(deliveredNankan)}・${races(deliveredNankan)}）`,
    deliveredJra && `中央 ${deliveredJra.percent1}%（${span(deliveredJra)}・${races(deliveredJra)}）`].filter(Boolean).join('・');
  const item3 = d
    ? `配信全組の成績: 発走前に配信した全組を各 ${SIMULATION_V2.unitYen}円で購入した場合の回収率は ${d}です`
      + `（${dayBefore(OSAE_SHOWN_FROM)}までは本線、${fmt(OSAE_SHOWN_FROM)}からは本線＋抑え。買い目は実績ページに記録した配信時の買い目）。`
    : '配信全組の成績は実績ページの各開催日の買い目と結果でご確認いただけます。';
  return [item1, item2, item3];
}
