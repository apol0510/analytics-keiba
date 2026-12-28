/** AK Weekly を Email API で送る（2026-12-20 MK 承認・MKD-0137）。実送信はしない（HTTP・Redis・Blobs は模擬） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  selectRecipients, buildWeeklyPayloads, scheduleWeekly, fetchGroupUnsubscribes, readWeeklySendNames,
  sumCategoryStats, MAX_PER_REQUEST, WEEKLY_SENDS_KEY, WEEKLY_SUPPRESSION_LISTS,
} from './weeklyMailSend.js';
import {
  addToWeeklyAudience, readWeeklyAudience, countWeeklyAudience, applyWeeklyAudienceAdd, memberKey,
} from './weeklyAudience.js';
import { isSelectionFinished } from './sendgridSelectionExit.js';
import { collectMarketingOverview } from './marketingOverview.js';
import { fetchProviderSuppression } from './providerSuppression.js';
import { PROSPECT_STATE } from './prospectPolicy.js';

const SLOT = { name: 'AK Weekly 2026-12-23', sendAt: '2026-12-23T10:00:00.000Z' };
const RENDERED = { subject: 's', text: 't <%asm_group_unsubscribe_raw_url%>', html: '<p>h</p>' };
const people = (n) => Array.from({ length: n }, (_, i) => `u${i}@example.test`);

function memStore() {
  const m = new Map();
  return {
    m,
    setJSON: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); },
    get: async (k) => (m.has(k) ? m.get(k) : null),
    list: async ({ prefix }) => ({ blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
}
function memRedis() {
  const h = new Map();
  const cmd = async ([op, key, f, v]) => {
    assert.equal(key, WEEKLY_SENDS_KEY);
    if (op === 'HKEYS') return [...h.keys()];
    if (op === 'HSETNX') { if (h.has(f)) return 0; h.set(f, v); return 1; }
    if (op === 'HSET') { h.set(f, v); return 0; }
    if (op === 'HDEL') return h.delete(f) ? 1 : 0;
    throw new Error(op);
  };
  cmd.h = h;
  return cmd;
}
/** mail/send の応答を順に返す。数値以外（'throw'）は通信の失敗 */
function fakeFetch(sendStatuses = []) {
  const calls = [];
  const q = [...sendStatuses];
  const f = async (url, init = {}) => {
    const path = url.replace('https://api.sendgrid.com', '');
    calls.push({ path, body: init.body ? JSON.parse(init.body) : null });
    if (path === '/v3/mail/batch') return { ok: true, status: 201, json: async () => ({ batch_id: 'B1' }) };
    const s = q.length ? q.shift() : 202;
    if (s === 'throw') throw new Error('network');
    return { ok: s < 400, status: s, json: async () => ({}) };
  };
  f.calls = calls;
  f.sends = () => calls.filter((c) => c.path === '/v3/mail/send');
  return f;
}
const run = (over) => scheduleWeekly({ slot: SLOT, rendered: RENDERED, to: people(3), apiKey: 'k', ...over });

test('1 人 1 通・互いのアドレスは見えない・配信停止・差出人・予約時刻・計測が Single Send と同じ', () => {
  const [p, ...rest] = buildWeeklyPayloads({ name: SLOT.name, rendered: RENDERED, to: people(760), sendAt: SLOT.sendAt, batchId: 'B1' });
  assert.equal(rest.length, 0);
  assert.equal(p.personalizations.length, 760);
  for (const x of p.personalizations) assert.deepEqual([Object.keys(x), x.to.length], [['to'], 1]);
  assert.deepEqual(p.from, { email: 'noreply@keiba.link', name: 'KEIBA Analytics' });
  assert.deepEqual(p.reply_to, { email: 'support@keiba.link' });
  assert.equal(p.asm.group_id, 34108);
  assert.equal(p.send_at, Date.UTC(2026, 11, 23, 10) / 1000);
  assert.equal(p.batch_id, 'B1');
  assert.deepEqual(p.categories, ['ak-weekly', SLOT.name]);
  assert.equal(p.tracking_settings.open_tracking.enable, true);
  assert.equal(p.tracking_settings.click_tracking.enable, true);
  assert.deepEqual(p.content.map((c) => c.type), ['text/plain', 'text/html']);
});

test('1,000 人を超えたら分け、全員にちょうど 1 回', () => {
  const ps = buildWeeklyPayloads({ name: 'n', rendered: RENDERED, to: people(2001), sendAt: SLOT.sendAt, batchId: 'B' });
  assert.deepEqual(ps.map((p) => p.personalizations.length), [MAX_PER_REQUEST, MAX_PER_REQUEST, 1]);
  assert.equal(new Set(ps.flatMap((p) => p.personalizations.map((x) => x.to[0].email))).size, 2001);
});

test('配信停止・bounce の人を外す。照合の結果が無ければ送らない', () => {
  const r = selectRecipients({ audience: ['A@example.test', 'a@example.test', 'b@example.test'], suppressed: new Set(['b@example.test']) });
  assert.deepEqual(r, { to: ['a@example.test'], excluded: 1 });
  assert.throws(() => selectRecipients({ audience: ['a@example.test'] }), /suppression_missing/);
});

test('bounce・苦情・無効・全体停止は外す。一時的な受信拒否は外さない（Single Send と同じ宛先）', async () => {
  assert.deepEqual(WEEKLY_SUPPRESSION_LISTS.map((l) => l.key), ['bounces', 'spam_reports', 'invalid_emails', 'global_unsubscribes']);
  const paths = [];
  const r = await fetchProviderSuppression({
    apiKey: 'k', useCache: false, lists: WEEKLY_SUPPRESSION_LISTS,
    fetchImpl: async (u) => { paths.push(u); return { ok: true, json: async () => [] }; },
  });
  assert.equal(r.ok, true);
  assert.equal(paths.length, 4);
  assert.equal(paths.some((u) => u.includes('/blocks')), false);
});

test('配信停止の一覧・送った枠の一覧が読めなければ投げる（送らない）', async () => {
  await assert.rejects(fetchGroupUnsubscribes({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 500 }) }), /http_500/);
  await assert.rejects(fetchGroupUnsubscribes({ apiKey: 'k', fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), /invalid/);
  await assert.rejects(readWeeklySendNames({ redis: async () => null }), /unreadable/);
});

test('予約できたら枠を記録し、同じ枠は 2 回送らない', async () => {
  const redis = memRedis();
  const f = fakeFetch();
  const a = await run({ redis, fetchImpl: f, excluded: 2 });
  assert.deepEqual(a, { ok: true, reason: null, accepted: 3, sideEffects: 'mail_scheduled' });
  const rec = JSON.parse(redis.h.get(SLOT.name));
  assert.deepEqual([rec.state, rec.accepted, rec.excluded, rec.batchId], ['scheduled', 3, 2, 'B1']);
  assert.equal(/@/.test(redis.h.get(SLOT.name)), false, '記録にアドレスを残さない');
  const b = await run({ redis, fetchImpl: f });
  assert.equal(b.reason, 'already_planned');
  assert.equal(f.sends().length, 1);
});

test('はっきり断られたら枠を戻す・届いたか分からなければ枠を残す（二重に送らない）', async () => {
  const r1 = memRedis();
  assert.equal((await run({ redis: r1, fetchImpl: fakeFetch([401]) })).reason, 'mail_http_401');
  assert.equal(r1.h.size, 0);
  const r2 = memRedis();
  assert.equal((await run({ redis: r2, fetchImpl: fakeFetch(['throw']) })).ok, false);
  assert.equal(JSON.parse(r2.h.get(SLOT.name)).state, 'unknown');
  const r3 = memRedis();
  const p = await run({ redis: r3, fetchImpl: fakeFetch([202, 500]), to: people(1500) });
  assert.deepEqual([p.ok, p.accepted], [false, 1000]);
  assert.equal(JSON.parse(r3.h.get(SLOT.name)).state, 'partial');
});

test('宛先 0 人・取り消し番号が取れないときは何も送らない', async () => {
  const f = fakeFetch();
  assert.equal((await run({ redis: memRedis(), fetchImpl: f, to: [] })).reason, 'no_recipients');
  const bad = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const redis = memRedis();
  assert.equal((await run({ redis, fetchImpl: bad })).reason, 'batch_http_500');
  assert.equal(redis.h.size + f.calls.length, 0);
});

test('宛先は 1 人 1 件。何度足しても増えない。1 件でも読めなければ送らない', async () => {
  const store = memStore();
  await addToWeeklyAudience({ store, emails: ['A@example.test', 'b@example.test', 'broken'], source: 'x' });
  await addToWeeklyAudience({ store, emails: ['a@example.test'], source: 'y' });
  assert.equal(await countWeeklyAudience({ store }), 2);
  assert.deepEqual((await readWeeklyAudience({ store })).sort(), ['a@example.test', 'b@example.test']);
  for (const k of store.m.keys()) assert.equal(k.includes('@'), false, '鍵にアドレスを入れない');
  store.m.set(memberKey('c@example.test'), null);
  await assert.rejects(readWeeklyAudience({ store }), /unreadable/);
});

test('webhook は反応した人だけを足し、書けなければ再送を求める', async () => {
  const store = memStore();
  const changes = [
    { email: 'e@example.test', state: PROSPECT_STATE.ENGAGED }, { email: 'p@example.test', state: PROSPECT_STATE.PROMOTED },
    { email: 's@example.test', state: PROSPECT_STATE.SUPPRESSED }, { email: 'x@example.test', state: PROSPECT_STATE.EXHAUSTED },
  ];
  const ok = await applyWeeklyAudienceAdd({ changes, getStore: async () => store });
  assert.deepEqual([ok.入れた件数, ok.criticalFailure], [2, false]);
  assert.deepEqual((await readWeeklyAudience({ store })).sort(), ['e@example.test', 'p@example.test']);
  const ng = await applyWeeklyAudienceAdd({ changes, getStore: async () => { throw new Error('a@example.test'); } });
  assert.equal(ng.criticalFailure, true);
  assert.equal(/@/.test(JSON.stringify(ng)), false);
});

test('選別の終了は env の時刻で決める。読めなければ終わっていない扱い', () => {
  const env = { SENDGRID_SELECTION_ENDS_AT: '2026-09-30T03:30:00Z' };
  assert.equal(isSelectionFinished(env, Date.UTC(2026, 11, 20)), true);
  assert.equal(isSelectionFinished(env, Date.UTC(2026, 8, 29)), false);
  assert.equal(isSelectionFinished({}, Date.UTC(2026, 11, 20)), false);
});

test('管理画面の数: Marketing API を呼ばず、枠の記録と category 集計から出す', async () => {
  const urls = [];
  const store = memStore();
  await addToWeeklyAudience({ store, emails: people(5), source: 'x' });
  const rec = (sendAt) => JSON.stringify({ state: 'scheduled', sendAt, accepted: 5 });
  const out = await collectMarketingOverview({
    apiKey: 'k', audienceStore: store,
    env: { SENDGRID_SELECTION_ENDS_AT: '2026-09-30T03:30:00Z', SENDGRID_WEEKLY_ENABLED: 'true' },
    redisCmd: async ([op]) => (op === 'HGETALL'
      ? ['AK Weekly a', rec('2026-01-01T10:00:00.000Z'), 'AK Weekly b', rec('2999-01-01T10:00:00.000Z')] : op === 'SCARD' ? 1 : null),
    fetchImpl: async (u) => {
      urls.push(u);
      return { ok: true, json: async () => [{ stats: [{ metrics: { requests: 5, delivered: 4, unique_opens: 2, unsubscribes: 1 } }] }] };
    },
  });
  assert.equal(urls.some((u) => u.includes('/v3/marketing/')), false);
  assert.deepEqual(out['選別'], { 終了: true });
  assert.equal(out['反応']['継続list'], 5);
  assert.deepEqual([out['週次']['予約'], out['週次']['送信済み'], out['週次']['次の配信']], [1, 1, '2999-01-01T10:00:00.000Z']);
  assert.deepEqual(out['週次']['実績'], { delivered: 4, 開封: 2, 配信停止: 1 });
  assert.equal(sumCategoryStats(null).requests, 0);
});

test('定期実行と webhook は Marketing API に依存しない', () => {
  const read = (f) => readFileSync(new URL(`../../../netlify/functions/${f}`, import.meta.url), 'utf8');
  const cron = read('cron-sendgrid-weekly.js').replace(/\/\*\*[\s\S]*?\*\//g, '');
  assert.equal(cron.includes('/v3/marketing'), false);
  assert.match(cron, /if \(!provider\.ok\) throw/);
  assert.match(read('sendgrid-webhook.js'), /if \(isSelectionFinished\(process\.env, receivedAtMs\)\) selectionExit = await applyWeeklyAudienceAdd/);
  assert.match(read('cron-sendgrid-selection-watch.js'), /reason: 'selection_finished'/);
});
