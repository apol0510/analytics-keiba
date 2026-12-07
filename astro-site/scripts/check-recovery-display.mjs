#!/usr/bin/env node
/**
 * check-recovery-display.mjs — ビルド後の HTML で、回収率の表示形式（MK 2026-12-07 最終指示）の 5 点を確かめる
 *
 *   node scripts/check-recovery-display.mjs [dist のパス]                  … dist の静的 HTML（prerender のページ・seo/・lp/）
 *   node scripts/check-recovery-display.mjs --html <ファイル> [--expect site|lesson|seo]  … 取得済みの HTML 1 枚（確認用サイトの SSR ページ）
 *
 * 1. 見出しは「回収率」のまま（「回収率（シミュレーション）」「回収率※」「（参考試算）」が無い）
 * 2. 数値の横に文言が無い（「%（シミュレーション）」「%※」が無い）
 * 3. 「払戻確定後の参考試算」がある
 * 4. 最下部の算定条件（data-recovery-footer）に 3 項目
 * 5. 値がデータから数えた値と一致（サイトの通算・入門講座の期間・記事の期間・配信全組）
 * 回収率の算定条件（data-recovery-footer）を含むページだけを見る。1 件でも外れたら exit 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { umatanRecovery, umatanDayRecovery } from '../src/lib/results/recoveryMode.js';
import { deliveredRecovery } from '../src/lib/results/deliveredRecovery.js';
import { flattenArchive, periodRecovery } from '../src/lib/results/periodRecovery.js';
import { staticRecoveryTokens } from '../src/lib/results/staticRecovery.js';
import { loadInputs } from './inject-static-recovery.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function expectedValues(inputs = loadInputs(path.join(ROOT, 'src/data'))) {
  const entries = inputs.monthlySnapshots.flatMap(flattenArchive);
  const sum = (a, b) => [...a, ...b];
  return {
    site: {
      nankan: umatanRecovery(inputs.nankanEntries), jra: umatanRecovery(inputs.jraEntries),
      all: umatanRecovery(sum(inputs.nankanEntries, inputs.jraEntries)),
    },
    // 無料予想の実績バナーは最新の開催日の 1 日分
    days: [inputs.nankanEntries, inputs.jraEntries].map((list) => {
      const last = [...list].filter((e) => e?.date).sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
      return last ? umatanDayRecovery(last) : null;
    }).filter(Boolean),
    lesson: periodRecovery(entries, { from: '2025-10-01', to: '2025-12-31' }),
    lessonVenues: ['大井', '川崎', '船橋', '浦和'].map((venue) => periodRecovery(entries, { from: '2025-10-01', to: '2025-12-31', venue })).filter(Boolean),
    seo: periodRecovery(entries, { from: '2026-01-01', to: '2026-03-31' }),
    delivered: { nankan: deliveredRecovery(inputs.nankanEntries), jra: deliveredRecovery(inputs.jraEntries) },
    tokens: staticRecoveryTokens(inputs),
  };
}

const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ');

/** 1 枚の HTML の問題の一覧（空なら合格） */
export function checkHtml(html, kind, ex) {
  const problems = [];
  const visible = html.replace(/<!--[\s\S]*?-->/g, '');
  const footer = /data-recovery-footer[\s\S]*?<\/(section|ul)>/.exec(visible);
  if (!footer) return ['最下部の算定条件が無い'];
  const t = text(html);
  if (/回収率(（シミュレーション）|※|（参考試算）)/.test(t)) problems.push('1: 見出しの括弧書き・※');
  if (/%\s*(（シミュレーション）|※)/.test(t)) problems.push('2: 数値の横の文言');
  // 静的な記事は数値の欄（KPI・累計収支・月別の図・収支ログ）があるページだけ。見出し・本文の一語は最下部の算定条件で扱う
  const hasBlock = kind !== 'seo' || /class="kpi-(row|grid)"|TOTAL PROFIT|回収率の推移|直近の収支ログ/.test(html);
  if (hasBlock && !t.includes('払戻確定後の参考試算')) problems.push('3: 「払戻確定後の参考試算」が無い');
  const items = (visible.match(/data-recovery-footer-item="\d"/g) || []).length;
  if (items !== 3) problems.push(`4: 算定条件が ${items} 項目`);
  const ft = text(footer[0]);
  for (const [label, d] of [['南関', ex.delivered.nankan], ['中央', ex.delivered.jra]]) {
    if (d && !ft.includes(`${label} ${d.percent1}%`)) problems.push(`5: 配信全組（${label} ${d.percent1}%）が算定条件に無い`);
  }
  if (/%%AK:/.test(html)) problems.push('5: 差し込みの目印が残っている');
  if (kind === 'lesson') {
    const vals = [ex.lesson, ...ex.lessonVenues].map((r) => `${r.percent1}%`);
    if (!vals.some((v) => t.includes(v))) problems.push(`5: 入門講座の回収率（${vals.join('・')}）が無い`);
  }
  if (kind === 'seo') {
    if (/251%|976,060/.test(t)) problems.push('5: 記録の点数による値');
    if (/回収率\s*\d+%/.test(t) && !t.includes(`${ex.seo.percent}%`)) problems.push(`5: 記事の回収率 ${ex.seo.percent}% が無い`);
  }
  if (kind === 'site') {
    // サイトの通算（RECOVERY_ALL / 南関 / 中央）のどれかと同じ値が出ていること（記事・コース解説・トップのカード）
    const shown = [ex.site.nankan, ex.site.jra, ex.site.all, ...ex.days].filter(Boolean).flatMap((r) => [`${r.percent}%`, `${r.percent1}%`]);
    if (!shown.some((v) => t.replace(ft, '').includes(v))) problems.push(`5: サイトの通算の回収率（${shown.join('・')}）が無い`);
  }
  return problems;
}

const kindOf = (rel) => (rel.startsWith('beginner/') ? 'lesson' : (rel.startsWith('seo/') || rel.startsWith('lp/')) ? 'seo' : 'site');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const ex = expectedValues();
  let failed = 0; let checked = 0;
  const report = (name, problems) => {
    checked += 1;
    if (problems.length) { failed += 1; console.log(`NG ${name}: ${problems.join(' / ')}`); }
  };
  if (args[0] === '--html') {
    const kind = args[args.indexOf('--expect') + 1] || 'site';
    report(args[1], checkHtml(fs.readFileSync(args[1], 'utf8'), kind, ex));
  } else {
    const dist = path.resolve(args[0] || path.join(ROOT, 'dist'));
    for (const f of walk(dist)) {
      const html = fs.readFileSync(f, 'utf8');
      if (!html.includes('data-recovery-footer')) continue;
      const rel = path.relative(dist, f);
      report(rel, checkHtml(html, kindOf(rel), ex));
    }
  }
  console.log(`check-recovery-display: ${checked} pages・NG ${failed}`);
  process.exit(failed || checked === 0 ? 1 : 0);
}
