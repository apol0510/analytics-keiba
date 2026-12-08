#!/usr/bin/env node
/**
 * 当時公開されていた実績（その時点の archiveResults.json）が、当時の判定の版の出力と一致するかを確かめる（読み取りだけ）。
 *
 *   node check_snapshots.mjs <AK checkout> <出力先（compare.mjs の rows.json がある所）>
 *
 * 比べるのは「その時点の archive に既にあったレース」×「当時の版を今の買い目・今の確定結果に当てた値」。
 * 買い目が今と違うレース（後で発走前の版へ戻した 12-07 #976 の分など）は別に数える。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , AK, OUT] = process.argv;
const git = (...a) => execFileSync('git', ['-C', AK, ...a], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
const rows = new Map(JSON.parse(readFileSync(join(OUT, 'rows.json'), 'utf8')).filter((r) => r.v).map((r) => [r.key, r]));
const F = 'astro-site/src/data/archiveResults.json';

const SNAPS = [
  { ref: '208880dd', v: 'v1', note: '2026-05-19（AK の git の最初）。4〜5 月の実績' },
  { ref: 'c74627dd^', v: 'v1', note: '2026-07-02 の本線だけへの再計算（#119）の直前' },
  { ref: 'c74627dd', v: 'v2', note: '2026-07-02 #119 本線だけで全期間を再計算した直後' },
  { ref: 'e015f703', v: 'v3', note: '2026-07-31 版' },
  { ref: '27fda439^', v: 'v3', note: '2026-11-06 #868（本線＋抑え）の直前' },
  { ref: '27fda439', v: 'v4', note: '2026-11-06 #868 本線＋抑えで全期間を再計算した直後' },
  { ref: 'adbc9f90', v: 'v5', note: '2026-11-19 #903 同着を払戻表で訂正した直後' },
  { ref: 'origin/main', v: 'v6', note: '今の main（2026-12-08 #980 の後）' },
];

const out = [];
for (const s of SNAPS) {
  const sha = git('rev-parse', '--short=8', s.ref).trim();
  const at = git('log', '-1', '--format=%cI', s.ref).trim();
  const doc = JSON.parse(git('show', `${s.ref}:${F}`));
  const c = { ref: s.ref, sha, at, version: s.v, note: s.note, races: 0, same: 0, linesDiffer: 0, mismatch: [] };
  for (const e of doc) {
    for (const r of e.races || []) {
      const venue = r.venue || e.venue;
      const rn = Number(String(r.raceNumber).replace(/\D/g, ''));
      const row = rows.get(`${e.date}|${venue}|${rn}`);
      if (!row || row.cat === 'no-lines') continue;
      c.races += 1;
      if (JSON.stringify(r.bettingLines || []) !== JSON.stringify(row.lines)) { c.linesDiffer += 1; continue; }
      const hit = !!(r.isHit ?? r.hit);
      const pay = hit ? (r.umatan?.payout ?? r.payout ?? null) : null;
      const exp = row.v[s.v];
      if (hit === exp.hit && (!hit || pay === exp.payout)) c.same += 1;
      else c.mismatch.push({ key: row.key, snapshot: { hit, payout: pay }, [s.v]: exp, cat: row.cat, rank12: row.rank12, payoutTable: row.payoutTable });
    }
  }
  out.push(c);
  console.log(`${sha} ${at.slice(0, 16)} ${s.v} races=${c.races} same=${c.same} linesDiffer=${c.linesDiffer} mismatch=${c.mismatch.length}  ${s.note}`);
  for (const m of c.mismatch.slice(0, 8)) console.log('   ', JSON.stringify(m));
}
writeFileSync(join(OUT, 'snapshot_check.json'), JSON.stringify(out, null, 1));
