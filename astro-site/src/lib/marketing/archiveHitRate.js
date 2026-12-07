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

const toInt = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

/** アーカイブ 1 ファイル分を [{ date, venue, hitRaces, totalRaces }] へ */
export function archiveDays(data) {
  const out = [];
  const push = (date, x) => {
    if (!x || typeof x !== 'object' || !('totalRaces' in x)) return;
    out.push({ date, venue: String(x.venue || ''), hitRaces: toInt(x.hitRaces), totalRaces: toInt(x.totalRaces) });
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
export function tallyArchive(sources) {
  const byKey = new Map();
  for (const src of sources || []) {
    for (const day of archiveDays(src)) byKey.set(`${day.date}|${day.venue}`, day);
  }
  let hitRaces = 0;
  let totalRaces = 0;
  let from = null;
  let to = null;
  for (const d of byKey.values()) {
    hitRaces += d.hitRaces;
    totalRaces += d.totalRaces;
    if (!from || d.date < from) from = d.date;
    if (!to || d.date > to) to = d.date;
  }
  return { hitRaces, totalRaces, days: byKey.size, from, to };
}

/** 2 つ以上の集計を足す（南関＋中央など） */
export function sumTallies(...tallies) {
  const t = { hitRaces: 0, totalRaces: 0, days: 0, from: null, to: null };
  for (const x of tallies) {
    if (!x) continue;
    t.hitRaces += x.hitRaces;
    t.totalRaces += x.totalRaces;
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
