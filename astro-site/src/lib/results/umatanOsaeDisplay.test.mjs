/**
 * 会員ページの馬単の買い目に抑えを出す（MK 2026-12-08「抑え表示 ok」）。
 * 実績で的中に数える組（本線＋抑え・checkUmatanHitWithOsae）と、会員が画面で見る組を一致させる。
 * 正本 astro-site/docs/BET_POINT_LOGIC.md「2026-12-08: 会員ページの表示と判定を一致させた」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { umatanDisplayRows, umatanOsaeNumbers, stripUmatanOsae, ticketsFromDisplayRows } from './umatanOsaeDisplay.js';
import { betTextChunks } from './betTextWrap.js';
import { umatanTickets } from './umatanHit.js';
import { stripOsae } from '../resultsShowcase.js';

const SRC = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => readFileSync(join(SRC, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

test('通常レース: 本線 2 行のあとに「抑え」の行を 1 つ（2026-12-07 船橋 1R）', () => {
  const rows = umatanDisplayRows(['8↔1.2.4.5.12(抑え3.6.7.10)', '2↔1.4.5.8.12(抑え3.6.7.10)']);
  assert.deepEqual(rows.map((r) => r.type), ['line', 'line', 'osae']);
  assert.equal(rows[0].text, '8↔1.2.4.5.12');
  assert.equal(rows[1].text, '2↔1.4.5.8.12');
  assert.deepEqual(rows[2].numbers, [3, 6, 7, 10]);
  // 結果 8-6（6 は抑え）: 実績は的中。画面の組にも 8>6 がある
  assert.ok(ticketsFromDisplayRows(rows).has('8>6'));
});

test('メインレース: 一方向の本線 1 行と「抑え」の行（2026-09-02 大井 11R 3-13 は抑えの組）', () => {
  const rows = umatanDisplayRows(['3→4.6.8.14.15(抑え5.7.9.11.12.13)']);
  assert.deepEqual(rows.map((r) => r.type), ['line', 'osae']);
  assert.equal(rows[0].text, '3→4.6.8.14.15');
  assert.deepEqual(rows[1].numbers, [5, 7, 9, 11, 12, 13]);
  const t = ticketsFromDisplayRows(rows);
  assert.ok(t.has('3>13'));
  assert.ok(!t.has('13>3'), 'メインの裏目は買っていない（2026-07-09）');
});

test('全角括弧・抑えの無い行・行ごとに違う抑え', () => {
  assert.deepEqual(umatanOsaeNumbers('4→2.5（抑え14）'), [14]);
  assert.equal(stripUmatanOsae('4→2.5（抑え14）'), '4→2.5');
  assert.deepEqual(umatanDisplayRows(['5↔9.11.6.8.4']).map((r) => r.type), ['line']);
  const rows = umatanDisplayRows(['1↔2.3(抑え4)', '2↔1.3(抑え5)']);
  assert.deepEqual(rows.map((r) => r.type), ['line', 'osae', 'line', 'osae']);
  assert.deepEqual(ticketsFromDisplayRows(rows), umatanTickets(['1↔2.3(抑え4)', '2↔1.3(抑え5)'], { includeOsae: true }));
});

const ARCHIVES = ['data/archiveResults.json', 'data/archiveResultsJra.json'];

test('表示と判定の一致: 全レースで、会員ページの買い目の組 = 実績で数える本線＋抑えの組', () => {
  let n = 0;
  for (const rel of ARCHIVES) {
    for (const day of readJson(rel)) {
      for (const race of day.races || []) {
        const lines = race.bettingLines;
        if (!Array.isArray(lines) || lines.length === 0) continue;
        const shown = ticketsFromDisplayRows(umatanDisplayRows(lines));
        const judged = umatanTickets(lines, { includeOsae: true });
        assert.deepEqual(shown, judged, `${rel} ${day.date} ${race.venue || day.venue} ${race.raceNumber}R`);
        n++;
      }
    }
  }
  assert.ok(n > 4000, `照合したレースが少ない（${n}）`);
});

test('表示と判定の一致: 実績で的中のレースは、当たった組が会員ページの買い目にある', () => {
  let hits = 0;
  let byOsae = 0;
  for (const rel of ARCHIVES) {
    for (const day of readJson(rel)) {
      for (const race of day.races || []) {
        if (!(race.isHit ?? race.hit)) continue;
        const lines = race.bettingLines;
        if (!Array.isArray(lines) || lines.length === 0) continue;
        const combos = [race.umatan?.combination, ...(race.umatan?.payoutTable || []).map((p) => p.combination)]
          .filter(Boolean)
          .map((c) => String(c).replace('-', '>'));
        if (combos.length === 0) continue;
        const shown = ticketsFromDisplayRows(umatanDisplayRows(lines));
        assert.ok(combos.some((c) => shown.has(c)), `${rel} ${day.date} ${race.venue || day.venue} ${race.raceNumber}R ${combos}`);
        const mainOnly = umatanTickets(lines);
        if (!combos.some((c) => mainOnly.has(c))) byOsae++;
        hits++;
      }
    }
  }
  assert.ok(hits > 2000, `的中レースが少ない（${hits}）`);
  assert.ok(byOsae > 0, '抑えでの的中が 1 件も無い（照合の対象が変わった）');
});

// ── 会員ページ ──
const MEMBER_PAGES = {
  'pages/premium-prediction/nankan.astro': 'premium-nankan',
  'pages/premium-prediction/jra.astro': 'premium-jra',
  'pages/light-predictions.astro': 'standard',
  'pages/light-predictions-jra.astro': 'standard',
  'pages/light-predictions-funabashi.astro': 'standard',
  'pages/light-predictions-urawa.astro': 'standard',
};

const between = (s, open, close, needle) => {
  const a = s.indexOf(open);
  const b = s.lastIndexOf(close);
  const i = s.indexOf(needle);
  return a >= 0 && b > a && i > a && i < b;
};

test('Premium（南関・中央）の買い目に「抑え」の行がある（本線から抑えを消すだけの表示に戻さない）', () => {
  for (const p of ['pages/premium-prediction/nankan.astro', 'pages/premium-prediction/jra.astro']) {
    const s = read(p);
    assert.match(s, /import \{ umatanDisplayRows \} from '\.\.\/\.\.\/lib\/results\/umatanOsaeDisplay\.js'/, p);
    assert.ok(!/stripOsaeForDisplay/.test(s), `${p} が抑えを消して表示している`);
    assert.match(s, /<div class="bet-item bet-item-osae">\s*<span class="bet-type">抑え<\/span>/, p);
  }
});

test('買い目は馬番の区切りでだけ改行する（スマホで「18」が「1」「8」に分かれない・カードからはみ出さない）', () => {
  assert.deepEqual(betTextChunks('11↔2.6.18'), ['11↔2.', '6.', '18']);
  for (const t of ['8.9.10.11.12.13.14', '3→4.6.8', '5-7', '10']) assert.equal(betTextChunks(t).join(''), t);
  assert.deepEqual(betTextChunks(''), []);
  for (const [p, cls] of [['pages/premium-prediction/nankan.astro', 'bet-horses'], ['pages/premium-prediction/jra.astro', 'bet-numbers'],
    ['components/acquisition/AcquiredPredictionBody.astro', 'acq-srp-line']]) {
    const s = read(p);
    const spans = s.match(new RegExp(`<span class="${cls}">.*?</span>`, 'g')) || [];
    assert.ok(spans.length >= 2, p);
    for (const x of spans) assert.match(x, /betTextChunks\(.+<wbr \/>/, `${p}: ${x}`);
    const css = s.match(new RegExp(`\\.${cls} \\{[^}]*\\}`, 'g')) || [];
    assert.ok(css.length > 0 && css.every((c) => !/break-all/.test(c)), `${p} の馬番が途中で改行される`);
  }
});

test('Light（メインレース）の買い目に「抑え」の行がある', () => {
  for (const p of Object.keys(MEMBER_PAGES).filter((k) => k.includes('light-'))) {
    const s = read(p);
    assert.match(s, /osae: umatanOsaeNumbers\(mainLine\)/, p);
    assert.match(s, /<div class="formula-label formula-osae-label">抑え<\/div>/, p);
    assert.match(s, /oneLineBets\.osae\.map\(/, p);
  }
});

test('抑えの行は「抑え」と馬番だけ（説明文・注意書きを足さない）', () => {
  for (const p of Object.keys(MEMBER_PAGES)) {
    const s = read(p);
    const i = s.indexOf(p.includes('light-') ? 'formula-osae-label">' : 'bet-item-osae">');
    const block = s.slice(i, i + 700).split(/\)\s*:\s*\(|\n\s*\)\}/)[0];
    const words = (block.match(/[ぁ-んァ-ヶ一-龠]+/g) || []).filter((w) => w !== '抑え');
    assert.deepEqual(words, [], `${p} の抑えの行に文言: ${words.join(' ')}`);
  }
});

test('抑えは有料の権利をサーバーで確かめたページの本文だけ（ゲスト・無料・権限のないプランの HTML に入れない）', () => {
  for (const [p, plan] of Object.entries(MEMBER_PAGES)) {
    const s = read(p);
    assert.match(s, new RegExp(`requiredPlan: '${plan}'`), `${p} の権利の確認`);
    const needle = p.includes('light-') ? 'formula-osae-label' : 'bet-item-osae';
    assert.ok(between(s, '<AccessControl', '</AccessControl>', needle), `${p} の抑えが AccessControl の本文の外にある`);
  }
  // AccessControl はサーバーが拒否した閲覧者に本文（slot）を描かない
  assert.match(read('components/AccessControl.astro'), /\{!serverDenied && <slot \/>\}/);
});

test('抑えの表示を使うのは会員ページだけ（無料・公開のページは従来どおり抑えを伏せる）', () => {
  const users = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!/\.(astro|js|mjs|ts)$/.test(name) || /\.test\./.test(name)) continue;
      if (/from ['"][^'"]*umatanOsaeDisplay(\.js)?['"]/.test(readFileSync(full, 'utf8'))) users.push(relative(SRC, full));
    }
  };
  walk(join(SRC, 'pages'));
  walk(join(SRC, 'components'));
  walk(join(SRC, 'lib'));
  const allowed = new Set([...Object.keys(MEMBER_PAGES), 'lib/results/umatanOsaeDisplay.js']);
  assert.deepEqual(users.filter((u) => !allowed.has(u)), []);
  // 無料公開の実績（ショーケース・トップ）は抑えを伏せたまま（2026-11-06 MK）
  assert.equal(stripOsae('3→4.6.8.14.15(抑え5.7.9.11.12.13)'), '3→4.6.8.14.15');
});
