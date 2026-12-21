import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EVENT_SINK, resolveEventSinkMode, writesAirtableEvents, writesBlobEvents,
  writeEventBatch, recordSinkHealth, HEALTH_SAMPLE, SINK_HEALTH_KEY,
} from './emailEventSink.js';

const EV = (o = {}) => ({
  eventKey: 'k', eventType: 'delivered', campaignId: 'dormant-reactivation', campaignVersion: 2, ...o,
});

test('未設定・未知の値は airtable へ倒す', () => {
  assert.equal(resolveEventSinkMode({}), EVENT_SINK.AIRTABLE);
  assert.equal(resolveEventSinkMode({ MARKETING_EVENT_SINK: 'nope' }), EVENT_SINK.AIRTABLE);
  assert.equal(resolveEventSinkMode({ MARKETING_EVENT_SINK: 'BLOB' }), EVENT_SINK.BLOB);
});

test('モードごとの書き込み先', () => {
  assert.deepEqual(
    ['airtable', 'dual', 'blob'].map((m) => [writesAirtableEvents(m), writesBlobEvents(m)]),
    [[true, false], [true, true], [false, true]],
  );
});

test('dual は Airtable と Blob の両方へ書く', async () => {
  const hit = [];
  const out = await writeEventBatch({
    mode: 'dual',
    events: [EV()],
    receivedAtMs: 1,
    writeAirtable: async () => hit.push('a'),
    writeBlob: async () => { hit.push('b'); return { key: 'ak/email-events/x.ndjson' }; },
  });
  assert.deepEqual(hit, ['a', 'b']);
  assert.equal(out.airtable, 'ok');
  assert.equal(out.blob, 'ok');
  assert.equal(out.blobKey, 'ak/email-events/x.ndjson');
});

test('dual で Blob が落ちても Airtable が正本なので継続し、degraded に残す', async () => {
  const out = await writeEventBatch({
    mode: 'dual',
    events: [EV()],
    receivedAtMs: 1,
    writeAirtable: async () => {},
    writeBlob: async () => { throw new Error('blobs down'); },
  });
  assert.equal(out.airtable, 'ok');
  assert.equal(out.blob, 'failed');
  assert.deepEqual(out.degraded, ['blob_unavailable']);
});

test('【fail closed】blob モードで Blob が落ちたら例外（provider に再送させる）', async () => {
  await assert.rejects(() => writeEventBatch({
    mode: 'blob',
    events: [EV()],
    receivedAtMs: 1,
    writeBlob: async () => { throw new Error('blobs down'); },
  }), /blobs down/);
});

test('【致命】Airtable を書くモードでの Airtable 失敗は握り潰さない', async () => {
  await assert.rejects(() => writeEventBatch({
    mode: 'dual',
    events: [EV()],
    receivedAtMs: 1,
    writeAirtable: async () => { throw new Error('airtable down'); },
    writeBlob: async () => ({ key: 'k' }),
  }), /airtable down/);
});

test('blob モードでは Airtable を触らない', async () => {
  let touched = false;
  const out = await writeEventBatch({
    mode: 'blob',
    events: [EV()],
    receivedAtMs: 1,
    writeAirtable: async () => { touched = true; },
    writeBlob: async () => ({ key: 'k' }),
  });
  assert.equal(touched, false);
  assert.equal(out.airtable, 'skipped');
});

test('writer が無いまま書こうとしたら例外', async () => {
  await assert.rejects(() => writeEventBatch({ mode: 'dual', events: [EV()], receivedAtMs: 1 }),
    /airtable_writer_missing/);
});

// ── dual の実効性を観測できること（2026-08-10）─────────────────
import { readFileSync as _rf } from 'node:fs';
const WEBHOOK = _rf(new URL('../../../netlify/functions/sendgrid-webhook.js', import.meta.url), 'utf8');

const EDGE = _rf(new URL('./sendgridEdgeLedger.js', import.meta.url), 'utf8');

test('guard: 書き込み結果を観測カウンタへ残す（Blob へ書けていないのに気づけない事故を防ぐ）', () => {
  assert.match(WEBHOOK, /await recordSinkHealth\(\{ redisCmd: makeRedisCmd\(process\.env\), sinkMode, sink \}\)/);
  assert.match(EDGE, /await recordSinkHealth\(\{ redisCmd, sinkMode, sink, extraFields: \['edge_ledger'\] \}\)/);
});

const okSink = { airtable: 'skipped', blob: 'ok', blobKey: 'k', degraded: [] };
const collect = async (input) => {
  const calls = [];
  await recordSinkHealth({ redisCmd: async (a) => { calls.push(a); return 1; }, sinkMode: 'blob', ...input });
  return calls;
};

test('観測カウンタ: 正常なバッチは 20 回に 1 回だけ、20 件ぶんをまとめて数える', async () => {
  assert.deepEqual(await collect({ sink: okSink, random: () => 1 / HEALTH_SAMPLE }), []);
  const hit = await collect({ sink: okSink, extraFields: ['edge_ledger'], random: () => 0 });
  assert.deepEqual(hit.slice(0, 4), ['mode_blob', 'airtable_skipped', 'blob_ok', 'edge_ledger']
    .map((f) => ['HINCRBY', SINK_HEALTH_KEY, f, String(HEALTH_SAMPLE)]));
  assert.equal(hit[4][2], 'last_blob_written_at');
  // 期待値は間引く前と同じ（1/20 の確率で 20 件ぶん）
  let total = 0;
  for (let i = 0; i < 1000; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const c = await collect({ sink: okSink, random: () => i / 1000 });
    total += c.filter((a) => a[2] === 'blob_ok').reduce((t, a) => t + Number(a[3]), 0);
  }
  assert.equal(total, 1000);
});

test('観測カウンタ: 失敗（degraded）は間引かずに 1 件ずつ数え、理由を残す', async () => {
  const bad = await collect({
    sink: { airtable: 'ok', blob: 'failed', blobKey: null, degraded: ['blob_unavailable'] }, random: () => 0.99,
  });
  assert.deepEqual(bad, [
    ['HINCRBY', SINK_HEALTH_KEY, 'mode_blob', '1'],
    ['HINCRBY', SINK_HEALTH_KEY, 'airtable_ok', '1'],
    ['HINCRBY', SINK_HEALTH_KEY, 'blob_failed', '1'],
    ['HSET', SINK_HEALTH_KEY, 'last_degraded', 'blob_unavailable'],
  ]);
});

test('観測用の書き込みが失敗しても webhook を落とさない', async () => {
  await recordSinkHealth({
    redisCmd: async () => { throw new Error('redis down'); }, sinkMode: 'blob', sink: okSink, random: () => 0,
  });
});

test('guard: webhook は Web 形式（Request）。Lambda 形式へ変えるなら connectLambda が要る', () => {
  // Web 形式では Blobs が自動設定される。Lambda 形式へ変えると
  // MissingBlobsEnvironmentError になり、dual では degraded で黙って落ちる。
  assert.match(WEBHOOK, /export default async \(req\)/);
  assert.equal(/export const handler = async \(event/.test(WEBHOOK), false);
});
