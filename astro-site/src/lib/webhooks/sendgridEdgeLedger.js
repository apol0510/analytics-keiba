/**
 * sendgridEdgeLedger.js — SendGrid Event Webhook の **Edge 前段**（判定と台帳だけの書き込み）。
 *
 * ── なぜ ────────────────────────────────────────────────────
 * Event Webhook は 1 日 約 1,300 回 POST され、その 99% は open / delivered だけのバッチ
 * （大半は AK の顧客ではない宛先＝HIBI などのメルマガ）。これらに対して
 * `netlify/functions/sendgrid-webhook.js` が行うのは**配信反応の台帳（Blob）への追記と
 * Redis の集計だけ**で、Airtable も顧客レコードも触らない。Netlify の Functions は
 * サイト単位で月 125,000 回までなので、この分を Edge（別枠）で済ませる。
 *
 * ── 原則（テストで固定）──────────────────────────────────────
 * 1. **迷ったら Function へそのまま渡す**（raw body・ヘッダを変えずに `context.next()`）。
 *    Function は従来どおり署名を検証し直し、全段を実行する。
 * 2. Edge が自分で処理するのは「Function が台帳と集計以外に**何もしない**」と
 *    言い切れるバッチだけ:
 *      - 全イベントが `open` / `delivered`
 *      - 決済メール（`purpose`）・配信台帳の刻印（`delivery_key` 等）を持たない
 *      - 見込み客（prospect）に該当する宛先が 1 人もいない（Redis で確かめる。引けなければ渡す）
 *      - 台帳が有効（`EMAIL_EVENT_LEDGER_ENABLED=true`）で、書き先が `blob` だけ
 * 3. 台帳の行・blob のキーと本文・Redis への書き込みは Function と**同じ関数**で作る
 *    （`emailEventLedger.js` / `emailEventSink.js` / `emailEventBlobStore.js` /
 *    `engagementSignalStore.js`）。同等性は `sendgridEdgeLedger.equivalence.test.mjs` が
 *    実物の Function と突き合わせて固定する。
 * 4. **Blob に書けたときだけ 200**。書けなければ（まだ何も書いていないので）Function へそのまま渡す。
 * 5. 署名検証は fail closed（WebCrypto 版・Node 版と同じ規則）。検証鍵が Edge から
 *    読めないときだけは 403 にせず Function へ渡す（Function が fail closed で判定する）。
 * 6. ログ・応答に**件数と理由コードだけ**を出す（アドレス・hash・鍵・ID を出さない）。
 */

import { createHash } from 'node:crypto';
import {
  SIGNATURE_HEADER, TIMESTAMP_HEADER, SIGNATURE_REASON, resolveMaxSkewSec, signatureFailureStatus,
} from './sendgridSignature.js';
import { verifySendgridEventWebhookSignatureWebCrypto } from './sendgridSignatureWebCrypto.js';
import { buildLedgerBatch, isLedgerWriteEnabled } from './emailEventLedger.js';
import {
  resolveEventSinkMode, writeEventBatch, EVENT_SINK, SINK_HEALTH_KEY, toSinkEvent,
} from './emailEventSink.js';
import { createEmailEventBlobStore } from './emailEventBlobStore.js';
import { createEngagementSignalStore } from '../marketing/engagementSignalStore.js';

/** Edge が自分で処理してよいイベント種別（これ以外が 1 つでもあれば Function へ） */
export const EDGE_LEDGER_EVENT_TYPES = Object.freeze(['open', 'delivered']);

/**
 * これらのキーが 1 つでも値を持つイベントは Function へ渡す。
 *  - `purpose`: 決済メール（`paymentEmailWebhook.js`）
 *  - `delivery_key` / `campaign_delivery_id` / `customer_record_id`: 配信台帳との突合（Airtable を読む）
 */
export const FORWARD_IF_PRESENT = Object.freeze([
  'purpose', 'delivery_key', 'campaign_delivery_id', 'customer_record_id',
]);

/** prospect レコードの鍵（`prospectStore.js` の `prospectKey(emailHash(email))` と同じ） */
export const PROSPECT_KEY_PREFIX = 'ak:prospect:p:';
const MGET_CHUNK = 500;

/** Function へ渡す理由（固定コード） */
export const FORWARD = Object.freeze({
  METHOD: 'method',
  KEY_UNAVAILABLE: 'verification_key_unavailable',
  KEY_INVALID: 'verification_key_invalid',
  BAD_JSON: 'bad_json',
  NOT_ARRAY: 'not_array',
  EMPTY: 'empty',
  LEDGER_DISABLED: 'ledger_disabled',
  SINK_NOT_BLOB: 'sink_not_blob',
  REDIS_NOT_CONFIGURED: 'redis_not_configured',
  EVENT_TYPE: 'event_type',
  EVENT_SHAPE: 'event_shape',
  CUSTOM_ARGS: 'custom_args',
  LEDGER_REJECT: 'ledger_reject',
  PROSPECT_MATCH: 'prospect_match',
  PROSPECT_LOOKUP_FAILED: 'prospect_lookup_failed',
  TOO_LARGE: 'too_large',
  BLOB_WRITE_FAILED: 'blob_write_failed',
});

export const sha256Hex = (s) => createHash('sha256').update(String(s), 'utf8').digest('hex');

/** `prospectPolicy.normalizeEmail` と同じ（trim → 小文字） */
const normalizeEmail = (raw) => String(raw ?? '').trim().toLowerCase();

export const prospectKeyForEmail = (email) => `${PROSPECT_KEY_PREFIX}${sha256Hex(normalizeEmail(email))}`;

const hasValue = (v) => v !== undefined && v !== null && String(v).trim() !== '';

/** Function と同じ「台帳が書ける」条件（`applyEmailEventLedger` の `enabled`） */
export function ledgerEnabled(env) {
  return isLedgerWriteEnabled(env) && !!(env && env.AIRTABLE_API_KEY) && !!(env && env.AIRTABLE_BASE_ID);
}

export function redisConfigured(env) {
  return !!(env && env.UPSTASH_REDIS_REST_URL) && !!(env && env.UPSTASH_REDIS_REST_TOKEN);
}

/** Function の `applyProspectEvents` が動く条件 */
export function prospectEventsEnabled(env) {
  return !!env && env.MARKETING_PROSPECT_EVENTS_ENABLED === 'true' && redisConfigured(env);
}

/**
 * Redis を引かずに決められる判定（純粋）。
 * @returns {{route:'forward', reason:string} | {route:'candidate', emails:string[]}}
 */
export function triageEvents({ events, env }) {
  if (!Array.isArray(events)) return { route: 'forward', reason: FORWARD.NOT_ARRAY };
  if (events.length === 0) return { route: 'forward', reason: FORWARD.EMPTY };
  if (events.length > 1000) return { route: 'forward', reason: FORWARD.TOO_LARGE };
  if (!ledgerEnabled(env)) return { route: 'forward', reason: FORWARD.LEDGER_DISABLED };
  if (resolveEventSinkMode(env) !== EVENT_SINK.BLOB) return { route: 'forward', reason: FORWARD.SINK_NOT_BLOB };
  if (!redisConfigured(env)) return { route: 'forward', reason: FORWARD.REDIS_NOT_CONFIGURED };

  const emails = new Set();
  for (const ev of events) {
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return { route: 'forward', reason: FORWARD.EVENT_SHAPE };
    // 種別は Function 側の各段と同じく**そのままの文字列**で見る（大文字・空白は Function に任せる）
    if (!EDGE_LEDGER_EVENT_TYPES.includes(ev.event)) return { route: 'forward', reason: FORWARD.EVENT_TYPE };
    if (typeof ev.email !== 'string' || ev.email.trim() === '') return { route: 'forward', reason: FORWARD.EVENT_SHAPE };
    if (FORWARD_IF_PRESENT.some((k) => hasValue(ev[k]))) return { route: 'forward', reason: FORWARD.CUSTOM_ARGS };
    emails.add(normalizeEmail(ev.email));
  }
  return { route: 'candidate', emails: [...emails] };
}

/**
 * 宛先に prospect が 1 人でもいれば Function へ（Function はその人のレコードを書く）。
 * 引けなければ Function へ（迷ったら渡す）。
 */
export async function lookupProspects({ emails, redisCmd }) {
  try {
    for (let i = 0; i < emails.length; i += MGET_CHUNK) {
      const part = emails.slice(i, i + MGET_CHUNK);
      // eslint-disable-next-line no-await-in-loop
      const r = await redisCmd(['MGET', ...part.map(prospectKeyForEmail)]);
      if (!Array.isArray(r) || r.length !== part.length) return { ok: false };
      if (r.some((v) => v !== null && v !== undefined)) return { ok: true, match: true };
    }
    return { ok: true, match: false };
  } catch {
    return { ok: false };
  }
}

/**
 * 台帳だけのバッチを書く（Function の `applyEmailEventLedger` の blob モードと同じ手順）。
 *
 * @param {{events:object[], env:object, nowFn?:()=>number,
 *          deps:{setBlob:(key:string, body:string)=>Promise<void>, redisCmd:(args:string[])=>Promise<any>}}} input
 * @returns {Promise<{ok:boolean, reason?:string, summary:object}>}
 */
export async function writeLedgerOnlyBatch({ events, env, nowFn = Date.now, deps }) {
  const { setBlob, redisCmd } = deps;
  const batch = buildLedgerBatch({
    rawEvents: events,
    deliveryIndex: new Map(), // 刻印（delivery_key 等）を持つバッチは triage で Function へ渡している
    receivedAtMs: nowFn(),
    hashFn: sha256Hex,
    verification: 'verified',
    createdBy: 'sendgrid-webhook',
  });
  const rejectedCount = Object.values(batch.rejected).reduce((a, b) => a + b, 0);
  if (rejectedCount > 0 || batch.rows.length === 0) {
    return { ok: false, reason: FORWARD.LEDGER_REJECT, summary: { received: batch.received } };
  }

  const sinkMode = resolveEventSinkMode(env);
  const sinkEvents = batch.rows.map(toSinkEvent);
  const receivedAtMs = nowFn();

  let sink;
  try {
    sink = await writeEventBatch({
      mode: sinkMode,
      events: sinkEvents,
      receivedAtMs,
      writeAirtable: async () => { throw new Error('edge_ledger:airtable_not_supported'); },
      writeBlob: async ({ events: evs, receivedAtMs: at }) => {
        const blob = createEmailEventBlobStore({ setBlob, hashFn: sha256Hex });
        return blob.writeBatch({ events: evs, receivedAtMs: at });
      },
      writeCounters: async (tally) => {
        for (const [key, byType] of Object.entries(tally)) {
          for (const [type, n] of Object.entries(byType)) {
            // eslint-disable-next-line no-await-in-loop
            await redisCmd(['HINCRBY', key, type, String(n)]);
          }
        }
      },
    });
  } catch {
    // blob モードで Blob に書けない = 記録先が無い。200 を返さない（呼び出し側が Function へ渡す）
    return { ok: false, reason: 'blob_write_failed', summary: { received: batch.received, accepted: batch.accepted } };
  }

  // 配信索引（deliveryEventIndex）は resolved のイベントだけが対象。ここに来るバッチは全件 unresolved
  const deliveryIndex = 'skipped';

  let engagementSignal = 'skipped';
  try {
    const store = createEngagementSignalStore({ redisCmd });
    const r = await store.record({ events: sinkEvents, receivedAtMs });
    engagementSignal = r.ok ? 'ok' : 'failed';
  } catch {
    engagementSignal = 'failed';
  }

  if (sink.degraded.length > 0) {
    console.warn('⚠️ [sendgrid-webhook-edge] event sink degraded:', sink.degraded.join(','));
  }

  // 観測カウンタ（Function と同じ項目）＋ Edge で処理した件数（edge_ledger）
  try {
    const bumps = [
      ['mode_' + sinkMode, 1],
      ['airtable_' + sink.airtable, 1],
      ['blob_' + sink.blob, 1],
      ['counters_' + sink.counters, 1],
      ['edge_ledger', 1],
    ];
    for (const [field, n] of bumps) {
      // eslint-disable-next-line no-await-in-loop
      await redisCmd(['HINCRBY', SINK_HEALTH_KEY, field, String(n)]);
    }
    if (sink.degraded.length > 0) {
      await redisCmd(['HSET', SINK_HEALTH_KEY, 'last_degraded', sink.degraded.join(',')]);
    }
    if (sink.blobKey) await redisCmd(['HSET', SINK_HEALTH_KEY, 'last_blob_written_at', new Date().toISOString()]);
  } catch {
    // 観測できないだけ
  }

  return {
    ok: true,
    summary: {
      received: batch.received,
      accepted: batch.accepted,
      byResolution: batch.byResolution,
      sink: {
        mode: sinkMode, airtable: sink.airtable, blob: sink.blob, counters: sink.counters,
        engagementSignal, deliveryIndex,
      },
    },
  };
}

function json(status, body, extraHeaders = {}) {
  return {
    action: 'respond',
    status,
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extraHeaders },
  };
}

/** Edge が付ける目印（理由コードだけ。値は入れない） */
export const EDGE_HEADER = 'x-ak-sg-edge';

/**
 * 1 リクエストを判定する。
 *
 * @param {{method:string, rawBody:string|null, getHeader:(name:string)=>string|null,
 *          env:object, nowFn?:()=>number,
 *          deps:{setBlob:Function, redisCmd:Function}|null}} input
 * @returns {Promise<{action:'forward', reason:string} |
 *                   {action:'respond', status:number, body:string, headers:object}>}
 */
export async function handleSendgridWebhookEdge({
  method, rawBody, getHeader, env, nowFn = Date.now, deps,
}) {
  if (method !== 'POST') return { action: 'forward', reason: FORWARD.METHOD };
  if (typeof rawBody !== 'string') return { action: 'forward', reason: FORWARD.EVENT_SHAPE };

  const publicKeyBase64 = env && env.SENDGRID_WEBHOOK_VERIFICATION_KEY;
  // 鍵が Edge から読めないときは判定を Function に任せる（Function は鍵が無ければ 403）
  if (typeof publicKeyBase64 !== 'string' || publicKeyBase64.trim() === '') {
    return { action: 'forward', reason: FORWARD.KEY_UNAVAILABLE };
  }

  const verification = await verifySendgridEventWebhookSignatureWebCrypto({
    publicKeyBase64,
    signatureBase64: getHeader(SIGNATURE_HEADER),
    timestamp: getHeader(TIMESTAMP_HEADER),
    rawBody,
    nowMs: nowFn(),
    maxSkewSec: resolveMaxSkewSec(env || {}),
  });
  if (!verification.ok) {
    // Edge で鍵を読めないだけ（Function の Node 版は読めるかもしれない）なら渡す
    if (verification.reason === SIGNATURE_REASON.KEY_INVALID) {
      return { action: 'forward', reason: FORWARD.KEY_INVALID };
    }
    console.warn('🚫 [sendgrid-webhook-edge] 署名検証 NG:', verification.reason);
    return json(signatureFailureStatus(), { error: 'Forbidden', reason: verification.reason }, { [EDGE_HEADER]: 'reject' });
  }

  let events;
  try {
    events = JSON.parse(rawBody);
  } catch {
    return { action: 'forward', reason: FORWARD.BAD_JSON };
  }

  const t = triageEvents({ events, env });
  if (t.route === 'forward') return { action: 'forward', reason: t.reason };
  if (!deps || typeof deps.setBlob !== 'function' || typeof deps.redisCmd !== 'function') {
    return { action: 'forward', reason: FORWARD.REDIS_NOT_CONFIGURED };
  }

  if (prospectEventsEnabled(env)) {
    const p = await lookupProspects({ emails: t.emails, redisCmd: deps.redisCmd });
    if (!p.ok) return { action: 'forward', reason: FORWARD.PROSPECT_LOOKUP_FAILED };
    if (p.match) return { action: 'forward', reason: FORWARD.PROSPECT_MATCH };
  }

  const r = await writeLedgerOnlyBatch({ events, env, nowFn, deps });
  if (!r.ok) {
    if (r.reason === FORWARD.LEDGER_REJECT) return { action: 'forward', reason: FORWARD.LEDGER_REJECT };
    /**
     * Blob に書けなかった。blob モードは Blob を**最初に**書くので、この時点で Redis には何も書いていない。
     * 200 は返さず、Function へそのまま渡す（Function が従来どおり台帳と集計を書く）。
     * 503 で再送させる案より、Edge 側の Blob が恒常的に使えない場合でも記録が欠けない。
     */
    console.error('⚠️ [sendgrid-webhook-edge] 台帳へ書けません（Function へ渡す）:', r.reason);
    return { action: 'forward', reason: FORWARD.BLOB_WRITE_FAILED };
  }
  // 件数だけ（アドレス・hash・鍵を出さない）
  console.log('📨 [sendgrid-webhook-edge] 台帳のみ処理:', r.summary);
  return json(200, { success: true, route: 'edge_ledger', ...r.summary }, { [EDGE_HEADER]: 'ledger' });
}

/** Upstash REST の 1 コマンド（`deliveryKeyStore.makeRedisCmd` と同じ形）。値は例外に載せない */
export function makeEdgeRedisCmd(env, fetchImpl = fetch) {
  const url = env && env.UPSTASH_REDIS_REST_URL;
  const token = env && env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return async (args) => {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error(`upstash ${res.status}`);
    const j = await res.json();
    return j.result;
  };
}
