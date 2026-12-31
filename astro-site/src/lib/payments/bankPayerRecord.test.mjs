/** node --test src/lib/payments/bankPayerRecord.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { buildBankPayerRecord, saveBankPayer } from './bankPayerRecord.js';

const app = { transferName: ' ﾔﾏﾀﾞ　タロウ ', transferDate: '2026-12-23', amount: 4980, planName: 'Light', planType: 'Monthly' };

test('名義・金額・日付・プランだけを控える（メールは入らない）', () => {
  const r = buildBankPayerRecord({ ...app, email: 'a@example.test', nowMs: 0 });
  assert.deepEqual(r, { v: 1, name: 'ヤマダ タロウ', date: '2026-12-23', amount: 4980, plan: 'Light', planType: 'Monthly', at: '1970-01-01T00:00:00.000Z' });
});

test('照合に使えない申込は控えない', () => {
  for (const bad of [{ transferName: '' }, { amount: NaN }, { amount: 0 }, { transferDate: '12/23' }, { planType: null }]) {
    assert.equal(buildBankPayerRecord({ ...app, ...bad, nowMs: 0 }), null);
  }
});

test('保存先が使えなくても例外を投げない', async () => {
  const saved = [];
  assert.equal(await saveBankPayer({ recordId: 'recA', ...app, store: { setJSON: async (k, v) => { saved.push([k, v.amount]); } } }), true);
  assert.deepEqual(saved, [['recA', 4980]]);
  assert.equal(await saveBankPayer({ recordId: 'recA', ...app, store: { setJSON: async () => { throw new Error('down'); } } }), false);
  assert.equal(await saveBankPayer({ recordId: 'recA', ...app, event: {} }), false);
});

test('振込の報告フォームは、お名前とは別にカタカナの名義を受け取る', () => {
  const pages = execSync('grep -rl "transferName:" src/pages', { encoding: 'utf8' }).trim().split('\n')
    .filter((p) => !/premium-plus-v2|offer\/index/.test(p)); // Plus は別の台帳・offer は元から名義欄がある
  assert.ok(pages.length >= 10);
  for (const p of pages) {
    const s = readFileSync(p, 'utf8');
    assert.match(s, /id="transferName"[^>]*required/, p);
    assert.match(s, /transferName: document\.getElementById\('transferName'\)\.value/, p);
  }
});

test('控えは Airtable へ反映できた申込（通常・本人の確定）でだけ残す', () => {
  const s = readFileSync('netlify/functions/bank-transfer-application.js', 'utf8');
  assert.equal((s.match(/await saveBankPayer\(/g) || []).length, 2);
  assert.ok(s.indexOf('本人の確定により申込内容を反映') < s.lastIndexOf('await saveBankPayer('));
});
