/**
 * staticRecovery.js — 静的なページ（public/seo の記事・public/lp）の回収率・収支を、ビルドのたびにデータから差し込む（純粋関数）
 *
 * MK 2026-12-07: 回収率は方式 C（事後シミュレーション ak-sim-v2）。静的 HTML は Astro で値を埋められないので、
 * 元の HTML に `%%AK:<key>%%` の目印を置き、ビルド後（scripts/inject-static-recovery.mjs）に dist の HTML を置き換える。
 * 記事は「2026年1〜3月・780レース」の南関を対象に書いてあるので、その期間の値（periodRecovery.js）を出す。
 * ページ最下部の算定条件（3 項目）は recoveryDisclosure.js と同じ文（Astro のページと同じ）。
 */
import { flattenArchive, periodRecovery, forSimulation } from './periodRecovery.js';
import { deliveredRecovery } from './deliveredRecovery.js';
import { buildRecoveryFooterItems } from './recoveryDisclosure.js';
import { simulatedPointsV2, SIMULATION_V2 } from './simulatedRecoveryV2.js';
import { dayPayout, dayRaces } from './legacySimulation.js';

export const SEO_PERIOD = Object.freeze({ from: '2026-01-01', to: '2026-03-31' });
const MONTHS = [['m1', '2026-01'], ['m2', '2026-02'], ['m3', '2026-03']];
const TOKEN = /%%AK:([a-z0-9.-]+)%%/g;

const yen = (n) => `${n < 0 ? '-' : '+'}¥${Math.abs(n).toLocaleString('ja-JP')}`;
const PROFIT_TD = 'padding:0.5rem;border-bottom:1px solid #eee;';
/** 収支ログの 1 セル（プラスは緑・太字、マイナスは赤） */
export const profitCell = (n) => (n > 0
  ? `<td style="${PROFIT_TD}color:#28a745;font-weight:600">${yen(n)}</td>`
  : `<td style="${PROFIT_TD}color:#dc3545">${yen(n)}</td>`);
const raceHit = (r) => !!(r?.isHit ?? r?.hit);
const racePay = (r) => (raceHit(r) ? Number(r?.umatan?.payout ?? r?.payout) || 0 : 0);
const raceNo = (r) => String(r?.raceNumber ?? '').replace(/[^0-9]/g, '');

/**
 * 日ごとの値（方式 C の購入点数・レースごとの収支・プラスの日）。
 * @returns {{ date:string, points:number, profit:number, races:{no:string, profit:number}[] }[]}
 */
export function simDays(entries) {
  return entries.filter((e) => dayRaces(e) > 0).sort((a, b) => (a.date < b.date ? -1 : 1)).map((e) => {
    const points = simulatedPointsV2(dayPayout(e), dayRaces(e));
    const cost = points * SIMULATION_V2.unitYen;
    return {
      date: e.date, points, profit: dayPayout(e) - dayRaces(e) * cost,
      races: (e.races || []).map((r) => ({ no: raceNo(r), profit: racePay(r) - cost })),
    };
  });
}
/** 連続でプラスだった日数の最長 */
export const longestStreak = (days) => {
  let best = 0; let cur = 0;
  for (const d of days) { cur = d.profit > 0 ? cur + 1 : 0; best = Math.max(best, cur); }
  return best;
};
const winLoss = (days) => `${days.filter((d) => d.profit > 0).length}勝${days.filter((d) => d.profit <= 0).length}敗`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** ページ最下部の算定条件（白地の静的ページ用の HTML） */
export function footerHtml(items) {
  if (!items) return '';
  return '<section class="recovery-footer" data-recovery-footer style="max-width:800px;margin:24px auto 16px;'
    + 'padding:0 20px;font-size:.75rem;line-height:1.6;color:#666;text-align:left">'
    + '<p style="margin:0 0 4px;font-size:.75rem;font-weight:600;color:#666">回収率の算定条件</p>'
    + '<ul style="margin:0;padding-left:1.2em">'
    + items.map((t, i) => `<li data-recovery-footer-item="${i + 1}">${esc(t)}</li>`).join('')
    + '</ul></section>';
}

/**
 * 差し込む値。
 * @param {{ monthlySnapshots: unknown[], nankanEntries: unknown[], jraEntries: unknown[] }} data
 * @returns {Record<string,string>}
 */
export function staticRecoveryTokens({ monthlySnapshots = [], nankanEntries = [], jraEntries = [] } = {}) {
  const entries = monthlySnapshots.flatMap(flattenArchive);
  const seo = periodRecovery(entries, SEO_PERIOD);
  if (!seo) throw new Error('staticRecovery: 2026年1〜3月の南関のデータが無い');
  const t = {
    'seo.percent': String(seo.percent),
    'seo.percent1': seo.percent1,
    'seo.profit': seo.profit.toLocaleString('ja-JP'),
    'seo.races': seo.races.toLocaleString('ja-JP'),
  };
  // 日ごと（記事の収支ログ・的中実績の表・「N連勝」「最終 N 開催日」）
  const inPeriod = entries.filter((e) => e.date >= SEO_PERIOD.from && e.date <= SEO_PERIOD.to).map(forSimulation);
  const days = simDays(inPeriod);
  t['seo.streak'] = String(longestStreak(days));
  t['seo.last7'] = winLoss(days.slice(-7));
  t['seo.last10'] = winLoss(days.slice(-10));
  for (const d of days) {
    const k = `seo.d${d.date.slice(5, 7)}${d.date.slice(8, 10)}`;
    t[`${k}.points`] = String(d.points);
    for (const r of d.races) if (r.no) t[`${k}.r${r.no}.profit-td`] = profitCell(r.profit);
  }
  for (const [key, ym] of MONTHS) {
    const r = periodRecovery(entries, { from: `${ym}-01`, to: lastDay(ym) });
    if (!r) throw new Error(`staticRecovery: ${ym} のデータが無い`);
    t[`seo.${key}.percent`] = String(r.percent);
    // 棒の長さ（元の図と同じ縮尺: 300% で 100%）
    t[`seo.${key}.width`] = String(Math.min(100, Math.round(r.rate / 3)));
  }
  const monthly = MONTHS.map(([key]) => Number(t[`seo.${key}.percent`]));
  t['seo.mmin.percent'] = String(Math.min(...monthly));
  t['seo.mmax.percent'] = String(Math.max(...monthly));
  t['recovery-footer'] = footerHtml(buildRecoveryFooterItems({
    article: seo,
    deliveredNankan: deliveredRecovery(nankanEntries),
    deliveredJra: deliveredRecovery(jraEntries),
  }));
  return t;
}

/** HTML の目印を置き換える。知らない目印・置き換え後の残りがあれば例外（古い値のまま公開しない） */
export function applyStaticRecovery(html, tokens) {
  const out = String(html).replace(TOKEN, (m, key) => {
    if (!(key in tokens)) throw new Error(`staticRecovery: 知らない目印 ${key}`);
    return tokens[key];
  });
  if (out.includes('%%AK:')) throw new Error('staticRecovery: 目印が残っている');
  return out;
}
