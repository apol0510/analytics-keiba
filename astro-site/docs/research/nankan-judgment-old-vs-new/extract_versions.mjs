#!/usr/bin/env node
/**
 * 南関 馬単の的中判定を、当時の commit のコードのまま取り出す（読み取りだけ・2026-12-08 MK 指示）。
 *
 *   node extract_versions.mjs <AK の git checkout> <出力先>
 *
 * - 判定の関数は `git show <commit>:<path>` の本文から切り出して、書き換えずに保存する（再実装しない）。
 * - 2026-11-04 以降の版はモジュール（umatanHit.js・payoutHit.js・freeBoardLive.js）をそのまま保存する。
 * - 取込（importResults.js の verifyResults）の「的中なら払戻表の先頭行の払戻」「払戻表で判定（settleUmatanRace）」は
 *   各版の judge.mjs に、その版の該当行と同じ式で書く（下の payout の説明）。
 * - 2026-05-19 より前（4 月時点）のコードは AK の git に無い（AK の履歴は 2026-05-19 の自動取込から始まる）。
 *   4 月の判定は、2026-05-19 時点の archive の 4 月分が v1 の判定と一致するかで確かめる（compare.mjs）。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , AK, OUT] = process.argv;
if (!AK || !OUT) {
  console.error('usage: node extract_versions.mjs <AK checkout> <out dir>');
  process.exit(2);
}

const git = (...a) => execFileSync('git', ['-C', AK, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const show = (commit, path) => git('show', `${commit}:${path}`);
const blob = (commit, path) => git('rev-parse', `${commit}:${path}`).trim();

/** 版の一覧（実績の取込 = archive の判定。live は無料ページの LIVE 速報） */
export const VERSIONS = [
  { id: 'v1', from: '2026-05-19 以前〜2026-07-01', commit: '208880dd', kind: 'inline', path: 'astro-site/scripts/importResults.js', fn: 'checkUmatanHit', payout: 'head',
    note: 'AK の git で最も古い版（2026-05-19）。本線＋抑え・区切り記号に関係なく表裏・着順は results の先頭 2 頭・払戻は払戻表の先頭行' },
  { id: 'v2', from: '2026-07-02（#118）', commit: '4eb13da2', kind: 'inline', path: 'astro-site/scripts/importResults.js', fn: 'checkUmatanHit', payout: 'head',
    note: '本線だけ（抑えを外す）・区切り記号に関係なく表裏' },
  { id: 'v3', from: '2026-07-09（c8b47a8f）〜11-03・7/31 版 e015f703 も同じ', commit: 'c8b47a8f', kind: 'inline', path: 'astro-site/scripts/importResults.js', fn: 'checkUmatanHit', payout: 'head',
    note: '本線だけ・→ は一方向（メインの裏目は外れ）' },
  { id: 'v3m', from: '2026-11-04（#860・umatanHit.js へ移動）', commit: 'a3357481', kind: 'module', files: ['umatanHit.js'], fn: 'checkUmatanHit', payout: 'head',
    note: 'v3 をモジュールへ移しただけ' },
  { id: 'v4', from: '2026-11-06（#868）', commit: '27fda439', kind: 'module', files: ['umatanHit.js'], fn: 'checkUmatanHitWithOsae', payout: 'head',
    note: '本線＋抑え・→ は一方向' },
  { id: 'v5', from: '2026-11-19（#903）', commit: 'adbc9f90', kind: 'module', files: ['umatanHit.js', 'payoutHit.js'], payout: 'table',
    note: 'v4 の範囲を確定払戻表で判定・払戻は買っていた組の合計（同着）' },
  { id: 'v6', from: '2026-12-08（#980・今の main）', commit: '1f8e32bb', kind: 'module', files: ['umatanHit.js', 'payoutHit.js'], payout: 'table',
    note: '実績の判定は v5 と同じ（#980 は LIVE と三連複の修正）' },
  { id: 'live_v3m', from: 'LIVE 速報 2026-11-04〜12-07', commit: '7b5cab46', kind: 'live',
    note: '無料ページの LIVE の ✅（freeBoardLive.judgeHit）。本線だけ・→ は一方向・着順の 1・2 着・同着は判定しない' },
  { id: 'live_v6', from: 'LIVE 速報 2026-12-08〜（#980）', commit: '1f8e32bb', kind: 'live',
    note: '本線＋抑え（実績と同じ関数）・同着は判定しない' },
];

function cutFunction(src, name) {
  const re = new RegExp(`(?:export\\s+)?function\\s+${name}\\s*\\(`);
  const m = re.exec(src);
  if (!m) throw new Error(`function ${name} not found`);
  let i = src.indexOf('{', m.index);
  let depth = 0;
  for (let j = i; j < src.length; j += 1) {
    if (src[j] === '{') depth += 1;
    else if (src[j] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(m.index, j + 1).replace(/^export\s+/, '');
    }
  }
  throw new Error(`function ${name} not closed`);
}

const HEAD_SETTLE = (importLine) => `
// 取込（importResults.js verifyResults）と同じ式:
//   const hits = bettingLines.filter(line => ${importLine});
//   const umatanPayout = race.payouts?.umatan?.[0] || null;  isHit: hits.length > 0  /  umatan.payout: umatanPayout?.payout || null
export function settle(bettingLines, race) {
  const hits = (bettingLines || []).filter((line) => JUDGE(line, race));
  const head = race.payouts?.umatan?.[0] || null;
  return { isHit: hits.length > 0, hitLines: hits, payout: hits.length > 0 ? (head?.payout || null) : null, combination: head?.combination || null };
}
`;

mkdirSync(OUT, { recursive: true });
const manifest = [];
for (const v of VERSIONS) {
  const dir = join(OUT, 'versions', v.id);
  mkdirSync(dir, { recursive: true });
  const info = { ...v, files: [] };
  if (v.kind === 'inline') {
    const src = show(v.commit, v.path);
    const text = cutFunction(src, v.fn);
    writeFileSync(join(dir, 'fn.mjs'),
      `// ${v.commit}:${v.path}（blob ${blob(v.commit, v.path).slice(0, 10)}）の function ${v.fn} を書き換えずに切り出したもの\nexport ${text}\n`);
    writeFileSync(join(dir, 'judge.mjs'),
      `import { ${v.fn} as JUDGE } from './fn.mjs';\n${HEAD_SETTLE(`${v.fn}(line, race)`)}`);
    info.files.push({ path: v.path, blob: blob(v.commit, v.path) });
  } else if (v.kind === 'module') {
    for (const f of v.files) {
      const p = `astro-site/src/lib/results/${f}`;
      writeFileSync(join(dir, f), show(v.commit, p));
      info.files.push({ path: p, blob: blob(v.commit, p) });
    }
    if (v.payout === 'head') {
      writeFileSync(join(dir, 'judge.mjs'), `import { ${v.fn} as JUDGE } from './umatanHit.js';\n${HEAD_SETTLE(`${v.fn}(line, race)`)}`);
    } else {
      writeFileSync(join(dir, 'judge.mjs'), `import { checkUmatanHitWithOsae } from './umatanHit.js';
import { settleUmatanRace } from './payoutHit.js';
// 取込（importResults.js）と同じ: const settled = settleUmatanRace(bettingLines, race, checkUmatanHitWithOsae)
export function settle(bettingLines, race) {
  const s = settleUmatanRace(bettingLines, race, checkUmatanHitWithOsae);
  return { isHit: s.isHit, hitLines: s.hitLines, payout: s.isHit ? s.umatan.payout : null, combination: s.umatan.combination };
}
`);
    }
  } else if (v.kind === 'live') {
    mkdirSync(join(dir, 'results'), { recursive: true });
    for (const p of ['astro-site/src/lib/freeBoardLive.js', 'astro-site/src/lib/results/umatanHit.js']) {
      writeFileSync(join(dir, p.replace('astro-site/src/lib/', '')), show(v.commit, p));
      info.files.push({ path: p, blob: blob(v.commit, p) });
    }
    writeFileSync(join(dir, 'judge.mjs'), `import { judgeHit } from './freeBoardLive.js';
// LIVE は着順の 1・2 着（top2）だけで判定し、同着・読めないページは判定しない（freeBoardLive.js の説明どおり）
export function settle(bettingLines, race, top2) {
  if (!top2) return { isHit: null, hitLines: [], payout: null };
  const h = judgeHit(bettingLines, top2);
  return { isHit: h, hitLines: [], payout: null };
}
`);
  }
  manifest.push(info);
}
// 版どうしの同一性（判定の本文が同じ版）
const same = [];
const e015 = blob('e015f703', 'astro-site/scripts/importResults.js');
same.push({ note: '7/31 版 e015f703 の importResults.js は c8b47a8f と同じ blob', equal: e015 === blob('c8b47a8f', 'astro-site/scripts/importResults.js') });
same.push({ note: '2026-05-19〜05-23 の起点（208880dd・68caf96b・c396cf16）は同じ blob', equal: ['68caf96b', 'c396cf16'].every((c) => blob(c, 'astro-site/scripts/importResults.js') === blob('208880dd', 'astro-site/scripts/importResults.js')) });
same.push({ note: 'v5（adbc9f90）と v6（1f8e32bb）の umatanHit.js・payoutHit.js は同じ blob', equal: ['umatanHit.js', 'payoutHit.js'].every((f) => blob('adbc9f90', `astro-site/src/lib/results/${f}`) === blob('1f8e32bb', `astro-site/src/lib/results/${f}`)) });
writeFileSync(join(OUT, 'versions', 'manifest.json'), JSON.stringify({ versions: manifest, same }, null, 1));
console.log(JSON.stringify(same, null, 1));
console.log(`wrote ${manifest.length} versions to ${join(OUT, 'versions')}`);
