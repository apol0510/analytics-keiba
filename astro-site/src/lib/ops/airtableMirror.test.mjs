import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import {
  MIRROR_BASE_ID as BASE, MIRROR_ENDPOINT, deriveMirrorKey, mirrorTarget, mirrorPayload, sendMirror,
  mirrorFetchResponse, mirrorSdkBase, resetMirrorState,
} from './airtableMirror.js';
import { installAirtableCallMeter } from './airtableCallMeter.js';

const Airtable = createRequire(import.meta.url)('airtable');
const api = `https://api.airtable.com/v0/${BASE}`;
const R1 = 'rec00000000000001'; const R2 = 'rec00000000000002';
const rec = (id, fields = { Email: 'x@example.test' }) => ({ id, createdTime: '2026-01-01T00:00:00.000Z', fields });
const env = { AIRTABLE_API_KEY: 'dummy-key' };
const warn = console.warn; let logs = [];
beforeEach(() => { resetMirrorState(); logs = []; console.warn = (...a) => logs.push(a.join(' ')); });
afterEach(() => { console.warn = warn; });

test('写すのは AK の base への書き込みだけ（読み取り・一覧の POST・別の base・別の宛先は写さない）', () => {
  assert.equal(mirrorTarget(`${api}/Customers/${R1}`, 'PATCH'), 'Customers');
  assert.equal(mirrorTarget(`${api}/Customers`, 'post'), 'Customers');
  assert.equal(mirrorTarget(`${api}/Customers?records[]=${R1}`, 'DELETE'), 'Customers');
  assert.equal(mirrorTarget(`${api}/Customers`, 'GET'), null);
  assert.equal(mirrorTarget(`${api}/Customers/listRecords`, 'POST'), null);
  assert.equal(mirrorTarget('https://api.airtable.com/v0/appAAAAAAAAAAAAAA/Customers', 'POST'), null);
  assert.equal(mirrorTarget(`https://api.airtable.com/v0/meta/bases/${BASE}/tables`, 'POST'), null);
  assert.equal(mirrorTarget('https://api.sendgrid.com/v3/mail/send', 'POST'), null);
});

test('応答から写す分を取り出す（作成・更新・upsert・削除・1 件の応答）', () => {
  assert.deepEqual(mirrorPayload(rec(R1)), { records: [rec(R1)], deleted: [] });
  assert.deepEqual(mirrorPayload({ records: [rec(R1), rec(R2)], createdRecords: [R1], updatedRecords: [R2] }).records.length, 2);
  assert.deepEqual(mirrorPayload({ records: [{ id: R1, deleted: true }] }), { records: [], deleted: [R1] });
  assert.equal(mirrorPayload({ error: { type: 'X' } }), null);
  assert.equal(mirrorPayload(null), null);
});

test('鍵は Airtable の鍵から作り、Airtable の鍵そのものは送らない', async () => {
  const want = createHmac('sha256', 'dummy-key').update('ak-airtable-d1-mirror:v1').digest('hex');
  assert.equal(await deriveMirrorKey('dummy-key'), want);
  let sent;
  assert.equal(await sendMirror('Customers', { records: [rec(R1)], deleted: [] }, { env, fetchImpl: async (u, i) => { sent = { u, i }; return { ok: true }; } }), true);
  assert.equal(sent.u, `${MIRROR_ENDPOINT}/mirror/${BASE}/Customers`);
  assert.equal(sent.i.headers.Authorization, `Bearer ${want}`);
  assert.ok(!JSON.stringify(sent).includes('dummy-key'));
  assert.equal(await sendMirror('Customers', { records: [rec(R1)], deleted: [] }, { env: {}, fetchImpl: async () => { throw new Error('送らない'); } }), false);
});

test('失敗しても例外を投げず、続けて失敗したら 1 分送らない。ログに中身を出さない', async () => {
  let n = 0; const fetchImpl = async () => { n += 1; if (n === 2) throw new Error('x@example.test'); return { ok: false, status: 500 }; };
  const p = { records: [rec(R1)], deleted: [] };
  for (let i = 0; i < 5; i += 1) assert.equal(await sendMirror('Customers', p, { env, fetchImpl, nowMs: 1000 }), false);
  assert.equal(n, 3);
  assert.equal(await sendMirror('Customers', p, { env, fetchImpl: async () => ({ ok: true }), nowMs: 1000 + 60001 }), true);
  assert.equal(logs.length, 3);
  assert.ok(!logs.join('').includes('example.test') && !logs.join('').includes(R1));
});

test('包んだ fetch: 書き込みの応答は呼び出し側でも読める・写しが落ちても応答は変わらない', async () => {
  const orig = globalThis.fetch; const sent = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://redis.example')) return new Response('[]');
    if (u.startsWith(MIRROR_ENDPOINT)) { sent.push(JSON.parse(init.body)); throw new Error('down'); }
    return new Response(JSON.stringify({ records: [rec(R1)] }), { status: u.includes('bad') ? 422 : 200 });
  };
  try {
    assert.equal(installAirtableCallMeter({ source: 's', env: { ...env, UPSTASH_REDIS_REST_URL: 'https://redis.example', UPSTASH_REDIS_REST_TOKEN: 't' } }), true);
    const r = await globalThis.fetch(`${api}/Customers`, { method: 'PATCH', body: '{}' });
    assert.equal((await r.json()).records[0].id, R1);
    await globalThis.fetch(`${api}/Customers`);
    await globalThis.fetch(`${api}/Customers/listRecords`, { method: 'POST', body: '{}' });
    assert.equal((await globalThis.fetch(`${api}/bad`, { method: 'POST', body: '{}' })).status, 422);
    assert.equal(sent.length, 1, '成功した書き込み 1 回だけ写す');
  } finally {
    globalThis.fetch = orig; delete globalThis.__akOriginalFetch; delete globalThis[Symbol.for('ak.airtableCallMeter.installed')];
  }
  assert.equal(await mirrorFetchResponse(`${api}/Customers`, { method: 'POST' }, { ok: true }), false, '複製できない応答は触らない');
});

test('airtable SDK: create / update / destroy を写し、読み取りとエラーは写さない。写しが落ちても SDK の結果は同じ', async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); res.setHeader('content-type', 'application/json');
    if (u.pathname.includes('Broken')) { res.statusCode = 422; return res.end(JSON.stringify({ error: { type: 'INVALID', message: 'm' } })); }
    if (req.method === 'GET') return res.end(JSON.stringify({ records: [rec(R1)] }));
    if (req.method === 'DELETE') return res.end(JSON.stringify(u.pathname.endsWith(R1) ? { id: R1, deleted: true } : { records: [{ id: R2, deleted: true }] }));
    return res.end(JSON.stringify(u.pathname.endsWith(R1) ? rec(R1, { Email: 'one@example.test' }) : { records: [rec(R1), rec(R2)] }));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const sent = []; let down = false;
  const fetchImpl = async (u, i) => { if (down) throw new Error('down'); sent.push({ table: u.split('/').pop(), ...JSON.parse(i.body) }); return { ok: true }; };
  try {
    const endpointUrl = `http://127.0.0.1:${server.address().port}`;
    const base = mirrorSdkBase(new Airtable({ apiKey: 'k', endpointUrl }).base(BASE), { env, fetchImpl });
    assert.equal(mirrorSdkBase(base), base, '2 回包まない');
    assert.equal((await base('Customers').create([{ fields: {} }, { fields: {} }])).length, 2);
    assert.equal((await base('Customers').update(R1, { Email: 'one@example.test' })).fields.Email, 'one@example.test');
    await base('AuthTokens').update([{ id: R1, fields: { Used: true } }]);
    await base('Customers').destroy(R1); await base('Customers').destroy([R2]);
    assert.equal((await base('Customers').select({ maxRecords: 1 }).firstPage()).length, 1);
    await assert.rejects(base('Broken').create({}), (e) => e.error === 'INVALID');
    assert.deepEqual(sent.map((s) => [s.table, s.records.length, s.deleted.length]), [['Customers', 2, 0], ['Customers', 1, 0], ['AuthTokens', 2, 0], ['Customers', 0, 1], ['Customers', 0, 1]]);
    down = true;
    assert.equal((await base('Customers').update(R1, { Email: 'y' })).id, R1);
    const other = new Airtable({ apiKey: 'k', endpointUrl }).base('appAAAAAAAAAAAAAA'); const before = other._base.runAction;
    assert.equal(mirrorSdkBase(other)._base.runAction, before, '別の base はそのまま');
  } finally { server.close(); }
});

test('guard: SDK で Airtable へ書く Function は写しを入れている', () => {
  const dir = new URL('../../../netlify/functions/', import.meta.url); const missing = [];
  // login-rate-limiter の LoginBlacklist は base に無い表で、書き込みは成功しない（2026-12-21 に schema で確認）
  const known = new Set(['login-rate-limiter.js']);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js') && !known.has(n))) {
    const s = readFileSync(new URL(f, dir), 'utf8');
    if (/require\('airtable'\)|from 'airtable'/.test(s) && /(\bbase\('[^']+'\)|[tT]able)\s*\.(create|update|replace|destroy)\(/.test(s) && !s.includes('mirrorSdkBase(')) missing.push(f);
  }
  assert.deepEqual(missing, []);
});

test('guard: fetch で Airtable へ書く Function は、書く前に fetch を包んでいる（包まないと無料登録の StepEnrollments などが写しに入らない）', () => {
  const dir = new URL('../../../netlify/functions/', import.meta.url); const missing = []; let checked = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const s = readFileSync(new URL(f, dir), 'utf8');
    const direct = /api\.airtable\.com/.test(s) && /method:\s*['"](POST|PATCH|PUT|DELETE)/.test(s);
    const use = direct ? s.search(/\bfetch\(/) : s.search(/newsletter\/step-enroll\.js/);
    if (use < 0) continue;
    checked += 1;
    const wrap = s.indexOf('installAirtableCallMeter({');
    // ESM は module の先頭の実行で包む。CommonJS は handler の中なので、使う前に呼んでいることまで見る
    if (wrap < 0 || (/^exports\.handler/m.test(s) && wrap > use)) missing.push(f);
  }
  assert.ok(checked > 3, '検査の対象が見つからない');
  assert.deepEqual(missing, []);
});

test('無料登録の enroll: fetch を包んだ後に呼ぶと、作った StepEnrollments が写しへ送られる', async () => {
  const { enrollSignupOnboarding } = await import('../newsletter/step-enroll.js');
  const installed = Symbol.for('ak.airtableCallMeter.installed');
  const saved = { fetch: globalThis.fetch, orig: globalThis.__akOriginalFetch, flag: globalThis[installed] };
  const sent = []; const json = (b) => new Response(JSON.stringify(b), { status: 200 });
  resetMirrorState(); delete globalThis[installed];
  globalThis.fetch = async (u, i = {}) => {
    const url = String(u);
    if (url.includes('/mirror/')) { sent.push({ table: url.split('/').pop(), ...JSON.parse(i.body) }); return json({ ok: true }); }
    if (url.startsWith('https://api.airtable.com/')) return json(i.method === 'POST' ? rec(R1, JSON.parse(i.body).fields) : { records: [] });
    return json({ result: 2 });
  };
  try {
    assert.equal(installAirtableCallMeter({ source: 'auth-user', env: { ...env, UPSTASH_REDIS_REST_URL: 'https://redis.example.test', UPSTASH_REDIS_REST_TOKEN: 't' } }), true);
    const r = await enrollSignupOnboarding({ apiKey: 'k', baseId: BASE, email: 'new@example.test' });
    assert.equal(r.created, true);
    assert.deepEqual(sent.map((s) => [s.table, s.records.length, s.records[0].id]), [['StepEnrollments', 1, R1]]);
  } finally {
    globalThis.fetch = saved.fetch; globalThis.__akOriginalFetch = saved.orig;
    if (saved.flag) globalThis[installed] = saved.flag; else delete globalThis[installed];
    resetMirrorState();
  }
});
