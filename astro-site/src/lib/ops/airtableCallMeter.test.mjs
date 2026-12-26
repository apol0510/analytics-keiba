import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  isAirtableApiUrl, countAirtableCalls, installAirtableCallMeter, jstDay, METER_KEY_PREFIX, projectMonthly, dropReason,
} from './airtableCallMeter.js';
import { evaluateApiUsage, evaluateRecords } from './airtableCapacityWatch.js';

test('Airtable の API URL だけを数える', () => {
  assert.equal(isAirtableApiUrl('https://api.airtable.com/v0/app/Customers'), true);
  assert.equal(isAirtableApiUrl(new URL('https://api.airtable.com/v0/meta/bases/x/tables')), true);
  assert.equal(isAirtableApiUrl('https://api.sendgrid.com/v3/mail/send'), false);
  assert.equal(isAirtableApiUrl('https://example.com/?u=https://api.airtable.com/'), false);
});

test('数える: Redis の日別 HASH に呼び出し元ごとに足す（回数だけ・URL は送らない）', async () => {
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ result: 3 }) }; };
  const env = { UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 't' };
  const nowMs = Date.parse('2026-10-05T15:30:00Z'); // JST 10/6 00:30
  assert.equal(await countAirtableCalls('cron-x', 3, { env, fetchImpl, nowMs }), true);
  assert.equal(sent[0].url, 'https://redis.example');
  assert.deepEqual(sent[0].body, ['HINCRBY', `${METER_KEY_PREFIX}2026-10-06`, 'cron-x', '3']);
  assert.equal(sent[1].body[0], 'EXPIRE', 'その日の 1 回目は寿命を付ける');
  // 2 回目以降は 1 コマンドだけ（Upstash は 1 コマンドごとに課金）
  const later = [];
  await countAirtableCalls('cron-x', 1, { env, nowMs, fetchImpl: async (u, init) => { later.push(JSON.parse(init.body)[0]); return { ok: true, json: async () => ({ result: 9 }) }; } });
  assert.deepEqual(later, ['HINCRBY']);
  assert.equal(jstDay(nowMs), '2026-10-06');
  // Redis 未設定・失敗は false（本処理を止めない）
  assert.equal(await countAirtableCalls('cron-x', 1, { env: {}, fetchImpl }), false);
  assert.equal(await countAirtableCalls('cron-x', 1, { env, fetchImpl: async () => { throw new Error('x'); } }), false);
});

test('数え落とし: 打ち切り・HTTP 失敗・例外を Function log に 1 行ずつ出す（URL・token は出さない）', async () => {
  const env = { UPSTASH_REDIS_REST_URL: 'https://redis.secret-host.example', UPSTASH_REDIS_REST_TOKEN: 'tok-secret' };
  const lines = [];
  const log = (l) => lines.push(l);
  const timeoutErr = Object.assign(new Error('t'), { name: 'TimeoutError' });
  assert.equal(await countAirtableCalls('login-x', 2, { env, log, fetchImpl: async () => { throw timeoutErr; } }), false);
  assert.equal(await countAirtableCalls('cron-y', 1, { env, log, fetchImpl: async () => ({ ok: false, status: 429 }) }), false);
  assert.equal(await countAirtableCalls('a b\nc', 1, { env, log, fetchImpl: async () => { throw new Error('ECONNRESET https://redis.secret-host.example'); } }), false);
  assert.deepEqual(lines, [
    '[airtable-meter] drop source=login-x n=2 reason=timeout',
    '[airtable-meter] drop source=cron-y n=1 reason=http_429',
    '[airtable-meter] drop source=a_b_c n=1 reason=error',
  ]);
  for (const l of lines) { assert.ok(!l.includes('secret'), 'URL・token を出さない'); }
  // 成功・Redis 未設定は出さない（未設定は計測そのものが無効で、落としではない）
  await countAirtableCalls('ok', 1, { env, log, fetchImpl: async () => ({ ok: true, json: async () => ({ result: 5 }) }) });
  await countAirtableCalls('nocfg', 1, { env: {}, log, fetchImpl: async () => { throw timeoutErr; } });
  assert.equal(lines.length, 3);
  assert.equal(dropReason(Object.assign(new Error(), { name: 'AbortError' })), 'abort');
  // log が投げても本体は false を返すだけ
  assert.equal(await countAirtableCalls('z', 1, { env, log: () => { throw new Error('x'); }, fetchImpl: async () => { throw timeoutErr; } }), false);
});

test('fetch を包んでも本体の応答・例外はそのまま返る', async () => {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); if (String(url).includes('boom')) throw new Error('boom'); return { ok: true, url: String(url), json: async () => ({ result: 5 }) }; };
  try {
    const env = { UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 't' };
    assert.equal(installAirtableCallMeter({ source: 's', env }), true);
    assert.equal(installAirtableCallMeter({ source: 's', env }), false, '2 回目は包まない');
    const r = await globalThis.fetch('https://api.airtable.com/v0/a/b');
    assert.equal(r.url, 'https://api.airtable.com/v0/a/b');
    await globalThis.fetch('https://other.example/');
    await assert.rejects(globalThis.fetch('https://api.airtable.com/boom'));
    assert.equal(calls.filter((u) => u === 'https://redis.example').length, 2, 'Airtable の 2 回だけ数える');
  } finally {
    globalThis.fetch = orig;
    delete globalThis[Symbol.for('ak.airtableCallMeter.installed')];
  }
});

test('月の見込み', () => {
  assert.equal(projectMonthly([{ total: 1000 }, { total: 3000 }]), 60000);
  assert.equal(projectMonthly([]), null);
});

test('見張り: API は月末見込み 90,000 回超で失敗、レコードは 45,000 件超で失敗', () => {
  const now = new Date('2026-10-10T03:00:00Z'); // JST 10/10
  const days = [{ day: '2026-10-10', total: 500, bySource: {} }];
  for (let i = 1; i <= 9; i += 1) days.push({ day: `2026-10-${String(10 - i).padStart(2, '0')}`, total: 2000, bySource: { a: 1500, b: 500 } });
  const ok = evaluateApiUsage(days, { now });
  assert.equal(ok.monthToDate, 18500);
  assert.equal(ok.avg7, 2000);
  assert.equal(ok.projected, 18500 + 1500 + 2000 * 21);
  assert.equal(ok.level, 'ok');
  assert.equal(ok.topSources[0].source, 'a');
  const hot = days.map((d, i) => (i === 0 ? d : { ...d, total: 5000 }));
  assert.equal(evaluateApiUsage(hot, { now }).level, 'fail');
  assert.equal(evaluateApiUsage([{ day: '2026-10-10', total: 51, bySource: {} }], { now }).level, 'pending', '丸 1 日分が無ければ未判定');
  assert.equal(evaluateRecords({ A: 40000, B: 5001 }).level, 'fail');
  assert.equal(evaluateRecords({ A: 42001 }).level, 'warn');
  assert.equal(evaluateRecords({ A: 20000 }).level, 'ok');
});

test('guard: Airtable を呼ぶ ESM Function はすべて計測を入れている', () => {
  const dir = new URL('../../../netlify/functions/', import.meta.url);
  const missing = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const s = readFileSync(new URL(f, dir), 'utf8');
    if (!/^(import |export )/m.test(s)) continue; // CJS は SDK 経由（明示計測）
    if (!s.includes(`installAirtableCallMeter({ source: '${f.slice(0, -3)}' })`)) missing.push(f);
  }
  assert.deepEqual(missing, []);
  for (const f of ['refresh-session', 'auth-user', 'send-magic-link', 'verify-magic-link']) {
    assert.match(readFileSync(new URL(`${f}.js`, dir), 'utf8'), /meterAirtable\(/, f);
  }
  assert.match(readFileSync(new URL('../../middleware.js', import.meta.url), 'utf8'), /installAirtableCallMeter\(\{ source: 'ssr' \}\)/);
});
