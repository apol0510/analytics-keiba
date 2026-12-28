/**
 * idleTickRedisCost.test.mjs — 進めるものが無い cron の tick で Redis を呼びすぎない
 *   node --test src/lib/marketing/idleTickRedisCost.test.mjs
 *
 * Upstash は 1 コマンドごとに課金される。cron-tick は 1 日 288 回動くので、
 * 空振りの tick の 1 コマンドは月 約 8,600 コマンドになる（2026-12-21）。
 * 送るものがあるときの排他（鍵を取り、鍵の中で読み直す）は変えない。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import dispatchCron from '../../../netlify/functions/cron-marketing-dispatch.js';
import rolloutCron from '../../../netlify/functions/cron-marketing-rollout.js';
import { runCronTick } from '../ops/cronTick.js';

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
});

const REDIS = 'https://redis.idle.test';
const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function install({ jobs = [], redis }) {
  const ops = [];
  Object.assign(process.env, {
    UPSTASH_REDIS_REST_URL: REDIS, UPSTASH_REDIS_REST_TOKEN: 't',
    AIRTABLE_API_KEY: 'k', AIRTABLE_BASE_ID: 'appX', URL: 'https://site.idle.test',
    MARKETING_ADMIN_SECRET: 's', MARKETING_CAMPAIGN_DISPATCH_ENABLED: 'true',
  });
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input && input.url ? input.url : input);
    if (url.startsWith(REDIS)) {
      const args = JSON.parse(init.body);
      // Airtable の回数の計測（別の用途）は数えない
      if (String(args[1]).startsWith('ak:ops:airtable-calls:')) return ok({ result: 2 });
      ops.push(args);
      return ok({ result: redis(args) });
    }
    if (url.includes('api.airtable.com')) return ok({ records: jobs });
    return ok({});
  };
  return ops;
}

/** 本番と同じ起動経路（cron-tick）で 1 本だけ走らせる */
const tick = (name, run) => runCronTick([{ name, every: 5, run }], { nowMs: Date.parse('2026-12-21T10:05:00Z') });

const job = (id) => ({ id: `rec${id}`, fields: { JobId: `mkt-x-v1-${id}`, Status: 'PENDING', SentCount: 0, ScheduledFor: '2026-12-01T00:00:00Z', CreatedBy: 'admin-marketing' } });

test('送信待ちが全部冷却中なら、冷却の読み取り 1 コマンドだけで終わる（鍵を取らない）', async () => {
  const until = String(Date.now() + 3600_000);
  const ops = install({ jobs: [job(1), job(2), job(3)], redis: (a) => (a[0] === 'MGET' ? a.slice(1).map(() => until) : 1) });
  await tick('cron-marketing-dispatch', dispatchCron);
  assert.deepEqual(ops.map((a) => a[0]), ['MGET']);
  assert.equal(ops[0].length, 4);
});

test('送信待ちが無ければ Redis を呼ばない', async () => {
  const ops = install({ jobs: [], redis: () => 1 });
  await tick('cron-marketing-dispatch', dispatchCron);
  assert.deepEqual(ops, []);
});

test('【重要】起動するジョブがあるときは鍵を取り、鍵の中で読み直す。鍵が取れなければ何も起動しない', async () => {
  const ops = install({
    jobs: [job(1)],
    redis: (a) => (a[0] === 'MGET' ? a.slice(1).map(() => null) : (a[0] === 'INCR' ? 5 : null)), // SET NX = null（他が持っている）
  });
  const posted = [];
  const inner = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (String(u).includes('/.netlify/functions/')) posted.push(String(u)); return inner(u, i); };
  await tick('cron-marketing-dispatch', dispatchCron);
  assert.deepEqual(ops.map((a) => a[0]), ['MGET', 'INCR', 'SET']);
  assert.equal(ops[2][3], 'NX');
  assert.deepEqual(posted, [], '鍵が取れないのに送信を起動した');
});

test('緊急停止中の展開は、状態の読み取り 1 回だけで終わる', async () => {
  const ops = install({ redis: (a) => (a[0] === 'GET' ? JSON.stringify({ version: 3, state: { killed: true }, killed: true }) : 1) });
  process.env.MARKETING_ROLLOUT_ENABLED = 'true';
  await tick('cron-marketing-rollout', rolloutCron);
  assert.deepEqual(ops.map((a) => a[0]), ['GET']);
});

test('停止状態が読めなければ、従来どおり鍵を取りに行く（停止していると決めつけない）', async () => {
  const ops = install({ redis: (a) => { if (a[0] === 'GET') return '{broken'; return a[0] === 'INCR' ? 1 : null; } });
  process.env.MARKETING_ROLLOUT_ENABLED = 'true';
  await tick('cron-marketing-rollout', rolloutCron);
  assert.deepEqual(ops.map((a) => a[0]), ['GET', 'INCR', 'SET']);
});
