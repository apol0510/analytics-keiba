/**
 * freezeStartedRaces.js — 発走した（または発走時刻を過ぎた）レースの予想を、取り込み直しで上書きしない（純粋関数・I/O なし）
 *
 * ## なぜ要るか（2026-12-07・KAO ac5d1da3）
 *
 * 予想の取り込み（scripts/importPrediction.js / importPredictionJra.js）は、keiba-data-shared の予想が
 * 更新されるたびに、その日の予想ファイルを丸ごと作り直していた。発走後に取り込み直しが走ると、
 * 終わったレースの買い目が書き換わり、その後の結果の取り込み（importResults*.js は結果の時点の予想ファイルを読む）
 * で、実績（archive）の買い目と的中が「発走前に配信した買い目」と違うものになった。
 *   - 例: 中央 2026-05-10 は 17:53 の取り込み直しで 36 レースの買い目が変わり、本線の的中が 0 → 10 になった。
 *   - 南関 20・中央 97 レースが該当（~/Projects/ak-revival/roi-research/data/rewrite_audit.json）。
 *
 * ## 決まり
 * - 既存の予想ファイルにあるレースのうち、発走時刻（JST）を過ぎたものは、既存の内容をそのまま残す。
 * - 開催日が今日（JST）より前なら、その日のレースはすべて残す（発走時刻が無くても）。
 * - 発走時刻が空のレース（中央の予想ファイルには空の日がある。2026-05-10 も空だった）は、
 *   レース番号からの早めの見積もり（9:40 ＋ 25 分 ×（R − 1））を過ぎたら発走済みとして扱う（実際の発走より前に倒す）。
 * - 発走前のレース・新しく増えたレースは、取り込んだ内容にする（発走前の修正は従来どおり反映する）。
 * - 発走後のレースが新しいデータから消えていても、既存のレースを残す（配信済みの買い目を消さない）。
 */

const JST_OFFSET_MS = 9 * 3600 * 1000;

/** 'YYYY-MM-DD' と 'HH:MM' → その JST 時刻の epoch ms。読めなければ null */
export function jstStartMs(date, startTime) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  const t = /^(\d{1,2})[:：](\d{2})$/.exec(String(startTime || '').trim());
  if (!d || !t) return null;
  return Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]) - JST_OFFSET_MS;
}

/** epoch ms → JST の 'YYYY-MM-DD' */
export function jstDate(nowMs) {
  return new Date(nowMs + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 予想ファイルの会場ブロック（{ key, list }）。南関は 1 ブロック、中央は venues[] ごと */
function blocks(data) {
  if (!data || typeof data !== 'object') return [];
  const one = (b) => {
    const field = Array.isArray(b?.predictions) ? 'predictions' : (Array.isArray(b?.races) ? 'races' : null);
    return field ? { key: String(b.venue || b.eventInfo?.venue || ''), block: b, field } : null;
  };
  if (Array.isArray(data.venues)) return data.venues.map(one).filter(Boolean);
  const b = one(data);
  return b ? [b] : [];
}

const raceNo = (r) => Number(r?.raceInfo?.raceNumber ?? r?.raceNumber);

/** 発走時刻が無いときの見積もり（早め）: 9:40 ＋ 25 分 ×（R − 1）。実際の発走（中央 1R は 9:50 以降・間隔 30 分前後）より前になる */
export function estimatedStartMs(date, raceNumber) {
  const n = Number(raceNumber);
  const base = jstStartMs(date, '09:40');
  if (base === null || !Number.isInteger(n) || n < 1) return base;
  return base + (n - 1) * 25 * 60 * 1000;
}

/** そのレースは発走済みとして扱うか */
export function isStarted({ date, race, nowMs }) {
  if (String(date || '') < jstDate(nowMs)) return true; // 前日以前の開催
  const day = race?.raceInfo?.date || date;
  const start = jstStartMs(day, race?.raceInfo?.startTime ?? race?.startTime) ?? estimatedStartMs(day, raceNo(race));
  return start !== null && nowMs >= start;
}

/**
 * @param {{ existing: object|null, next: object, date: string, nowMs: number }} p
 * @returns {{ data: object, frozen: Array<{ venue: string, raceNumber: number }> }}
 *   data は next を元にした新しいオブジェクト（next は書き換えない）
 */
export function freezeStartedRaces({ existing, next, date, nowMs }) {
  const data = JSON.parse(JSON.stringify(next));
  const frozen = [];
  if (!existing) return { data, frozen };
  const old = new Map(blocks(existing).map((b) => [b.key, b]));
  const nextBlocks = blocks(data);
  const single = nextBlocks.length === 1 && old.size === 1;
  for (const nb of nextBlocks) {
    const ob = old.get(nb.key) || (single ? [...old.values()][0] : null);
    if (!ob) continue;
    const list = nb.block[nb.field];
    const oldList = ob.block[ob.field];
    for (const oldRace of oldList) {
      if (!isStarted({ date, race: oldRace, nowMs })) continue;
      const n = raceNo(oldRace);
      const i = list.findIndex((r) => raceNo(r) === n);
      if (i >= 0) {
        if (JSON.stringify(list[i]) === JSON.stringify(oldRace)) continue;
        list[i] = JSON.parse(JSON.stringify(oldRace));
      } else {
        list.push(JSON.parse(JSON.stringify(oldRace)));
        list.sort((a, b) => raceNo(a) - raceNo(b));
      }
      frozen.push({ venue: nb.key, raceNumber: n });
    }
  }
  return { data, frozen };
}
