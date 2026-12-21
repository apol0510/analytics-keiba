/**
 * sendgridEdgeLedger.equivalence.test.mjs — Edge 前段が処理するバッチについて、
 * **実物の Function（netlify/functions/sendgrid-webhook.js）と同じ外部書き込み**になることを固定する。
 *
 * 同じ署名付きリクエストを
 *   (A) Function に直接渡す（従来の経路）
 *   (B) Edge の判定・書き込み（sendgridEdgeLedger.js）に渡す
 * の 2 通りで処理し、外へ出た I/O を全部記録して突き合わせる:
 *   - Netlify Blobs への PUT（キーと本文）… **完全一致**
 *   - Redis への書き込み（HINCRBY / HSET / HSETNX）… **順序まで一致**（時刻の文字列だけ伏せる）
 *   - Redis の読み（MGET）… 同じ鍵の集合
 *   - Airtable・SendGrid API への呼び出し … 両方 0 件
 *   - 応答 … 両方 200
 *
 * Function 側の処理が将来 open / delivered に別の副作用を足したら、ここが落ちる
 * （Edge の対象から外すか、Edge にも同じ処理を入れるまで merge できない）。
 *
 * Edge が Function へ渡す（forward）バッチは、Edge が**何も書かない**ことを確かめる
 * （Function は従来どおり全段を実行するので、挙動は変わらない）。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const FIXED_NOW = 1_780_000_000_123; // Date.now の固定値（blob キーの秒・受信時刻を揃える）
const TS = String(Math.floor(FIXED_NOW / 1000));

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const PUBKEY_B64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
function sign(rawBody, ts = TS) {
  const s = crypto.createSign('SHA256');
  s.update(ts + rawBody);
  s.end();
  return s.sign(privateKey).toString('base64');
}

const ENV = {
  SENDGRID_WEBHOOK_VERIFICATION_KEY: PUBKEY_B64,
  EMAIL_EVENT_LEDGER_ENABLED: 'true',
  AIRTABLE_API_KEY: 'test-airtable-key',
  AIRTABLE_BASE_ID: 'appEQUIVTEST0000',
  MARKETING_EVENT_SINK: 'blob',
  MARKETING_PROSPECT_EVENTS_ENABLED: 'true',
  UPSTASH_REDIS_REST_URL: 'https://redis.equiv.test',
  UPSTASH_REDIS_REST_TOKEN: 'test-redis-token',
  SENDGRID_API_KEY: 'test-sendgrid-key',
  NETLIFY_BLOBS_CONTEXT: Buffer.from(JSON.stringify({
    edgeURL: 'https://blobs.equiv.test', uncachedEdgeURL: 'https://blobs.equiv.test', siteID: 'site-equiv', token: 'blob-token',
  })).toString('base64'),
};

/** ── 外部 I/O の記録 ───────────────────────────────────────── */
const io = { calls: [], prospectKeys: new Set() };
function resetIo() { io.calls = []; }
const realFetch = globalThis.fetch;
const realNow = Date.now;
const savedEnv = {};

async function fakeFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
  let body = init.body;
  if (body && typeof body !== 'string') body = Buffer.from(await new Response(body).arrayBuffer()).toString('utf8');
  const host = new URL(url).host;
  if (host === 'redis.equiv.test') {
    const args = JSON.parse(body);
    io.calls.push({ kind: 'redis', args });
    let result = 1;
    if (args[0] === 'MGET') result = args.slice(1).map((k) => (io.prospectKeys.has(k) ? JSON.stringify({ email: 'p', state: 'NEW' }) : null));
    return new Response(JSON.stringify({ result }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (host === 'blobs.equiv.test') {
    io.calls.push({ kind: 'blob', method, path: new URL(url).pathname, body });
    return new Response(null, { status: 200 });
  }
  io.calls.push({ kind: 'other', host, method });
  return new Response(JSON.stringify({ records: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

let fnHandler;
let edge;
let getStore;

// 処理の要約ログ（console.log）を止める。CI の Node 20 では、子プロセスの大量の標準出力が test runner の通信と混ざり
// 「Unable to deserialize cloned data」でファイルごと落ちる（2026-12-02 main afea4618 で発生）。検証は I/O の記録で行う
const realLog = console.log;
// 観測用の書き込みは間引かれる。既定は「必ず書く」に固定して突き合わせる
const realRandom = Math.random;

before(async () => {
  console.log = () => {};
  for (const [k, v] of Object.entries(ENV)) { savedEnv[k] = process.env[k]; process.env[k] = v; }
  globalThis.fetch = fakeFetch;
  Date.now = () => FIXED_NOW;
  Math.random = () => 0;
  // Function は import 時に fetch を包む（Airtable 呼び出しの計測）。偽の fetch を先に置いてから読む
  fnHandler = (await import('../../../netlify/functions/sendgrid-webhook.js')).default;
  edge = await import('./sendgridEdgeLedger.js');
  ({ getStore } = await import('@netlify/blobs'));
});

after(() => {
  console.log = realLog;
  globalThis.fetch = realFetch;
  Date.now = realNow;
  Math.random = realRandom;
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

function makeRequest(rawBody, { signature = sign(rawBody), ts = TS } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (signature) headers['x-twilio-email-event-webhook-signature'] = signature;
  if (ts) headers['x-twilio-email-event-webhook-timestamp'] = ts;
  return new Request('https://analytics.keiba.link/.netlify/functions/sendgrid-webhook', { method: 'POST', headers, body: rawBody });
}

async function runFunction(rawBody) {
  resetIo();
  const res = await fnHandler(makeRequest(rawBody));
  return { status: res.status, calls: io.calls };
}

async function runEdge(rawBody, envOverride = {}) {
  resetIo();
  const req = makeRequest(rawBody);
  const env = { ...ENV, ...envOverride };
  const deps = {
    // 本番の Edge と同じ書き方（getStore('ak-email-events').set）
    setBlob: (key, body) => getStore('ak-email-events').set(key, body),
    redisCmd: edge.makeEdgeRedisCmd(env),
  };
  const d = await edge.handleSendgridWebhookEdge({
    method: 'POST', rawBody, getHeader: (n) => req.headers.get(n), env, deps,
  });
  return { decision: d, status: d.action === 'respond' ? d.status : null, calls: io.calls };
}

/** 時刻の文字列（`new Date()` は固定できない）だけ伏せる */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function writes(calls) {
  return calls
    .filter((c) => c.kind === 'blob' || (c.kind === 'redis' && c.args[0] !== 'MGET'))
    .map((c) => (c.kind === 'blob'
      ? { blob: c.method, path: c.path, body: c.body }
      : { redis: c.args.map((a) => (ISO_RE.test(String(a)) ? '<iso>' : a)) }));
}
const mgetKeys = (calls) => new Set(calls.filter((c) => c.kind === 'redis' && c.args[0] === 'MGET').flatMap((c) => c.args.slice(1)));
const others = (calls) => calls.filter((c) => c.kind === 'other');

/** ── 代表的なバッチ（本番の実測: 99% が open / delivered だけ・大半は 1 件 / POST）── */
const base = (i, ev, extra = {}) => ({
  email: `member${i}@example.test`,
  timestamp: 1779990000 + i,
  event: ev,
  sg_event_id: `ZXZ0LWlkLTAw${String(i).padStart(4, '0')}`,
  sg_message_id: `msg${i}.filter0001.1234.5678.0`,
  'smtp-id': `<msg${i}@example.test>`,
  ...extra,
});

const LEDGER_ONLY = {
  '単発 open（AK 以外の宛先・custom_args なし）': [base(1, 'open', { useragent: 'Mozilla/5.0', ip: '203.0.113.9', sg_machine_open: false })],
  '単発 delivered': [base(2, 'delivered', { response: '250 2.0.0 OK', tls: 1 })],
  'campaign_id だけを持つ open（台帳の刻印なし → unresolved）': [base(3, 'open', { campaign_id: 'ak-owner-letter', campaign_version: '2' })],
  'AK Marketing の group を持つ open（group は配信停止にしか効かない）': [base(4, 'open', { asm_group_id: 34108, singlesend_id: 'ss-1', marketing_campaign_id: 'ss-1' })],
  'KI の group を持つ delivered': [base(5, 'delivered', { asm_group_id: 99999 })],
  '大文字・前後空白のアドレス': [base(6, 'open', { email: '  Member.Six@Example.TEST ' })],
  'sg_event_id なし（合成キー）': [{ ...base(7, 'delivered'), sg_event_id: undefined }],
  '同じ宛先が 2 回開封（別イベント）': [base(8, 'open'), base(8, 'open', { timestamp: 1779990200, sg_event_id: 'b3Blbi1ldmVudC0wMDA4' })],
  '同じ宛先の delivered と open': [base(9, 'delivered'), base(9, 'open', { timestamp: 1779990100, sg_event_id: 'b3Blbi1ldmVudC0wMDA5' })],
  '同じ sg_event_id の再送が同じバッチに 2 つ': [base(10, 'delivered'), base(10, 'delivered')],
  '10 件の混在バッチ': Array.from({ length: 10 }, (_, k) => base(20 + k, k % 3 ? 'open' : 'delivered')),
  '日本語・記号を含む値': [base(40, 'open', { category: ['メルマガ', 'hibi'], url_offset: { index: 0 } })],
  'timestamp が ISO 文字列': [base(41, 'delivered', { timestamp: '2026-06-01T00:00:00Z' })],
};

for (const [name, events] of Object.entries(LEDGER_ONLY)) {
  test(`同等: ${name}`, async () => {
    io.prospectKeys = new Set();
    const rawBody = JSON.stringify(events);
    const fn = await runFunction(rawBody);
    const ed = await runEdge(rawBody);

    assert.equal(fn.status, 200, 'Function が 200 を返していない');
    assert.equal(ed.decision.action, 'respond', `Edge が処理しなかった（${ed.decision.reason}）`);
    assert.equal(ed.status, 200);
    assert.equal(ed.decision.headers['x-ak-sg-edge'], 'ledger');

    const fw = writes(fn.calls);
    const ew = writes(ed.calls).filter((w) => !(w.redis && w.redis[2] === 'edge_ledger'));
    assert.ok(fw.some((w) => w.blob === 'PUT'), 'Function が台帳 blob を書いていない（前提の崩れ）');
    assert.deepEqual(ew, fw, '外部への書き込みが Function と一致しない');
    assert.deepEqual(mgetKeys(ed.calls), mgetKeys(fn.calls), 'prospect の照会鍵が一致しない');
    assert.equal(others(fn.calls).length, 0, 'Function が Airtable / SendGrid を呼んだ（前提の崩れ）');
    assert.equal(others(ed.calls).length, 0);
    // blob の本文にアドレスが無い
    for (const w of ew) if (w.blob) assert.ok(!/@/.test(w.body), 'blob にアドレスが入った');
  });
}

test('Edge で処理したことは観測カウンタ edge_ledger に 1 足すだけ（他の項目は Function と同じ）', async () => {
  io.prospectKeys = new Set();
  const ed = await runEdge(JSON.stringify(LEDGER_ONLY['単発 open（AK 以外の宛先・custom_args なし）']));
  const extra = writes(ed.calls).filter((w) => w.redis && w.redis[2] === 'edge_ledger');
  assert.deepEqual(extra, [{ redis: ['HINCRBY', 'ak:mkt:events:sink', 'edge_ledger', '20'] }]);
});

test('ほとんどのバッチは Redis 2 コマンド以内（照会 + 開封の記録。Upstash は 1 コマンドごとに課金）', async () => {
  io.prospectKeys = new Set();
  Math.random = () => 0.99;
  try {
    const redisOps = (calls) => calls.filter((c) => c.kind === 'redis').map((c) => c.args[0]);
    const open = await runEdge(JSON.stringify(LEDGER_ONLY['単発 open（AK 以外の宛先・custom_args なし）']));
    assert.equal(open.status, 200);
    assert.deepEqual(redisOps(open.calls), ['MGET', 'HSET']);
    assert.ok(open.calls.some((c) => c.kind === 'blob'), '台帳は間引かない');
    const delivered = await runEdge(JSON.stringify(LEDGER_ONLY['単発 delivered']));
    assert.deepEqual(redisOps(delivered.calls), ['MGET']);
    assert.ok(delivered.calls.some((c) => c.kind === 'blob'), '台帳は間引かない');
  } finally { Math.random = () => 0; }
});

/** ── Function へ渡すべきバッチ（Edge は何も書かない）──────────────────── */
const FORWARD_CASES = {
  bounce: [[base(50, 'bounce', { reason: '550 user unknown', type: 'bounce' })], 'event_type'],
  dropped: [[base(51, 'dropped', { reason: 'Bounced Address' })], 'event_type'],
  'AK Marketing の配信停止': [[base(52, 'group_unsubscribe', { asm_group_id: 34108 })], 'event_type'],
  unsubscribe: [[base(53, 'unsubscribe')], 'event_type'],
  spamreport: [[base(54, 'spamreport')], 'event_type'],
  click: [[base(55, 'click', { url: 'https://analytics.keiba.link/offer/?t=x' })], 'event_type'],
  processed: [[base(56, 'processed')], 'event_type'],
  'open と bounce の混在': [[base(57, 'open'), base(58, 'bounce')], 'event_type'],
  '決済メール（purpose）': [[base(59, 'delivered', { purpose: 'payment_email_v2', record_id: 'recX', idempotency_key: 'k' })], 'custom_args'],
  '配信台帳の刻印（delivery_key）': [[base(60, 'open', { delivery_key: 'a'.repeat(64), campaign_delivery_id: 'recD', customer_record_id: 'recC' })], 'custom_args'],
  '刻印の一部だけ（customer_record_id）': [[base(61, 'open', { customer_record_id: 'recC' })], 'custom_args'],
  'アドレスなし': [[{ ...base(62, 'open'), email: undefined }], 'event_shape'],
  'timestamp なし（台帳が取り込まない）': [[{ ...base(63, 'open'), timestamp: undefined }], 'ledger_reject'],
  '空配列': [[], 'empty'],
  '大文字の種別（Function の各段に任せる）': [[base(64, 'OPEN')], 'event_type'],
};

for (const [name, [events, reason]] of Object.entries(FORWARD_CASES)) {
  test(`Function へ渡す: ${name}`, async () => {
    io.prospectKeys = new Set();
    const ed = await runEdge(JSON.stringify(events));
    assert.equal(ed.decision.action, 'forward');
    assert.equal(ed.decision.reason, reason);
    assert.deepEqual(writes(ed.calls), [], 'forward なのに Edge が書いた（Function と二重になる）');
  });
}

test('Function へ渡す: 宛先に prospect が 1 人でもいる（Function がその人のレコードを書く）', async () => {
  const events = [base(70, 'delivered'), base(71, 'open')];
  io.prospectKeys = new Set([edge.prospectKeyForEmail(events[1].email)]);
  const ed = await runEdge(JSON.stringify(events));
  assert.deepEqual(ed.decision, { action: 'forward', reason: 'prospect_match' });
  assert.deepEqual(writes(ed.calls), []);
  // Function は同じ鍵を引いて prospect を見つける（= 書き込みが発生する経路）
  resetIo();
  const fnCalls = (await runFunction(JSON.stringify(events))).calls;
  assert.ok(mgetKeys(fnCalls).has(edge.prospectKeyForEmail(events[1].email)), 'Function と prospect の鍵の作り方が違う');
  assert.ok(fnCalls.some((c) => c.kind === 'redis' && c.args[0] === 'EVAL'), 'Function が prospect を書いていない（前提の崩れ）');
  io.prospectKeys = new Set();
});

test('Function へ渡す: prospect の照会に失敗（迷ったら渡す）', async () => {
  const d = await edge.handleSendgridWebhookEdge({
    method: 'POST',
    rawBody: JSON.stringify([base(80, 'open')]),
    getHeader: (n) => makeRequest(JSON.stringify([base(80, 'open')])).headers.get(n),
    env: ENV,
    deps: { setBlob: async () => { throw new Error('must not write'); }, redisCmd: async () => { throw new Error('down'); } },
  });
  assert.deepEqual(d, { action: 'forward', reason: 'prospect_lookup_failed' });
});

test('Function へ渡す: 台帳 OFF・書き先が blob 以外・Redis 未設定', async () => {
  const raw = JSON.stringify([base(81, 'open')]);
  for (const [override, reason] of [
    [{ EMAIL_EVENT_LEDGER_ENABLED: 'false' }, 'ledger_disabled'],
    [{ AIRTABLE_API_KEY: '' }, 'ledger_disabled'],
    [{ MARKETING_EVENT_SINK: 'dual' }, 'sink_not_blob'],
    [{ MARKETING_EVENT_SINK: '' }, 'sink_not_blob'],
    [{ UPSTASH_REDIS_REST_TOKEN: '' }, 'redis_not_configured'],
  ]) {
    const ed = await runEdge(raw, override);
    assert.deepEqual(ed.decision, { action: 'forward', reason }, JSON.stringify(override));
    assert.deepEqual(writes(ed.calls), []);
  }
});

test('prospect 反映が OFF なら照会せずに処理する（Function も照会しない）', async () => {
  io.prospectKeys = new Set();
  const raw = JSON.stringify([base(82, 'open')]);
  const ed = await runEdge(raw, { MARKETING_PROSPECT_EVENTS_ENABLED: 'false' });
  assert.equal(ed.status, 200);
  assert.equal(mgetKeys(ed.calls).size, 0);
});

test('Blob に書けなければ 200 を返さず、何も書かずに Function へ渡す（Function が従来どおり書く）', async () => {
  const raw = JSON.stringify([base(83, 'open')]);
  const req = makeRequest(raw);
  const redisWrites = [];
  const d = await edge.handleSendgridWebhookEdge({
    method: 'POST', rawBody: raw, getHeader: (n) => req.headers.get(n), env: ENV,
    deps: {
      setBlob: async () => { throw new Error('blob down'); },
      redisCmd: async (args) => {
        if (args[0] === 'MGET') return args.slice(1).map(() => null);
        redisWrites.push(args);
        return 1;
      },
    },
  });
  assert.deepEqual(d, { action: 'forward', reason: 'blob_write_failed' });
  assert.deepEqual(redisWrites, [], 'Blob 失敗の前に Redis を書いた（Function と二重になる）');
});

test('署名が無い・違う POST は Edge で 403（Function を起動しない）', async () => {
  const raw = JSON.stringify([base(84, 'open')]);
  for (const opts of [{ signature: null }, { signature: sign(raw + 'x') }, { ts: null }]) {
    const req = makeRequest(raw, opts);
    resetIo();
    const d = await edge.handleSendgridWebhookEdge({
      method: 'POST', rawBody: raw, getHeader: (n) => req.headers.get(n), env: ENV,
      deps: { setBlob: async () => { throw new Error('must not write'); }, redisCmd: async () => { throw new Error('must not call'); } },
    });
    assert.equal(d.action, 'respond');
    assert.equal(d.status, 403);
    assert.equal(d.headers['x-ak-sg-edge'], 'reject');
    // Function も同じリクエストを 403 にする
    const res = await fnHandler(makeRequest(raw, opts));
    assert.equal(res.status, 403);
  }
});

test('検証鍵が Edge から読めないときは 403 にせず Function に任せる（Function が fail closed）', async () => {
  const raw = JSON.stringify([base(85, 'open')]);
  const req = makeRequest(raw);
  for (const key of [undefined, '', 'not-a-key']) {
    const d = await edge.handleSendgridWebhookEdge({
      method: 'POST', rawBody: raw, getHeader: (n) => req.headers.get(n),
      env: { ...ENV, SENDGRID_WEBHOOK_VERIFICATION_KEY: key }, deps: null,
    });
    assert.equal(d.action, 'forward', String(key));
  }
});
