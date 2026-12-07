// modelClaims.test.mjs — 予想の仕組みの説明を、実際の指数（src/utils/ownIndex.js・OWN_INDEX_V1）と合わせる。
// 2026-12-05: トップと /technology/ が、使っていない XGBoost・LSTM・ニューラルネットワークと
// 出所のない精度（91.2% / 85.7% / 88.4% / 89.1%）・学習データ数・特徴量数を出していたため書き換えた。
// 対象はトップから辿る入口（トップ・共通 meta・/technology/・/free-prediction/）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifiedRaceTotal } from '../results/verifiedTotals.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*(\/\/|\*).*$/gm, '');

const ENTRY = [
  'src/pages/index.astro',
  'src/layouts/BaseLayout.astro',
  'src/pages/technology.astro',
  'src/pages/free-prediction/index.astro',
];

test('入口のページに、使っていないモデル名と出所のない精度・データ数を出さない', () => {
  const BAD = [
    /XGBoost/i, /LSTM/i, /ニューラル/, /深層学習/, /アンサンブル/, /Ensemble/i,
    /(?<![\d.])(91\.2|85\.7|88\.4|89\.1)\s*%/,
    /50,000|10,000\+|data-target="10000"|150\s*(以上|\+)|50\+|data-target="50"/,
  ];
  for (const p of ENTRY) {
    const s = strip(read(p));
    for (const re of BAD) assert.doesNotMatch(s, re, `${p}: ${re}`);
  }
});

test('本命カードのラベルに使っていないモデル名を出さない（Light・Premium・無料の会場ページ）', () => {
  const pages = ['src/pages/light-predictions.astro', 'src/pages/light-predictions-jra.astro'];
  for (const p of pages) {
    const s = read(p);
    assert.doesNotMatch(s, /XGBoost×LSTM統合分析/, p);
    assert.match(s, /AIモデル選出馬 - AI総合指数（能力指数×独自評価4項目）/, p);
  }
});

test('トップと /technology/ は実際の独自評価の 4 項目を出し、レース数を出すなら的中率と同じ母数', () => {
  for (const p of ['src/pages/index.astro', 'src/pages/technology.astro']) {
    const s = read(p);
    for (const w of ['先行力', '前走', '騎手', '上がり']) assert.ok(s.includes(w), `${p}: ${w}`);
    // 照合したレース数は的中率と同じ母数（UMATAN_ALL.totalRaces）。別の数え方（verifiedRaceTotal）だと
    // 「的中率71%（6,648R）」の近くに「4,980レース」が並ぶ食い違いになる（2026-12-07）。
    // MK 2026-12-07 完全回帰: 7/31 版のトップ・/technology/ に「照合したレース数」の欄は無いので、出すなら同じ母数、を確かめる
    if (/verifiedRaces/.test(s)) assert.match(s, /const verifiedRaces = UMATAN_ALL\.totalRaces;/, `${p}: 照合レース数は的中率の母数`);
    assert.doesNotMatch(s, /verifiedRaceTotal\(/, `${p}: 別の数え方を使わない`);
  }
  const own = read('src/utils/ownIndex.js');
  assert.match(own, /先行力・前走着順・騎手・上がりの 4 項目/, 'ownIndex.js の項目と説明が一致');
});

test('verifiedRaceTotal は中央・南関の照合レース数を足す', () => {
  assert.equal(verifiedRaceTotal([{ totalRaces: 12 }, { totalRaces: 11 }], [{ totalRaces: 36 }]), 59);
  assert.equal(verifiedRaceTotal([{ totalRaces: null }, {}], null, undefined), 0);
});

// 2026-12-07: /about/ も今の予想の仕組みの説明と読めるため、使っていないモデル名を出さない
// （/deep-learning/・/machine-learning/ の解説記事は対象外）。説明は AI総合指数（能力指数×独自評価4項目）。
test('/about/ に使っていないモデル名を出さない（コメントを含む）', () => {
  const s = read('src/pages/about.astro');
  for (const re of [/XGBoost/i, /LSTM/i, /ニューラル/, /深層学習/, /アンサンブル/, /Ensemble/i, /Transformer/i]) {
    assert.doesNotMatch(s, re, `about.astro: ${re}`);
  }
  assert.match(s, /AI総合指数（能力指数×独自評価4項目）/);
  for (const w of ['先行力', '前走', '騎手', '上がり']) assert.ok(s.includes(w), `about.astro: ${w}`);
});

test('三連複の予想ページの HTML・コメントに内部識別子 AI_SANRENPUKU_AXIS_V1 を出さない', () => {
  for (const p of ['src/pages/premium-prediction/nankan.astro', 'src/pages/premium-sanrenpuku-jra.astro']) {
    assert.doesNotMatch(read(p), /AI_SANRENPUKU_AXIS_V1/, p);
  }
});
