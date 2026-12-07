/**
 * recoveryDisclosure.js — 回収率のページ最下部の算定条件の文（純粋関数・docs/ak-restore-202607.md §5・§8.1）
 *
 * 算定方法・配信全組の成績・集計期間は、ページに 1 か所（最下部）だけ、簡潔に書く。見出し・数値の横・掲載欄の下には何も置かない。
 *   1. 算定方法: 払戻の確定後に購入点数を選ぶ方式（ak-sim-v2）
 *   2. 集計期間（南関は今の買い目の基準の 2026-04-15 以降）
 *   3. 配信全組の成績: 発走前に配信した全組を各 100 円で購入した場合の回収率（deliveredRecovery.js の値）。期間が 2 と同じなら繰り返さない
 *   Premium Plus を載せたページは、その算定（1 点 1,000 円・配信した 1 鞍の買い目）を 1 項目で足す。
 * 値は呼び出し側（RecoveryFooter.astro → siteHitRate.js・staticRecovery.js）がビルドのたびに archive から数えて渡す。
 */
import { SIMULATION_V2 } from './simulatedRecoveryV2.js';

const fmt = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''));
  return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : String(d || '');
};
const span = (r) => (r && r.from && r.to ? `${fmt(r.from)}〜${fmt(r.to)}` : '');
const races = (r) => `${Number(r.races).toLocaleString('ja-JP')}レース`;

/**
 * 最下部の算定条件の文。載せる回収率が無ければ null。
 * premiumPlus: { from, to, races } … Premium Plus の期待リターン（premiumPlusResults.js の computeStats().rate）
 */
/** nankan / jra: 回収率の要約（from・to・races）。nankan は配列（複数の期間）でもよい */
export function buildRecoveryFooterItems({
  nankan = null, jra = null, deliveredNankan = null, deliveredJra = null, article = null, premiumPlus = null,
} = {}) {
  const items = [];
  if (nankan || jra || article) {
    const tiers = SIMULATION_V2.tiers.join('・');
    items.push(`払戻の確定後に、その日の払戻に応じて 1 レースの購入点数を ${tiers} 点から選び、`
      + `払戻合計 ÷（レース数 × 点数 × ${SIMULATION_V2.unitYen}円）で計算しています${article ? '' : '（的中は本線＋抑え）'}。`);
    // 南関は期間を複数に分けて渡せる（実績の年・月のカード: 旧基準の月と 2026-04-15 以降を別の範囲で書く）
    const many = (label, r) => {
      const list = (Array.isArray(r) ? r : [r]).filter(Boolean);
      if (!list.length) return null;
      const total = list.reduce((n, x) => n + Number(x.races), 0);
      return `${label} ${list.map(span).join('・')}（${races({ races: total })}）`;
    };
    const periods = article
      ? `南関 ${span(article)}（${races(article)}）`
      : [many('南関', nankan), many('中央', jra)].filter(Boolean).join('・');
    items.push(`集計期間: ${periods}。`);
    // 配信全組の期間が集計期間と同じなら、期間を繰り返さない
    const same = (d, r) => !article && r && !Array.isArray(r) && d.from === r.from && d.to === r.to && d.races === r.races;
    const one = (label, d, r) => d && `${label} ${d.percent1}%${same(d, r) ? '' : `（${span(d)}・${races(d)}）`}`;
    const d = [one('南関', deliveredNankan, nankan), one('中央', deliveredJra, jra)].filter(Boolean).join('・');
    items.push(d
      ? `発走前に配信した全組を各 ${SIMULATION_V2.unitYen}円で購入した場合の回収率は ${d}です。`
      : '発走前に配信した全組を購入した場合の回収率とは異なります。');
  }
  if (premiumPlus && premiumPlus.races > 0) {
    items.push(`Premium Plus: 配信した 1 鞍の買い目を 1 点 1,000円で購入した場合の払戻合計 ÷ 購入額合計`
      + `（${fmt(premiumPlus.from)}〜${fmt(premiumPlus.to)}・${Number(premiumPlus.races).toLocaleString('ja-JP')} 鞍）。`);
  }
  return items.length ? items : null;
}
