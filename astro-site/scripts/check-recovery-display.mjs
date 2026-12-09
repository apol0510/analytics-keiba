#!/usr/bin/env node
/**
 * check-recovery-display.mjs — ビルド後の HTML で、回収率の表示形式（docs/ak-restore-202607.md §5・§8.1・MK 2026-12-07）を確かめる
 *
 *   node scripts/check-recovery-display.mjs [dist のパス]                  … dist の静的 HTML（prerender のページ・seo/・lp/）
 *   node scripts/check-recovery-display.mjs --html <ファイル> [--expect site|lesson|seo|pp|period] [--rel archive/jra/2026/11/]  … 取得済みの HTML 1 枚（確認用サイトの SSR ページ）
 *
 * 1. 見出しは「回収率」（「回収率（シミュレーション）」「回収率※」「（参考試算）」が無い）
 * 2. 見出し・数値の横・掲載欄の下に説明文が無い（「%（シミュレーション）」「%※」「参考試算」・掲載欄の下の段落が無い）
 * 3. 算定条件（data-recovery-footer）はページに 1 か所だけ・集計期間はその中に 1 回
 * 4. 表示値がデータから数えた値と一致（サイトの通算・入門講座の期間・記事の期間・配信全組・Premium Plus）
 * 回収率の算定条件を含むページだけを見る。1 件でも外れたら exit 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { umatanRecovery, umatanMonthToDateRecovery, archiveCardRecovery } from '../src/lib/results/recoveryMode.js';
import { buildMergedMonthData, splitMonthByBasis } from '../src/lib/archiveMonthlyView.js';
import { deliveredRecovery } from '../src/lib/results/deliveredRecovery.js';
import { flattenArchive, periodRecovery } from '../src/lib/results/periodRecovery.js';
import { staticRecoveryTokens } from '../src/lib/results/staticRecovery.js';
import { loadInputs } from './inject-static-recovery.mjs';
import { computeStats } from '../src/lib/premiumPlusResults.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function expectedValues(inputs = loadInputs(path.join(ROOT, 'src/data'))) {
  const entries = inputs.monthlySnapshots.flatMap(flattenArchive);
  const sum = (a, b) => [...a, ...b];
  return {
    site: {
      nankan: umatanRecovery(inputs.nankanEntries), jra: umatanRecovery(inputs.jraEntries),
      all: umatanRecovery(sum(inputs.nankanEntries, inputs.jraEntries)),
    },
    // トップ・無料予想の実績バナー・ショーケースは最新の開催日の月間累積回収率（月初からその日まで・MK 2026-12-09）
    days: [inputs.nankanEntries, inputs.jraEntries].map((list) => {
      const last = [...list].filter((e) => e?.date).sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
      return last ? umatanMonthToDateRecovery(list, last.date) : null;
    }).filter(Boolean),
    lesson: periodRecovery(entries, { from: '2025-10-01', to: '2025-12-31' }),
    lessonVenues: ['大井', '川崎', '船橋', '浦和'].map((venue) => periodRecovery(entries, { from: '2025-10-01', to: '2025-12-31', venue })).filter(Boolean),
    seo: periodRecovery(entries, { from: '2026-01-01', to: '2026-03-31' }),
    delivered: { nankan: deliveredRecovery(inputs.nankanEntries), jra: deliveredRecovery(inputs.jraEntries) },
    tokens: staticRecoveryTokens(inputs),
    inputs,
    pp: computeStats(JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/premiumPlusResults.json'), 'utf8'))).rate,
  };
}

/** 実績の年・月のカードの回収率の期待値（南関は旧基準の月も払戻だけで数える・中央は方式 C） */
export function cardExpected(market, year, month = null, dataDir = path.join(ROOT, 'src/data')) {
  if (market === 'jra') {
    const all = JSON.parse(fs.readFileSync(path.join(dataDir, 'archiveResultsJra.json'), 'utf8'));
    return umatanRecovery(all.filter((e) => String(e?.date || '').startsWith(month ? `${year}-${month}` : year)));
  }
  const archive = JSON.parse(fs.readFileSync(path.join(dataDir, 'archiveResults.json'), 'utf8'));
  const months = new Set(archive.filter((e) => String(e?.date || '').startsWith(`${year}-`)).map((e) => e.date.slice(5, 7)));
  for (const f of fs.readdirSync(dataDir)) { const m = /^archiveResults_(\d{4})-(\d{2})\.json$/.exec(f); if (m && m[1] === year) months.add(m[2]); }
  const cur = []; const leg = [];
  for (const m of [...months].filter((x) => !month || x === month)) {
    const p = path.join(dataDir, `archiveResults_${year}-${m}.json`);
    const snap = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
    const s = splitMonthByBasis(buildMergedMonthData(archive, snap, year, m), year, m);
    cur.push(...s.current); leg.push(...s.legacy);
  }
  return archiveCardRecovery(cur.length ? cur : leg);
}

/** 実績の一覧・年のページのカード（<a href="/archive/<市場>/<年>/[<月>/]" class="year-card|month-card">）の回収率を照合 */
export function cardProblems(html) {
  const problems = [];
  const re = /<a href="\/archive\/(nankan|jra)\/(\d{4})\/(?:(\d{2})\/)?" class="(year-card|month-card)"/g;
  const starts = [...html.matchAll(re)];
  starts.forEach((m, i) => {
    const block = html.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : html.indexOf('</a>', m.index) + 4);
    const v = /stat-value[^"]*"[^>]*>\s*([\d.]+)%\s*<\/div>\s*<div class="(?:year|month)-stat-label"[^>]*>(?:年間)?回収率<\/div>/.exec(block);
    const ex = cardExpected(m[1], m[2], m[3] || null);
    const label = `${m[1]} ${m[2]}${m[3] ? `-${m[3]}` : ''}`;
    if (ex && !v) problems.push(`5: ${label} のカードに回収率が無い`);
    else if (!ex && v) problems.push(`5: ${label} は計算できないのに回収率がある`);
    else if (ex && ![String(ex.percent), ex.percent1].includes(v[1])) problems.push(`5: ${label} の回収率 ${v[1]}% が計算値（${ex.percent1}%）と違う`);
  });
  return { problems, cards: starts.length };
}

const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ');

/** 1 枚の HTML の問題の一覧（空なら合格） */
export function checkHtml(html, kind, ex, rel = '') {
  const problems = [];
  const visible = html.replace(/<!--[\s\S]*?-->/g, '');
  const footers = visible.match(/<section[^>]*\bdata-recovery-footer\b/g) || [];
  if (footers.length === 0) return ['3: 算定条件が無い'];
  if (footers.length > 1) problems.push(`3: 算定条件が ${footers.length} か所`);
  const footer = /<section[^>]*\bdata-recovery-footer\b[\s\S]*?<\/section>/.exec(visible);
  const ft = text(footer[0]);
  const t = text(html);
  const body = t.replace(ft, '');
  if (/回収率(（シミュレーション）|※|（参考試算）)/.test(t)) problems.push('1: 見出しの括弧書き・※');
  // 数値と同じ要素の中（改行をまたがない）。7/31 版の段落（「※ 以下の統計データは…」）は別の要素なので対象外
  if (/%[ \t　]*(（シミュレーション）|※)/.test(t)) problems.push('2: 数値の横の文言');
  if (/参考試算|計算値（シミュレーション）/.test(body) || /class="recovery-(subnote|condition)"/.test(visible)) problems.push('2: 掲載欄の下の説明文');
  if (/参考試算/.test(ft)) problems.push('2: 算定条件に「参考試算」');
  if (kind !== 'pp' && (ft.match(/集計期間/g) || []).length !== 1) problems.push('3: 集計期間が算定条件に 1 回ではない');
  for (const [label, d] of kind === 'pp' ? [] : [['南関', ex.delivered.nankan], ['中央', ex.delivered.jra]]) {
    if (d && !ft.includes(`${label} ${d.percent1}%`)) problems.push(`4: 配信全組（${label} ${d.percent1}%）が算定条件に無い`);
  }
  if (/%%AK:/.test(html)) problems.push('4: 差し込みの目印が残っている');
  if (kind === 'pp') {
    if (ex.pp?.available && !body.includes(`${ex.pp.roi}%`)) problems.push(`4: Premium Plus の回収率（${ex.pp.roi}%）が無い`);
    if (!/Premium Plus: 配信した 1 鞍の買い目/.test(ft)) problems.push('3: Premium Plus の算定が算定条件に無い');
  }
  if (/^archive\/(nankan|jra)\/((\d{4})\/)?(index\.html)?$/.test(rel)) problems.push(...cardProblems(html).problems);
  if (kind === 'lesson') {
    const vals = [ex.lesson, ...ex.lessonVenues].map((r) => `${r.percent1}%`);
    if (!vals.some((v) => t.includes(v))) problems.push(`4: 入門講座の回収率（${vals.join('・')}）が無い`);
  }
  if (kind === 'seo') {
    if (/251%|976,060/.test(t)) problems.push('4: 記録の点数による値');
    if (/回収率\s*\d+%/.test(t) && !t.includes(`${ex.seo.percent}%`)) problems.push(`4: 記事の回収率 ${ex.seo.percent}% が無い`);
  }
  if (kind === 'period') {
    // 実績の年・月のページ: その期間の回収率（archive から数えた値）が出ていること
    const m = PERIOD_PAGE.exec(rel);
    const list = m && (m[1] === 'jra' ? ex.inputs.jraEntries : ex.inputs.nankanEntries);
    const r = list && umatanRecovery(list.filter((e) => String(e?.date || '').startsWith(m[3] ? `${m[2]}-${m[3]}` : m[2])));
    if (!r) problems.push('3: 回収率の無い期間のページに算定条件がある');
    else if (![`${r.percent1}%`, `${r.percent}%`].some((v) => body.includes(v))) problems.push(`4: この期間の回収率（${r.percent1}%）が無い`);
  }
  if (kind === 'site') {
    // サイトの通算（RECOVERY_ALL / 南関 / 中央）のどれかと同じ値が出ていること（記事・コース解説・トップのカード）
    const shown = [ex.site.nankan, ex.site.jra, ex.site.all, ...ex.days].filter(Boolean).flatMap((r) => [`${r.percent}%`, `${r.percent1}%`]);
    if (!shown.some((v) => body.includes(v))) problems.push(`4: サイトの通算の回収率（${shown.join('・')}）が無い`);
  }
  return problems;
}

/** 実績の年・月のページ（archive/<市場>/<年>/[<月>/]） */
export const PERIOD_PAGE = /^archive\/(nankan|jra)\/(\d{4})\/(?:(\d{2})\/)?(index\.html)?$/;
export const kindOf = (rel, html = '') => (rel.startsWith('beginner/') ? 'lesson'
  : (rel.startsWith('seo/') || rel.startsWith('lp/')) ? 'seo'
    : PERIOD_PAGE.test(rel) ? 'period'
      : !/data-recovery-footer-item="[^"]*"[^>]*>(?!Premium Plus)/.test(html) ? 'pp' : 'site');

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
    const kind = args.includes('--expect') ? args[args.indexOf('--expect') + 1] : 'site';
    const rel = args.includes('--rel') ? args[args.indexOf('--rel') + 1] : '';
    report(args[1], checkHtml(fs.readFileSync(args[1], 'utf8'), kind, ex, rel));
  } else {
    const dist = path.resolve(args[0] || path.join(ROOT, 'dist'));
    for (const f of walk(dist)) {
      const html = fs.readFileSync(f, 'utf8');
      if (!html.includes('data-recovery-footer')) continue;
      const rel = path.relative(dist, f);
      report(rel, checkHtml(html, kindOf(rel, html), ex, rel));
    }
  }
  console.log(`check-recovery-display: ${checked} pages・NG ${failed}`);
  process.exit(failed || checked === 0 ? 1 : 0);
}
