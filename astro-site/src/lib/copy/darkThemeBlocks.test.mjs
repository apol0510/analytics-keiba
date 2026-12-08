/**
 * 暗い配色のページに、明るい背景の箱を置かないこと（MK 2026-12-09 指摘: マイページの
 * 「ログインするだけで、ポイントが貯まる」がクリーム色で浮いていた）。
 * 対象: マイページのポイント・/points/start/・暗いコース攻略ページの「初心者講座で基礎から学ぶ」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** 明るい背景（白・クリーム・淡い水色など、輝度 0.85 以上の色）を使っている宣言。radial-gradient はコインなどの小さな飾りなので除く */
function lightBackgrounds(src) {
  const css = [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
  const decls = [...css.matchAll(/background(?:-color)?\s*:\s*([^;}]+)/g)].map((m) => m[1]);
  const lum = (hex) => {
    const h = hex.length === 4 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1, 7);
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return decls.filter((d) => !d.trim().startsWith('radial-gradient')).filter((d) => /\bwhite\b/.test(d) || [...d.matchAll(/#[0-9a-f]{3,6}\b/gi)].some((m) => lum(m[0]) >= 0.85));
}

for (const f of ['src/components/points/PointsCard.astro', 'src/pages/points/start.astro', 'src/components/BeginnerCourseLink.astro']) {
  test(`${f}: 明るい背景の箱を使わない`, () => {
    assert.deepEqual(lightBackgrounds(read(f)), []);
  });
}

test('/points/start/: hidden の「マイページでポイントを見る」は表示しない', () => {
  assert.match(read('src/pages/points/start.astro'), /\.pst \[hidden\] \{ display: none !important; \}/);
});

const DARK_COURSE_PAGES = ['ooi-2000m', 'ooi-2400m', 'urawa-800m', 'urawa-1300m', 'urawa-1400m', 'urawa-1500m', 'urawa-2000m', 'kawasaki-2000m', 'kawasaki-2100m'];

for (const name of DARK_COURSE_PAGES) {
  test(`blog/course/${name}: 初心者講座の案内は暗い配色の部品を 1 回だけ使う`, () => {
    const src = read(`src/pages/blog/course/${name}.astro`);
    assert.equal((src.match(/<BeginnerCourseLink \/>/g) || []).length, 1);
    assert.ok(!src.includes('#f0f9ff 0%, #e0f2fe'), '明るい水色の箱が残っている');
    assert.ok(!src.includes('初心者講座で基礎から学ぶ'), '直書きの案内が残っている');
  });
}

test('PointsCard: JS で作る行（時間帯・キャンペーン・履歴）のスタイルは :global で当てる', () => {
  const src = read('src/components/points/PointsCard.astro');
  const css = [...src.matchAll(/<style(?![^>]*is:global)[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
  for (const cls of ['pts-slot', 'pts-slot-name', 'pts-slot-pt', 'pts-slot-hours', 'pts-camp-tag', 'pts-h-date', 'pts-empty']) {
    assert.ok(new RegExp(`class="[\\w -]*${cls}(?![\\w-])`).test(src), `${cls} is created at runtime`);
    assert.ok(css.includes(`:global(.${cls}`), `${cls} has a :global() rule`);
    assert.ok(!new RegExp(`(^|[\\s,{}])\\.${cls}(?![\\w-])`).test(css.replace(/:global\([^)]*\)/g, '')), `${cls} must not be scoped`);
  }
});

test("blog/course/urawa-1300m・urawa-1400m: 大きな目次をスクロール中に本文へ重ねない（sticky にしない）", () => {
  for (const name of ["urawa-1300m", "urawa-1400m"]) {
    const css = read(`src/pages/blog/course/${name}.astro`);
    const block = css.match(/\n    \.table-of-contents \{[^}]*\}/);
    assert.ok(block, name);
    assert.ok(!/position:\s*sticky/.test(block[0]), name);
  }
});
