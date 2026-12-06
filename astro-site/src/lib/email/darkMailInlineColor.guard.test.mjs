// 濃い背景のメールは、文字を持つ要素ごとに文字色をインラインで持つ（MK 2026-12-05）。
// Yahoo!メール・Gmail は <body> の style を捨てるため、body だけに色を置くと濃い背景の上で既定の黒文字になり読めない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const DARK_MAILS = ['netlify/functions/confirm-bank-payment.js'];

for (const file of DARK_MAILS) {
  test(`${file}: p・td が文字色をインラインで持つ`, () => {
    const src = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
    const html = src.slice(src.indexOf('<!DOCTYPE html>'), src.indexOf('</html>'));
    assert.ok(html.length > 0, 'HTML テンプレートがある');
    const opens = html.match(/<(p|td)[ >][^>]*>/g) ?? [];
    assert.ok(opens.length > 0);
    for (const o of opens) assert.match(o, /style="[^"]*color:/, o);
  });
}
