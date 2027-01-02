/** 大井 1650m の記事の数字が、レースの表（ooi1650Races.mjs）と一致することを固定する */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RACES, BY_POPULARITY, BY_GATE, pct, gateRange } from './ooi1650Races.mjs';

const read = (p) => readFileSync(new URL(`../../pages/${p}`, import.meta.url), 'utf8');
const article = read('blog/course/ooi-1650m.astro');
const pop = (n) => BY_POPULARITY.find((p) => p.popularity === n);
const gate = (n) => BY_GATE.find((g) => g.gate === n);

test('人気別・馬番別の集計が、レースごとの 1〜3 着と合う', () => {
  for (const [table, key, field] of [[BY_POPULARITY, 'popularity', 'popularity'], [BY_GATE, 'gate', 'numbers']]) {
    for (const row of table) {
      const hit = (v) => (key === 'popularity' && row[key] === 6 ? v >= 6 : v === row[key]);
      const count = (k) => RACES.reduce((a, r) => a + r[field].slice(0, k).filter(hit).length, 0);
      assert.deepEqual([row.win, row.top2, row.top3], [count(1), count(2), count(3)], `${key} ${row[key]}`);
    }
    assert.equal(table.reduce((a, r) => a + r.starts, 0), RACES.reduce((a, r) => a + r.runners, 0));
  }
});

test('記事の文章の数字が表と一致する', () => {
  assert.equal(RACES.length, 16);
  assert.equal(RACES.filter((r) => r.popularity[0] <= 3).length, 12);
  assert.equal(RACES.filter((r) => r.popularity[0] <= 4).length, 14);
  assert.equal(RACES.filter((r) => r.popularity[0] >= 6).length, 2);
  assert.equal(pct(pop(3).top3, pop(3).starts), '62.5%');
  assert.equal(pct(pop(1).top3, pop(1).starts), '56.3%');
  assert.equal(gate(2).win, Math.max(...BY_GATE.map((g) => g.win)));
  assert.equal(pct(gate(2).win, gate(2).starts), '20.0%');
  assert.equal(pct(gate(7).top3, gate(7).starts), '37.5%');
  const inner = gateRange(1, 4);
  const outer = gateRange(10, 14);
  assert.equal(pct(inner.top3, inner.starts), '19.4%');
  assert.equal(pct(outer.top3, outer.starts), '24.6%');
  const top = RACES.reduce((a, r) => (r.umatan > a.umatan ? r : a));
  assert.deepEqual([top.umatan, top.name], [46820, 'スノードロップ賞']);
  for (const s of ['16レース中12レース', '62.5%', '56.3%', '37.5%', '19.4%', '24.6%', '46,820円']) assert.ok(article.includes(s), s);
});

test('左回り 1650m の記事に、右回り外回りの直線・向きを書かない', () => {
  const info = article.slice(article.indexOf('id="course-info"'), article.indexOf('class="course-images"'));
  assert.match(info, /左回り（外回り）/);
  assert.match(info, /highlight-value">300m</);
  assert.doesNotMatch(info, /右回り（外回り）|直線386m/);
});

test('大井の各距離の記事・コースページから 1650m の記事へリンクする', () => {
  for (const p of ['1200', '1400', '1600', '1700', '1800', '2000']) assert.ok(read(`blog/course/ooi-${p}m.astro`).includes('/blog/course/ooi-1650m/'), p);
  assert.ok(read('course/ooi.astro').includes('/blog/course/ooi-1650m/'));
});
