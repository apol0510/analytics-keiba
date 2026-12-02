/**
 * sendgridEdgeLedger.guard.test.mjs — Edge 前段の**配線**を実ファイル検査で固定する。
 *
 * - SendGrid に登録した URL（/.netlify/functions/sendgrid-webhook）の前に置く（URL を変えない）
 * - Function へ渡すときは元の request をそのまま渡す（body を読むのは clone から）
 * - 判定・書き込みは単一源 `sendgridEdgeLedger.js`。Edge 側で再実装しない
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const TOML = read('../../../netlify.toml');
const EDGE = read('../../../netlify/edge-functions/sendgrid-webhook-edge.ts');
const CODE = EDGE.replace(/^\s*\/\/.*$/gm, '');

test('netlify.toml: Edge は Function と同じ URL に置く', () => {
  assert.match(TOML, /\[\[edge_functions\]\]\s*\n\s*function = "sendgrid-webhook-edge"\s*\n\s*path = "\/\.netlify\/functions\/sendgrid-webhook"/);
});

test('Edge: body は clone から読み、Function へは元の request をそのまま渡す', () => {
  assert.ok(/request\.clone\(\)\.arrayBuffer\(\)/.test(CODE), 'clone から読んでいない');
  assert.ok(!/request\.(text|json|arrayBuffer)\(\)/.test(CODE), '元の request の body を消費している');
  assert.ok(/await context\.next\(\)/.test(CODE), 'Function へ渡す経路が無い');
  assert.ok(!/context\.next\(\s*new Request/.test(CODE), 'request を作り直している（ヘッダ・body が変わりうる）');
});

test('Edge: 判定・署名検証は単一源を使う（再実装しない）', () => {
  assert.ok(/from '\.\.\/\.\.\/src\/lib\/webhooks\/sendgridEdgeLedger\.js'/.test(CODE));
  assert.ok(!/subtle\.verify|createVerify/.test(CODE));
});

test('Edge: 想定外の例外は Function へ渡す（握り潰して 200 を返さない）・Function は 1 回だけ起動する', () => {
  const catchIdx = CODE.lastIndexOf('} catch {');
  assert.ok(catchIdx > -1);
  const after = CODE.slice(catchIdx);
  assert.ok(/await context\.next\(\)/.test(after), 'catch の後に Function へ渡していない');
  // POST の経路で context.next() を呼ぶのは try の外の 1 か所だけ
  const postPath = CODE.slice(CODE.indexOf("if (request.method !== 'POST')") + 1);
  assert.equal((postPath.match(/context\.next\(/g) || []).length - 1, 1, 'POST で Function を 2 回起動しうる');
});
