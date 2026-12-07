#!/usr/bin/env node
/**
 * check-sales-wording.mjs — ビルド後の dist の全販売ページに、外した文言・AI 特有の定型句が無いことを確かめる
 * （docs/ak-restore-202607.md §8.1・MK 2026-12-07）。一覧は src/lib/copy/customerFacingWording.js の 1 か所。
 *
 *   node scripts/check-sales-wording.mjs [dist のパス]
 *   node scripts/check-sales-wording.mjs --html <ファイル>…   … 取得済みの HTML（確認用サイトの SSR ページ）
 * 管理画面（admin）は対象外。画面に出る文字だけを見る（script・style・コメントは対象外）。1 件でもあれば exit 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SALES_WORDING, findWording } from '../src/lib/copy/customerFacingWording.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const visibleText = (html) => String(html)
  .replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ');

/** 画面に出る文字の問題（内部用語 INTERNAL_WORDING は例外の一覧と合わせて customerFacingInternalWording.guard.test.mjs が見る） */
export function checkPage(html) {
  return findWording(visibleText(html), SALES_WORDING).map((h) => `${h.what}（該当: "${h.hit}"）`);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const base = args[0] === '--html' ? null : path.resolve(args[0] || path.join(ROOT, 'dist'));
  const targets = base ? walk(base).filter((f) => !/(^|\/)admin[-/.]/.test(path.relative(base, f))) : args.slice(1);
  let ng = 0;
  for (const f of targets) {
    const problems = checkPage(fs.readFileSync(f, 'utf8'));
    if (problems.length) { ng += 1; console.log(`NG ${base ? path.relative(base, f) : f}: ${problems.join(' / ')}`); }
  }
  console.log(`check-sales-wording: ${targets.length} pages・NG ${ng}`);
  process.exit(ng || targets.length === 0 ? 1 : 0);
}
