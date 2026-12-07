/**
 * submissionSuccessVisible.test.mjs — 送信後の「受け付けました」をフォームと一緒に隠さない
 *
 * ## 2026-12-07 顧客視点の最終検査（復元仕様 §8.1）
 *
 * 料金ページ等の振込報告フォームは、完了の文言の置き場（#formMessage）がフォームの**中**にある。
 * `showSuccessScreen` はフォームを `display: none` にするので、文言も一緒に隠れ、
 * 送信しても画面に何も出なかった（申込は届いているのに、お客様には完了が分からない）。
 * 文言がフォームの中にあるときは、フォームの直後へ移してから隠す。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../../public/js/submission-result.js', import.meta.url).pathname, 'utf8');

function load() {
  const win = {};
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const doc = { getElementById: () => null, head: { appendChild: () => {} }, createElement: () => ({ setAttribute() {}, appendChild() {} }), createTextNode: () => ({}) };
  new Function('window', 'localStorage', 'document', src)(win, storage, doc);
  return win.SubmissionResult;
}

/** 最小の DOM: parent > [form > [message]] */
function fakeDom() {
  const parent = { children: [], insertBefore(node, ref) {
    const from = node.parentNode; if (from) from.children = from.children.filter((c) => c !== node);
    const i = ref ? this.children.indexOf(ref) : this.children.length;
    this.children.splice(i < 0 ? this.children.length : i, 0, node); node.parentNode = this;
  } };
  const message = { style: {}, className: 'form-message', classList: { add() {} }, innerHTML: '', parentNode: null, scrollIntoView() {} };
  const form = { style: {}, children: [message], parentNode: parent, nextSibling: null, contains: (n) => form.children.includes(n) };
  message.parentNode = form;
  parent.children.push(form);
  return { parent, form, message };
}

test('完了の文言がフォームの中にあっても、フォームを隠す前に外へ出す（送信後に完了が見える）', () => {
  const SR = load();
  const { parent, form, message } = fakeDom();
  SR.showSuccessScreen({ formEl: form, messageEl: message, options: { title: '入金完了のご報告を受け付けました' } });
  assert.equal(form.style.display, 'none', 'フォームは隠す');
  assert.equal(message.style.display, 'block', '文言は出す');
  assert.ok(!form.children.includes(message), '文言が隠したフォームの中に残っている');
  assert.equal(message.parentNode, parent, 'フォームの外（同じ親）へ移す');
  assert.ok(parent.children.indexOf(message) > parent.children.indexOf(form), 'フォームの直後に置く');
  assert.match(message.innerHTML, /受け付けました/);
});

test('文言がフォームの外にあるページ（お問い合わせ等）は位置を変えない', () => {
  const SR = load();
  const { parent, form } = fakeDom();
  const outside = { style: {}, className: '', classList: { add() {} }, innerHTML: '', parentNode: parent, scrollIntoView() {} };
  parent.children.push(outside);
  SR.showSuccessScreen({ formEl: form, messageEl: outside, options: {} });
  assert.equal(outside.parentNode, parent);
  assert.equal(parent.children.indexOf(outside), 1);
});
