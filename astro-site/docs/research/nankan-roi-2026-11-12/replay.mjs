#!/usr/bin/env node
/**
 * replay.mjs — 南関の予想取込（scripts/importPrediction.js）を、当時の keiba-data-shared の版で手元で作り直す（読み取りだけ）。
 *
 * 目的: 11 月と 12 月で予想の作り方が同じかを確かめ、独自指数（OWN_INDEX_V1・2026-11-28 開催から）の有無を入れ替えて
 *       同じ条件の買い目を作る。AK の取込コードをそのまま使い（写さない）、関数を外から呼べるように一時ファイルを作る。
 *
 * 使い方（astro-site で）:
 *   node docs/research/nankan-roi-2026-11-12/replay.mjs <rows.json> <out.json>
 *   rows.json は analyze.py が書く「レースごとの発走前の版」（date・venue・raceNumber・preCommitTime）
 * 環境変数: KDS=~/Projects/keiba-data-shared（git の履歴を読む・取得はしない）
 *
 * 出力: レースごとに { date, venue, raceNumber, kdsCommit, lines: { actual, ownOn, ownOff }, roles: {...} }
 *   actual = その開催日の本番設定（11-28 以降は独自指数あり）。発走前に公開された買い目と一致するかで再現の正しさを確かめる
 */
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import os from 'os';

const here = dirname(fileURLToPath(import.meta.url));
const astro = join(here, '../../..');
const KDS = process.env.KDS || join(os.homedir(), 'Projects/keiba-data-shared');
const [, , rowsPath, outPath] = process.argv;

// ── 1. 取込スクリプトの一時コピー（関数を export・独自指数の入口だけ差し替え可能に）
const srcPath = join(astro, 'scripts/importPrediction.js');
let src = readFileSync(srcPath, 'utf8');
const reps = [
  ['async function importPrediction(', 'export async function importPrediction('],
  ['function convertToLegacyFormat(', 'export function convertToLegacyFormat('],
  ['const ownIndexCtx = await loadOwnIndexContext(client, venue, date);',
   'const ownIndexCtx = await (globalThis.__replayOwnIndex ? globalThis.__replayOwnIndex(client, venue, date) : loadOwnIndexContext(client, venue, date));'],
];
for (const [a, b] of reps) {
  if (src.split(a).length !== 2) throw new Error(`置換できない: ${a}`);
  src = src.replace(a, b);
}
const tmp = join(astro, 'scripts/.replay-importPrediction.generated.mjs');
writeFileSync(tmp, src);
let mod, own;
try {
  mod = await import(pathToFileURL(tmp).href);
  own = await import(pathToFileURL(join(astro, 'scripts/lib/ownIndexApply.mjs')).href);
} finally {
  unlinkSync(tmp);
}

// ── 2. keiba-data-shared の特定の版を読むクライアント（sharedFetch と同じ形・ref は無視して固定の版を読む）
function gitOut(args) { return execFileSync('git', ['-C', KDS, ...args], { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); }
function localClient(sha) {
  const cache = new Map();
  return {
    async listDirectory(path, { required = true } = {}) {
      const key = `ls:${path}`;
      if (!cache.has(key)) {
        let out = '';
        try { out = gitOut(['ls-tree', `${sha}:${path}`]); } catch { out = null; }
        cache.set(key, out === null ? null : out.trim().split('\n').filter(Boolean).map((l) => {
          const [meta, name] = l.split('\t');
          return { name, path: `${path}/${name}`, type: meta.split(' ')[1] === 'tree' ? 'dir' : 'file' };
        }));
      }
      const v = cache.get(key);
      if (v === null && required) throw new Error(`not found ${path}`);
      return v;
    },
    async fetchJson(path, { required = true } = {}) {
      const key = `f:${path}`;
      if (!cache.has(key)) {
        let v = null;
        try { v = JSON.parse(gitOut(['show', `${sha}:${path}`])); } catch { v = null; }
        cache.set(key, v);
      }
      const v = cache.get(key);
      if (v === null && required) throw new Error(`not found ${path}`);
      return v;
    },
  };
}

// 独自指数を開催日に関係なく当てる（loadOwnIndexContext と同じ中身・日付の門だけ外す）
async function ownIndexForced(client, category, date) {
  const computerJSON = await own.loadComputerForDate(client, category, date);
  if (!computerJSON) return null;
  const jockeyStats = await own.loadJockeyStats(client, category, date);
  return { byVenue: own.computerHorseIndex(computerJSON), jockeyStats };
}

function kdsCommitAt(ts) {
  // その時刻（秒）以前で最後の keiba-data-shared の commit（取込が読んだ main と同じ）
  return gitOut(['rev-list', '-1', `--before=${ts}`, 'origin/main']).trim();
}

async function runDay(date, sha, modeOwn) {
  const client = localClient(sha);
  globalThis.__replayOwnIndex = modeOwn === 'on' ? ownIndexForced : modeOwn === 'off' ? async () => null : null;
  const log = console.log; console.log = () => {};
  try {
    const r = await mod.importPrediction(date, 'nankan', client);
    if (!r) return null;
    const out = new Map();
    for (const venueData of r.results) {
      const conv = mod.convertToLegacyFormat(venueData, date, r.horseDataMap);
      for (const p of conv.predictions) {
        out.set(`${conv.eventInfo.venue}|${Number(p.raceInfo.raceNumber)}`, {
          lines: p.bettingLines.umatan,
          roles: Object.fromEntries(p.horses.map((h) => [h.horseNumber, h.role])),
          ci: Object.fromEntries(p.horses.map((h) => [h.horseNumber, h.sourceComputerIndex ?? h.computerIndex])),
        });
      }
    }
    return out;
  } finally { console.log = log; globalThis.__replayOwnIndex = null; }
}

const rows = JSON.parse(readFileSync(rowsPath, 'utf8'));
const groups = new Map();
for (const r of rows) {
  const sha = kdsCommitAt(r.preCommitTime);
  const k = `${r.date}|${sha}`;
  if (!groups.has(k)) groups.set(k, { date: r.date, sha, rows: [] });
  groups.get(k).rows.push(r);
}
const result = [];
for (const g of groups.values()) {
  const variants = {};
  for (const m of ['actual', 'on', 'off']) variants[m] = await runDay(g.date, g.sha, m === 'actual' ? null : m);
  for (const r of g.rows) {
    const k = `${r.venue}|${r.raceNumber}`;
    result.push({
      date: r.date, venue: r.venue, raceNumber: r.raceNumber, kdsCommit: g.sha.slice(0, 8),
      lines: { actual: variants.actual?.get(k)?.lines ?? null, ownOn: variants.on?.get(k)?.lines ?? null, ownOff: variants.off?.get(k)?.lines ?? null },
      roles: { ownOn: variants.on?.get(k)?.roles ?? null, ownOff: variants.off?.get(k)?.roles ?? null },
      ci: variants.off?.get(k)?.ci ?? null,
    });
  }
  process.stderr.write(`${g.date} ${g.sha.slice(0, 8)} ${g.rows.length}R\n`);
}
writeFileSync(outPath, JSON.stringify(result, null, 1));
