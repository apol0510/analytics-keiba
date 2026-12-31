/** 大井 1200m の記事の数字が、集計の表（ooi1200Stats.mjs）と一致することを固定する */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PERIOD, TOP3_POPULARITY_WIN_RACES, BY_POPULARITY, BY_GATE, BY_BRACKET, CORNER_RACES, BY_CORNER4, WIN_TIME_BY_CLASS, pct, fmtTime,
} from './ooi1200Stats.mjs';

const read = (p) => readFileSync(new URL(`../../pages/${p}`, import.meta.url), 'utf8');
const article = read('blog/course/ooi-1200m.astro');
const sum = (rows, k) => rows.reduce((a, r) => a + r[k], 0);

test('人気別・馬番別・枠番別の合計が一致する', () => {
  for (const k of ['starts', 'win', 'top2', 'top3']) {
    assert.equal(sum(BY_POPULARITY, k), sum(BY_GATE, k), k);
    assert.equal(sum(BY_BRACKET, k), sum(BY_GATE, k), k);
  }
  for (const r of [...BY_POPULARITY, ...BY_GATE, ...BY_BRACKET, ...BY_CORNER4]) assert.ok(r.win <= r.top2 && r.top2 <= r.top3 && r.top3 <= r.starts);
  assert.ok(sum(BY_GATE, 'win') >= PERIOD.races);
});

test('記事の文章の数字が表と一致する', () => {
  const fav = BY_POPULARITY[0];
  const gate = (n) => BY_GATE.find((g) => g.gate === n);
  const bracket = (n) => BY_BRACKET.find((b) => b.bracket === n);
  const front = BY_CORNER4.slice(0, 2);
  const expected = [
    `${PERIOD.races}レース`, `${TOP3_POPULARITY_WIN_RACES}レース`, `${CORNER_RACES}レース`,
    pct(fav.win, fav.starts), pct(fav.top3, fav.starts),
    pct(sum(front, 'win'), CORNER_RACES), pct(front[0].win, front[0].starts), pct(front[0].top3, front[0].starts),
    ...[3, 12, 16].map((n) => pct(gate(n).win, gate(n).starts)),
    ...[1, 5, 7].map((n) => pct(bracket(n).win, bracket(n).starts)),
  ];
  assert.deepEqual(expected, ['343レース', '264レース', '114レース', '48.2%', '76.8%', '78.1%', '32.5%', '56.1%', '12.4%', '12.2%', '13.8%', '6.0%', '9.2%', '10.0%']);
  for (const s of expected) assert.ok(article.includes(s), s);
  assert.deepEqual(BY_GATE.filter((g) => g.win / g.starts > 0.1).map((g) => g.gate), [3, 12, 13, 16]);
  const best = BY_BRACKET.reduce((a, b) => (b.win / b.starts > a.win / a.starts ? b : a));
  assert.equal(best.bracket, 7);
  assert.equal(fmtTime(WIN_TIME_BY_CLASS.at(-1).avg), '1:14.9');
});

test('大井の各距離の記事・コースページ・ブログ一覧から 1200m の記事へリンクする', () => {
  for (const d of ['1000', '1400', '1600', '1650', '1700', '1800']) assert.ok(read(`blog/course/ooi-${d}m.astro`).includes('/blog/course/ooi-1200m/'), d);
  assert.ok(read('course/ooi.astro').includes('/blog/course/ooi-1200m/'));
  assert.ok(read('blog.astro').includes('course/ooi-1200m'));
});
