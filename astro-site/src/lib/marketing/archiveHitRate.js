/**
 * archiveHitRate.js — アーカイブに載っている全レースの的中率（純粋関数・I/O なし）
 *
 * 2026-12-07 MK 決定（7/31 版へ戻す・~/Projects/ak-revival/MIGRATION_PLAN_202607.md）:
 *   7/31 版の画面にあった固定の「的中率87%」などは、今のアーカイブから算出した実測値へ置き換える。
 *   データが更新されても事実のままになるよう、ビルドのたびにここで数え直す（固定値を書かない）。
 *
 * 定義（復元環境 replica-kit/hitrate.py と同じ）:
 *   的中率 = Σ hitRaces ÷ Σ totalRaces（アーカイブに載っている全開催日）
 *   - 月別ファイル（{YYYY:{MM:{DD:{...}}}}）と結合ファイル（[{date, venue, ...}] または同じ入れ子）を
 *     「日付＋会場」で 1 件にまとめる。同じ日の重複は後に渡したもの（結合ファイル）を優先する。
 *   - hitRaces / totalRaces が数でない日は 0 として数える（推測で埋めない）。
 */

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * 7/31 版の回収率の分母（その日の投資額・円）。7/31 版のアーカイブ画面の式と同じ:
 *   - 中央・南関の今のデータ: betAmount（= レース数 × 1 レース 5 点 × 100 円・取込で保存）
 *   - 南関の月別ファイル（2026-04 以前）: 各レースに記録された購入点数（betPoints）の合計 × 100 円
 *   どちらも無い日は 0（回収率の分子・分母の両方から外す。推測で埋めない）
 */
export function dayInvestment(x) {
  if (!x || typeof x !== 'object') return 0;
  const bet = toNum(x.betAmount);
  if (bet > 0) return bet;
  const races = Array.isArray(x.races) ? x.races : [];
  const points = races.reduce((s, r) => s + (Number.isFinite(r?.betPoints) && r.betPoints > 0 ? r.betPoints : 0), 0);
  return points * 100;
}

const toInt = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

/** アーカイブ 1 ファイル分を [{ date, venue, hitRaces, totalRaces }] へ */
export function archiveDays(data, investFn = dayInvestment) {
  const out = [];
  const push = (date, x) => {
    if (!x || typeof x !== 'object' || !('totalRaces' in x)) return;
    out.push({
      date,
      venue: String(x.venue || ''),
      hitRaces: toInt(x.hitRaces),
      totalRaces: toInt(x.totalRaces),
      payout: toInt(x.totalPayout),
      investment: investFn(x),
    });
  };
  if (Array.isArray(data)) {
    for (const x of data) if (x && typeof x.date === 'string') push(x.date, x);
    return out;
  }
  if (!data || typeof data !== 'object') return out;
  for (const [y, months] of Object.entries(data)) {
    if (!/^\d{4}$/.test(y) || !months || typeof months !== 'object') continue;
    for (const [m, days] of Object.entries(months)) {
      if (Array.isArray(days)) {
        for (const x of days) if (x && typeof x.date === 'string') push(x.date, x);
        continue;
      }
      if (!days || typeof days !== 'object') continue;
      for (const [d, x] of Object.entries(days)) {
        if (!/^\d{1,2}$/.test(d)) continue;
        push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, x);
      }
    }
  }
  return out;
}

/**
 * 複数ファイルを日付＋会場で 1 件にまとめて数える。
 * @param {unknown[]} sources 優先度の低い順（後のものが勝つ）
 */
export function tallyArchive(sources, investFn = dayInvestment) {
  const byKey = new Map();
  for (const src of sources || []) {
    for (const day of archiveDays(src, investFn)) byKey.set(`${day.date}|${day.venue}`, day);
  }
  let hitRaces = 0;
  let totalRaces = 0;
  let payout = 0;
  let investedPayout = 0;
  let investment = 0;
  let investedRaces = 0;
  let from = null;
  let to = null;
  for (const d of byKey.values()) {
    hitRaces += d.hitRaces;
    totalRaces += d.totalRaces;
    payout += d.payout || 0;
    if (d.investment > 0) {
      investment += d.investment;
      investedPayout += d.payout || 0;
      investedRaces += d.totalRaces;
    }
    if (!from || d.date < from) from = d.date;
    if (!to || d.date > to) to = d.date;
  }
  return { hitRaces, totalRaces, payout, investedPayout, investment, investedRaces, days: byKey.size, from, to };
}

/** 2 つ以上の集計を足す（南関＋中央など） */
export function sumTallies(...tallies) {
  const t = { hitRaces: 0, totalRaces: 0, payout: 0, investedPayout: 0, investment: 0, investedRaces: 0, days: 0, from: null, to: null };
  for (const x of tallies) {
    if (!x) continue;
    t.hitRaces += x.hitRaces;
    t.totalRaces += x.totalRaces;
    t.payout += x.payout || 0;
    t.investedPayout += x.investedPayout || 0;
    t.investment += x.investment || 0;
    t.investedRaces += x.investedRaces || 0;
    t.days += x.days;
    if (x.from && (!t.from || x.from < t.from)) t.from = x.from;
    if (x.to && (!t.to || x.to > t.to)) t.to = x.to;
  }
  return t;
}

/**
 * 表示用の形。percent は整数（四捨五入）、percent1 は小数 1 桁の文字列。
 * レースが 0 件なら null（呼び出し側は数値を出さない）。
 */
export function hitRateView(tally) {
  if (!tally || !(tally.totalRaces > 0)) return null;
  const ratio = tally.hitRaces / tally.totalRaces;
  return {
    ...tally,
    ratio,
    percent: Math.round(ratio * 100),
    percent1: (Math.round(ratio * 1000) / 10).toFixed(1),
  };
}

/**
 * 7/31 版の算定方法による回収率・収支（シミュレーション・実際の購入成績ではない）。
 *   回収率 = 合計配当 ÷ 投資額（dayInvestment の合計）× 100
 *   収支   = 合計配当 − 投資額
 * 投資額の無い日は分子・分母の両方から外す（7/31 版の月別ページと同じ）。
 * percent は整数（7/31 版の「156%」の形）、percent1 は小数 1 桁。投資額が 0 なら null。
 */
export function recoveryView(tally) {
  if (!tally || !(tally.investment > 0)) return null;
  const ratio = tally.investedPayout / tally.investment;
  return {
    from: tally.from,
    to: tally.to,
    days: tally.days,
    totalRaces: tally.investedRaces,
    payout: tally.investedPayout,
    investment: tally.investment,
    profit: tally.investedPayout - tally.investment,
    ratio,
    percent: Math.round(ratio * 100),
    percent1: (Math.round(ratio * 1000) / 10).toFixed(1),
  };
}

/** 日付（YYYY-MM-DD）の範囲で絞った集計（両端を含む） */
export function tallyArchiveBetween(sources, from, to, investFn = dayInvestment) {
  const filtered = (sources || []).map((src) => archiveDays(src, investFn).filter((d) => (!from || d.date >= from) && (!to || d.date <= to)));
  const byKey = new Map();
  for (const days of filtered) for (const d of days) byKey.set(`${d.date}|${d.venue}`, d);
  return tallyArchive([[...byKey.values()].map((d) => ({ ...d, totalPayout: d.payout, betAmount: d.investment }))]);
}

/**
 * 三連複の 7/31 版の投資額（archive-sanrenpuku-all の investedOfDay と同じ）:
 *   totalBetPoints があれば × 100。無ければその日の recoveryRate から逆算（配当 ÷ (回収率 / 100)）。
 */
export function sanrenpukuDayInvestment(dd) {
  if (!dd || typeof dd !== 'object') return 0;
  const p = toNum(dd.totalPayout);
  const bp = toNum(dd.totalBetPoints);
  if (bp > 0) return bp * 100;
  const rr = Number(dd.recoveryRate);
  if (Number.isFinite(rr) && rr > 0) return p / (rr / 100);
  return 0;
}
