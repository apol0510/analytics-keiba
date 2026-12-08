#!/usr/bin/env node
/**
 * 南関 馬単: 同じ買い目・同じ確定着順・同じ払戻表に、時期ごとの的中判定（当時の commit のコード）だけを入れ替えて当てる。
 * 読み取りだけ（archive・予想・結果は書かない）。2026-12-08 MK 指示。
 *
 *   node compare.mjs <AK checkout> <keiba-data-shared checkout> <出力先（extract_versions.mjs と同じ）> [<judgment-audit の rows_umatan_nankan.json>]
 *
 * 入力（全版で共通・作り直さない）
 *   - 買い目: 今の main の archiveResults.json の bettingLines.umatan（発走前の版と一致することを audit の行で確かめる）
 *   - 確定着順・払戻表: keiba-data-shared origin/main の nankan/results
 * 出力
 *   rows.json（全レース × 全版）・summary.json（期間 × 分類 × 版・回収率）・diffs.json（版で判定が違うレース）
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const [, , AK, KDS, OUT, AUDIT_ROWS] = process.argv;
if (!AK || !KDS || !OUT) {
  console.error('usage: node compare.mjs <AK checkout> <keiba-data-shared checkout> <out dir> [rows_umatan_nankan.json]');
  process.exit(2);
}
const { simulatedPointsV2 } = await import(pathToFileURL(join(HERE, '../../../src/lib/results/simulatedRecoveryV2.js')).href);
const { getMainRaceNumber } = await import(pathToFileURL(join(HERE, '../../../src/utils/mainRaceBetting.js')).href).catch(() => ({}));

const gitShow = (repo, spec) => {
  try { return execFileSync('git', ['-C', repo, 'show', spec], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
};
const AK_REF = process.env.AK_REF || 'origin/main';
const archive = JSON.parse(gitShow(AK, `${AK_REF}:astro-site/src/data/archiveResults.json`));
const manifest = JSON.parse(readFileSync(join(OUT, 'versions', 'manifest.json'), 'utf8'));
const V = {};
for (const v of manifest.versions) V[v.id] = { ...v, mod: await import(pathToFileURL(join(OUT, 'versions', v.id, 'judge.mjs')).href) };
const ARCHIVE_IDS = ['v1', 'v2', 'v3', 'v3m', 'v4', 'v5', 'v6'];
const LIVE_IDS = ['live_v3m', 'live_v6'];

const CODE = { 大井: 'OOI', 川崎: 'KAW', 船橋: 'FUN', 浦和: 'URA' };
const resCache = new Map();
function resultDoc(date, venue) {
  const key = `${date}|${venue}`;
  if (resCache.has(key)) return resCache.get(key);
  const [y, m] = date.split('-');
  let doc = null;
  const t = gitShow(KDS, `origin/main:nankan/results/${y}/${m}/${date}-${CODE[venue]}.json`);
  if (t) doc = JSON.parse(t);
  if (!doc) {
    const t2 = gitShow(KDS, `origin/main:nankan/results/${y}/${m}/${date}.json`);
    if (t2) { const d2 = JSON.parse(t2); if (!d2.venue || d2.venue === venue) doc = d2; }
  }
  resCache.set(key, doc);
  return doc;
}
const rnOf = (v) => Number(String(v ?? '').replace(/\D/g, '')) || 0;

/** 買い目行の構造（判定には使わない・分類だけ） */
function parseLine(line) {
  const m = String(line).match(/^\s*(\d+)\s*([\-↔⇔→])\s*(.+)$/);
  if (!m) return null;
  const osae = [];
  for (const g of m[3].matchAll(/[(（]抑え([^)）]*)[)）]/g)) osae.push(...g[1].split(/[.,・]/).map(Number).filter(Boolean));
  const main = m[3].replace(/[(（]抑え[^)）]*[)）]/g, '').split(/[.,・]/).map(Number).filter(Boolean);
  return { axis: Number(m[1]), sep: m[2], main, osae };
}
function rolesOf(lines) {
  const ps = (lines || []).map(parseLine).filter(Boolean);
  if (!ps.length) return null;
  const H = ps[0].axis;
  const T = ps.length >= 2 ? ps[1].axis : null;
  const A = new Set(); const O = new Set();
  for (const p of ps) for (const n of p.main) if (n !== H && n !== T) A.add(n);
  for (const p of ps) for (const n of p.osae) if (n !== H && n !== T && !A.has(n)) O.add(n);
  const role = (n) => (n === H ? 'H' : n === T ? 'T' : A.has(n) ? 'A' : O.has(n) ? 'O' : 'N');
  return { H, T, role, oneWay: ps.some((p) => p.sep === '→'), nLines: ps.length };
}
const CAT_LABEL = {
  HT: '本命軸1着・対抗軸2着', TH: '対抗軸1着・本命軸2着', HA: '本命軸1着・相手馬2着', AH: '相手馬1着・本命軸2着',
  TA: '対抗軸1着・相手馬2着', AT: '相手馬1着・対抗軸2着', HO: '本命軸1着・抑え馬2着', OH: '抑え馬1着・本命軸2着',
  TO: '対抗軸1着・抑え馬2着', OT: '抑え馬1着・対抗軸2着', AA: '相手馬同士', AO: '相手馬と抑え馬', OO: '抑え馬同士', N: '不要馬を含む',
};
function catOf(roles, a, b) {
  const x = roles.role(a); const y = roles.role(b);
  if (x === 'N' || y === 'N') return 'N';
  if ((x === 'A' && y === 'O') || (x === 'O' && y === 'A')) return 'AO';
  return x + y;
}

function payoutPairs(race) {
  const out = [];
  for (const p of race?.payouts?.umatan || []) {
    const parts = String(p?.combination ?? '').split(/\s*[-ー－→>]\s*/).map(Number);
    const y = Number(String(p?.payout ?? '').replace(/[,円]/g, ''));
    if (parts.length === 2 && parts.every((n) => n >= 1) && parts[0] !== parts[1] && y > 0) out.push({ a: parts[0], b: parts[1], y });
  }
  return out;
}
const byRank = (race, k) => (race?.results || []).filter((r) => String(r.rank ?? r.position) === String(k)).map((r) => Number(r.number));

// 発走前の版（judgment-audit の別実装が git 履歴から取った「発走時刻より前の最後の版」）
const pre = new Map();
if (AUDIT_ROWS && existsSync(AUDIT_ROWS)) {
  for (const r of JSON.parse(readFileSync(AUDIT_ROWS, 'utf8'))) pre.set(`${r.date}|${r.venue}|${r.raceNumber}`, r);
}

const rows = [];
for (const entry of [...archive].sort((p, q) => String(p.date).localeCompare(String(q.date)))) {
  const date = entry.date;
  const nByVenue = {};
  for (const r of entry.races || []) { const v = r.venue || entry.venue; nByVenue[v] = (nByVenue[v] || 0) + 1; }
  for (const r of entry.races || []) {
    const venue = r.venue || entry.venue;
    const rn = rnOf(r.raceNumber);
    const lines = r.bettingLines || [];
    const key = `${date}|${venue}|${rn}`;
    const mainNo = getMainRaceNumber ? getMainRaceNumber(nByVenue[venue]) : (nByVenue[venue] === 12 ? 11 : nByVenue[venue] - 1);
    const row = { key, date, month: date.slice(0, 7), venue, rn, isMain: rn === mainNo, lines,
      archive: { hit: !!r.isHit, payout: r.isHit ? (r.umatan?.payout ?? null) : null } };
    const a = pre.get(key);
    row.prerace = a ? (a.preLines == null ? 'no-prerace-version' : (JSON.stringify(a.preLines) === JSON.stringify(lines) ? 'same' : 'DIFFERENT')) : 'not-in-audit';
    const doc = resultDoc(date, venue);
    const race = (doc?.races || []).find((x) => rnOf(x.raceNumber) === rn && (!x.venue || x.venue === venue));
    if (!race) { row.status = 'no-result'; rows.push(row); continue; }
    const pairs = payoutPairs(race);
    const r1 = byRank(race, 1); const r2 = byRank(race, 2);
    row.payoutTable = pairs.map((p) => `${p.a}-${p.b}:${p.y}`);
    row.rank12 = `${r1.join('=')}-${r2.join('=')}`;
    row.resultsHead = (race.results || []).slice(0, 2).map((x) => x.number);
    row.deadHeat = pairs.length > 1 || r1.length > 1 || r2.length > 1;
    const roles = rolesOf(lines);
    if (roles) {
      const fin = pairs.length === 1 ? [pairs[0].a, pairs[0].b] : (r1.length === 1 && r2.length === 1 ? [r1[0], r2[0]] : null);
      row.cat = row.deadHeat ? 'DH' : fin ? catOf(roles, fin[0], fin[1]) : 'unknown';
      row.oneWay = roles.oneWay; row.nLines = roles.nLines;
    } else row.cat = 'no-lines';
    row.v = {};
    for (const id of ARCHIVE_IDS) {
      try { const s = V[id].mod.settle(lines, race); row.v[id] = { hit: s.isHit, payout: s.payout }; } catch (e) { row.v[id] = { error: String(e.message || e) }; }
    }
    const top2 = (r1.length === 1 && r2.length === 1) ? { first: r1[0], second: r2[0] } : null; // LIVE は同着を判定しない
    for (const id of LIVE_IDS) {
      try { const s = V[id].mod.settle(lines, race, top2); row.v[id] = { hit: s.isHit }; } catch (e) { row.v[id] = { error: String(e.message || e) }; }
    }
    rows.push(row);
  }
}

// ---- 集計 ----
const PERIODS = { '2026-04〜11': (d) => d >= '2026-04-01' && d <= '2026-11-30', '2026-12': (d) => d >= '2026-12-01' && d <= '2026-12-31' };
// 買い目の記録が無いレース（2026-04-10 川崎 12R・旧形式）は判定し直せないので比較から外す（summary.input.noLines）
const judged = rows.filter((r) => r.v && r.cat !== 'no-lines');
// ak-sim-v2 の点数は「公開の実績（今の archive・v6 と同じ）」の日の払戻で選び、全版に同じ分母を使う
const dayKey = (r) => r.date;
const dayInfo = new Map();
for (const e of archive) {
  const races = Number(e.totalRaces) || (e.races || []).length;
  const pay = (e.races || []).reduce((s, x) => s + (x.isHit ? Number(x.umatan?.payout) || 0 : 0), 0);
  dayInfo.set(e.date, { races, pointsPublic: simulatedPointsV2(pay, races) });
}
function summarize(list, id) {
  const races = list.length;
  const hits = list.filter((r) => r.v[id]?.hit).length;
  const payout = list.reduce((s, r) => s + (r.v[id]?.hit ? Number(r.v[id].payout) || 0 : 0), 0);
  const den10 = races * 10 * 100;
  const days = [...new Set(list.map(dayKey))];
  let denSim = 0; let denSimNative = 0;
  for (const d of days) {
    const dl = list.filter((r) => r.date === d);
    const n = dl.length;
    denSim += n * dayInfo.get(d).pointsPublic * 100;
    const p = dl.reduce((s, r) => s + (r.v[id]?.hit ? Number(r.v[id].payout) || 0 : 0), 0);
    denSimNative += n * simulatedPointsV2(p, n) * 100;
  }
  const pct = (x, y) => (y > 0 ? Math.round((x / y) * 1000) / 10 : null);
  return { races, hits, hitRate: pct(hits, races), payout, den10, rate10: pct(payout, den10), denSimPublic: denSim, rateSimPublic: pct(payout, denSim), denSimNative, rateSimNative: pct(payout, denSimNative) };
}
const summary = { input: { akRef: AK_REF, kdsRef: 'origin/main', races: rows.length, judged: judged.length,
  noResult: rows.filter((r) => r.status === 'no-result').map((r) => r.key), noLines: rows.filter((r) => r.cat === 'no-lines').map((r) => ({ key: r.key, archiveHit: r.archive.hit })),
  prerace: rows.reduce((m, r) => ((m[r.prerace] = (m[r.prerace] || 0) + 1), m), {}),
  errors: judged.filter((r) => Object.values(r.v).some((x) => x.error)).map((r) => ({ key: r.key, v: r.v })) }, periods: {} };
const CATS = ['HT', 'TH', 'HA', 'AH', 'TA', 'AT', 'HO', 'OH', 'TO', 'OT', 'AA', 'AO', 'OO', 'N', 'DH'];
for (const [pname, f] of Object.entries(PERIODS)) {
  const list = judged.filter((r) => f(r.date));
  const P = { totals: {}, byMonth: {}, byCat: { normal: {}, main: {} } };
  for (const id of ARCHIVE_IDS) P.totals[id] = summarize(list, id);
  P.totals.archiveNow = (() => { const h = list.filter((r) => r.archive.hit); return { races: list.length, hits: h.length, payout: h.reduce((s, r) => s + (Number(r.archive.payout) || 0), 0) }; })();
  for (const id of LIVE_IDS) P.totals[id] = { races: list.length, hits: list.filter((r) => r.v[id]?.hit).length, notJudged: list.filter((r) => r.v[id]?.hit == null).length };
  for (const m of [...new Set(list.map((r) => r.month))].sort()) {
    P.byMonth[m] = {};
    for (const id of ARCHIVE_IDS) { const s = summarize(list.filter((r) => r.month === m), id); P.byMonth[m][id] = { hits: s.hits, races: s.races, payout: s.payout }; }
  }
  for (const kind of ['normal', 'main']) {
    for (const c of CATS) {
      const cl = list.filter((r) => r.cat === c && (kind === 'main') === r.isMain);
      if (!cl.length) continue;
      P.byCat[kind][c] = { label: CAT_LABEL[c] || (c === 'DH' ? '同着' : c), races: cl.length };
      for (const id of [...ARCHIVE_IDS, ...LIVE_IDS]) P.byCat[kind][c][id] = cl.filter((r) => r.v[id]?.hit).length;
      // メインの → 行（一方向）と ↔ 行（2026-07-08 まで）を分けて数える
      if (kind === 'main') P.byCat[kind][c].oneWayRaces = cl.filter((r) => r.oneWay).length;
    }
  }
  summary.periods[pname] = P;
}
// 版どうしで判定・払戻が違うレース
const diffs = [];
const PAIRS = [['v1', 'v6'], ['v2', 'v6'], ['v3', 'v6'], ['v4', 'v6'], ['v5', 'v6'], ['v1', 'v4'], ['v3', 'v4'], ['live_v3m', 'v6'], ['live_v6', 'v6']];
for (const r of judged) {
  for (const [x, y] of PAIRS) {
    const a = r.v[x]; const b = r.v[y];
    if (!a || !b || a.hit == null) continue;
    const kind = a.hit && !b.hit ? 'oldHit_newMiss' : !a.hit && b.hit ? 'oldMiss_newHit' : (a.hit && b.hit && !String(x).startsWith('live') && a.payout !== b.payout ? 'samehit_payoutDiff' : null);
    if (kind) diffs.push({ pair: `${x}→${y}`, kind, key: r.key, month: r.month, isMain: r.isMain, cat: r.cat, lines: r.lines, rank12: r.rank12, payoutTable: r.payoutTable, resultsHead: r.resultsHead, old: a, now: b });
  }
}
summary.diffCounts = {};
for (const d of diffs) {
  const k = `${d.pair} ${d.kind}`;
  summary.diffCounts[k] ??= { total: 0, byPeriod: {}, byCat: {} };
  const s = summary.diffCounts[k];
  s.total += 1;
  const p = d.month === '2026-12' ? '2026-12' : '2026-04〜11';
  s.byPeriod[p] = (s.byPeriod[p] || 0) + 1;
  const c = `${d.isMain ? 'main:' : ''}${d.cat}`;
  s.byCat[c] = (s.byCat[c] || 0) + 1;
}
// 今の archive（公開の実績）と今の判定（v6）の一致
summary.archiveVsV6 = judged.filter((r) => r.cat !== 'no-lines' && (r.archive.hit !== r.v.v6.hit || (r.archive.hit && r.archive.payout !== r.v.v6.payout))).map((r) => ({ key: r.key, archive: r.archive, v6: r.v.v6 }));

writeFileSync(join(OUT, 'rows.json'), JSON.stringify(rows, null, 0));
writeFileSync(join(OUT, 'diffs.json'), JSON.stringify(diffs, null, 1));
writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary.input, null, 1).slice(0, 2000));
for (const [p, P] of Object.entries(summary.periods)) {
  console.log(`\n== ${p}`);
  for (const [id, s] of Object.entries(P.totals)) console.log(id, JSON.stringify(s));
}
console.log('\n== diffCounts'); for (const [k, s] of Object.entries(summary.diffCounts)) console.log(k, JSON.stringify(s));
console.log('archive vs v6 mismatches:', summary.archiveVsV6.length);

// ---- 表（README に貼る値・この出力から写す） ----
const yen = (n) => Number(n || 0).toLocaleString('ja-JP');
const NAMES = { v1: '旧 v1（〜7/1）', v2: 'v2（7/2〜7/8）', v3: 'v3（7/9〜11/5）', v4: 'v4（11/6〜11/18）', v6: '現行 v6（11/19〜）' };
const md = [];
for (const [p, P] of Object.entries(summary.periods)) {
  md.push(`### ${p}（${P.totals.v6.races}R）`, '', '| 判定 | 的中 | 的中率 | 合計配当 | 回収率（1R 10 点固定） | 回収率（ak-sim-v2・点数は公開の判定で固定） | 参考: ak-sim-v2 をその判定の払戻で選び直した値 |', '|---|---|---|---|---|---|---|');
  for (const id of ['v1', 'v2', 'v3', 'v4', 'v6']) {
    const s = P.totals[id];
    md.push(`| ${NAMES[id]} | ${s.hits} | ${s.hitRate}% | ${yen(s.payout)} 円 | ${s.rate10}%（分母 ${yen(s.den10)} 円） | ${s.rateSimPublic}%（分母 ${yen(s.denSimPublic)} 円） | ${s.rateSimNative}% |`);
  }
  md.push('', `| 分類 | R | ${['v1', 'v2', 'v3', 'v4', 'v6'].map((id) => NAMES[id]).join(' | ')} | LIVE 11/4〜12/7 | LIVE 12/8〜 |`, `|---|---|${'---|'.repeat(7)}`);
  for (const kind of ['normal', 'main']) {
    for (const [c, x] of Object.entries(P.byCat[kind])) {
      md.push(`| ${kind === 'main' ? 'メイン ' : ''}${x.label}${kind === 'main' && x.oneWayRaces ? `（うち → 行 ${x.oneWayRaces}R）` : ''} | ${x.races} | ${['v1', 'v2', 'v3', 'v4', 'v6', 'live_v3m', 'live_v6'].map((id) => x[id]).join(' | ')} |`);
    }
  }
  md.push('');
  if (p !== '2026-12') {
    md.push('| 月 | R | 旧 v1 的中 / 配当 | v3 的中 / 配当 | 現行 v6 的中 / 配当 |', '|---|---|---|---|---|');
    for (const [m, x] of Object.entries(P.byMonth)) md.push(`| ${m} | ${x.v6.races} | ${x.v1.hits} / ${yen(x.v1.payout)} | ${x.v3.hits} / ${yen(x.v3.payout)} | ${x.v6.hits} / ${yen(x.v6.payout)} |`);
    md.push('');
  }
}
writeFileSync(join(OUT, 'tables.md'), md.join('\n'));
