import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cdnCacheWithinJstDay, LIVE_API_CACHE, LIVE_API_FINAL_CACHE, netlifyVaryForQuery, PUBLIC_CDN_CACHE, PUBLIC_PAGE_CACHE,
  publicLiveJsonHeaders, secondsUntilJstMidnight, setPublicCdnCache,
} from './cdnCache.mjs';

const jst = (s) => Date.parse(`${s}+09:00`);
const parse = (v) => Object.fromEntries(String(v).split(',').map((x) => x.trim().split('=')).map(([k, n]) => [k, n === undefined ? true : Number(n)]));
const NOON = jst('2026-12-02T12:00:00');

test('secondsUntilJstMidnight: JST の 0 時まで', () => {
  assert.equal(secondsUntilJstMidnight(jst('2026-12-02T23:59:00')), 60);
  assert.equal(secondsUntilJstMidnight(jst('2026-12-02T00:00:00')), 86400);
  assert.equal(secondsUntilJstMidnight(NOON), 43200);
});

test('日中は指定どおり・durable 付き（PUBLIC_CDN_CACHE は日中の値）', () => {
  assert.equal(cdnCacheWithinJstDay(NOON, PUBLIC_PAGE_CACHE), PUBLIC_CDN_CACHE);
  assert.equal(PUBLIC_CDN_CACHE, 'public, durable, s-maxage=3600, stale-while-revalidate=3600');
  assert.equal(cdnCacheWithinJstDay(NOON, LIVE_API_CACHE), 'public, durable, s-maxage=60, stale-while-revalidate=60');
});

test('🛑 保持＋stale 配信が JST 0 時を越えない（前日の内容を返さない）', () => {
  for (const sec of [1, 2, 30, 59, 60, 61, 119, 120, 599, 600, 601, 3599, 3600, 3601, 7199, 7200, 7201]) {
    const now = jst('2026-12-03T00:00:00') - sec * 1000;
    for (const policy of [LIVE_API_CACHE, LIVE_API_FINAL_CACHE, PUBLIC_PAGE_CACHE]) {
      const v = cdnCacheWithinJstDay(now, policy);
      const p = parse(v);
      assert.ok(p.durable, v);
      assert.ok(p['s-maxage'] >= 1, v);
      assert.ok(p['s-maxage'] + (p['stale-while-revalidate'] || 0) <= sec, `${sec}s 前: ${v}`);
    }
  }
  assert.equal(cdnCacheWithinJstDay(jst('2026-12-03T00:00:00') - 500, LIVE_API_CACHE), null, '0 時直前（1 秒未満）は載せない');
});

test('Netlify-Vary: ページが読むクエリだけでキャッシュを分ける（utm 等で SSR を起動しない）', () => {
  assert.equal(netlifyVaryForQuery(['date']), 'query=date');
  assert.equal(netlifyVaryForQuery(['date', 'cat', 'date']), 'query=date|cat');
  assert.equal(netlifyVaryForQuery([]), 'query=_');
  assert.equal(netlifyVaryForQuery(['bad|x', 'a b']), 'query=_', '区切り文字を含む名前は入れない');
});

test('setPublicCdnCache: Netlify 向けだけを設定し、ブラウザ向け Cache-Control は触らない', () => {
  const headers = new Headers();
  setPublicCdnCache({ response: { headers } }, { query: ['key'], nowMs: NOON });
  assert.equal(headers.get('Netlify-CDN-Cache-Control'), PUBLIC_CDN_CACHE);
  assert.equal(headers.get('Netlify-Vary'), 'query=key');
  assert.equal(headers.get('Cache-Control'), null);
  const plain = new Headers();
  setPublicCdnCache({ response: { headers: plain } }, { nowMs: jst('2026-12-02T23:30:00') });
  assert.equal(plain.get('Netlify-CDN-Cache-Control'), 'public, durable, s-maxage=1800');
  assert.equal(plain.get('Netlify-Vary'), 'query=_');
  const late = new Headers();
  setPublicCdnCache({ response: { headers: late } }, { nowMs: jst('2026-12-03T00:00:00') - 100 });
  assert.equal(late.get('Netlify-CDN-Cache-Control'), null);
  assert.equal(late.get('Netlify-Vary'), null);
});

test('publicLiveJsonHeaders: ブラウザ向けは毎回再検証のまま・final は 10 分・クエリでは分けない', () => {
  const h = publicLiveJsonHeaders(NOON);
  assert.equal(h['Content-Type'], 'application/json');
  assert.equal(h['Cache-Control'], 'public, max-age=0, must-revalidate');
  assert.equal(h['Netlify-CDN-Cache-Control'], 'public, durable, s-maxage=60, stale-while-revalidate=60');
  assert.equal(h['Netlify-Vary'], 'query=_');
  assert.equal(publicLiveJsonHeaders(NOON, { final: true })['Netlify-CDN-Cache-Control'], 'public, durable, s-maxage=600, stale-while-revalidate=60');
  assert.equal('Netlify-CDN-Cache-Control' in publicLiveJsonHeaders(jst('2026-12-03T00:00:00') - 100), false);
});
