#!/usr/bin/env node
/**
 * inject-static-recovery.mjs — ビルド後に dist の静的ページ（seo/・lp/）へ回収率・収支・算定条件を差し込む
 * （src/lib/results/staticRecovery.js・MK 2026-12-07 方式 C）。値は毎回 src/data から数える。
 * 目印が残る・データが無いときは失敗させる（古い値のまま公開しない）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { staticRecoveryTokens, applyStaticRecovery } from '../src/lib/results/staticRecovery.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'src/data');
const DIST = path.resolve(process.argv[2] || path.join(ROOT, 'dist'));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

export function loadInputs(dataDir = DATA) {
  const monthlySnapshots = fs.readdirSync(dataDir)
    .filter((f) => /^archiveResults_\d{4}-\d{2}\.json$/.test(f)).sort()
    .map((f) => readJson(path.join(dataDir, f)));
  return {
    monthlySnapshots,
    nankanEntries: readJson(path.join(dataDir, 'archiveResults.json')),
    jraEntries: readJson(path.join(dataDir, 'archiveResultsJra.json')),
  };
}

export function targetFiles(dist) {
  const out = [];
  const seo = path.join(dist, 'seo');
  if (fs.existsSync(seo)) {
    for (const d of fs.readdirSync(seo)) {
      const f = path.join(seo, d, 'index.html');
      if (fs.existsSync(f)) out.push(f);
    }
  }
  const lp = path.join(dist, 'lp', 'index.html');
  if (fs.existsSync(lp)) out.push(lp);
  return out.sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const tokens = staticRecoveryTokens(loadInputs());
  let changed = 0;
  for (const f of targetFiles(DIST)) {
    const before = fs.readFileSync(f, 'utf8');
    const after = applyStaticRecovery(before, tokens);
    if (after !== before) { fs.writeFileSync(f, after); changed += 1; }
  }
  console.log(`inject-static-recovery: ${changed} files（回収率 ${tokens['seo.percent1']}%・収支 +${tokens['seo.profit']}円）`);
}
