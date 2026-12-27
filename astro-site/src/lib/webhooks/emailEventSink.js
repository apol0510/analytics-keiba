/**
 * 配信イベントの書き込み先を決める単一源（Airtable / Blob）。
 *
 * `EmailEvents` は Airtable の 37% を占めるうえ、`open` が重複排除されないため
 * 無制限に増える。行を Blob へ移した。campaign 別の件数は Blob から数える
 * （Redis の campaign 別カウンタは読む処理が無く、Upstash の課金だけが増えるため 2026-12-21 に廃止）。
 * 段階は env 1 つで表す。
 *
 * | `MARKETING_EVENT_SINK` | Airtable 行 | Blob 生ログ |
 * |---|---|---|
 * | 未設定 / `airtable` | 書く | 書かない |
 * | `dual`              | 書く | 書く |
 * | `blob`              | **書かない** | 書く |
 *
 * ── 失敗時の扱い ────────────────────────────────────────────
 *  - `airtable` を書くモードで Airtable が失敗 → **従来どおり致命**（呼び出し側が retry）
 *  - `dual` で Blob が失敗 → 致命にしない。Airtable が正本なので継続し、
 *    `degraded` に残す。取りこぼしは reconciliation で拾う
 *  - `blob` モードで Blob が失敗 → **致命**（記録先が無い＝監査が欠ける）。
 *    provider へ 5xx を返して**再送させる**。握り潰して 200 を返さない
 */

export const EVENT_SINK = Object.freeze({
  AIRTABLE: 'airtable',
  DUAL: 'dual',
  BLOB: 'blob',
});

const VALID = new Set(Object.values(EVENT_SINK));

/** 未知の値は airtable へ倒す（勝手に新経路へ行かせない） */
export function resolveEventSinkMode(env = process.env) {
  const raw = String((env && env.MARKETING_EVENT_SINK) || '').trim().toLowerCase();
  return VALID.has(raw) ? raw : EVENT_SINK.AIRTABLE;
}

export function writesAirtableEvents(mode) { return mode !== EVENT_SINK.BLOB; }
export function writesBlobEvents(mode) { return mode === EVENT_SINK.DUAL || mode === EVENT_SINK.BLOB; }

/**
 * 1 バッチをモードに従って書く。
 *
 * @returns {Promise<{
 *   airtable:'ok'|'skipped', blob:'ok'|'skipped'|'failed',
 *   blobKey: string|null, degraded: string[],
 * }>}
 */
export async function writeEventBatch({
  mode, events, receivedAtMs, writeAirtable, writeBlob,
} = {}) {
  const m = VALID.has(mode) ? mode : EVENT_SINK.AIRTABLE;
  const list = Array.isArray(events) ? events : [];
  const out = {
    airtable: 'skipped', blob: 'skipped', blobKey: null, degraded: [],
  };

  if (writesAirtableEvents(m)) {
    if (typeof writeAirtable !== 'function') throw new Error('event_sink:airtable_writer_missing');
    await writeAirtable(list); // 失敗は throw のまま
    out.airtable = 'ok';
  }

  if (writesBlobEvents(m)) {
    if (typeof writeBlob !== 'function') throw new Error('event_sink:blob_writer_missing');
    try {
      const r = await writeBlob({ events: list, receivedAtMs });
      out.blob = 'ok';
      out.blobKey = (r && r.key) || null;
    } catch (e) {
      if (m === EVENT_SINK.BLOB) throw e; // 記録先が無い = 監査が欠ける。再送させる
      out.blob = 'failed';
      out.degraded.push('blob_unavailable');
    }
  }

  return out;
}

/** 観測用カウンタの key。書く側（Function・Edge）も読む側もここを使い、リテラルを増やさない */
export const SINK_HEALTH_KEY = 'ak:mkt:events:sink';

/** 正常なバッチは 20 回に 1 回だけ、20 件ぶんをまとめて数える（件数は統計的に同じ） */
export const HEALTH_SAMPLE = 20;

/**
 * 書き込み結果を観測カウンタへ残す（後から read-only で「Blob へ書けているか」を確かめるため）。
 *
 * Event Webhook は 1 日 約 2,000 回届き、Upstash は 1 コマンドごとに課金される。
 * 正常なバッチは間引き、**失敗（degraded）は 1 件も間引かずに**数える。
 * 観測用なので例外を投げない（webhook を落とさない）。
 *
 * @param {{redisCmd:(args:string[])=>Promise<any>, sinkMode:string,
 *          sink:{airtable:string, blob:string, blobKey:string|null, degraded:string[]},
 *          extraFields?:string[], random?:()=>number}} input
 */
export async function recordSinkHealth({
  redisCmd, sinkMode, sink, extraFields = [], random = Math.random,
}) {
  const degraded = sink.degraded.length > 0;
  if (!degraded && random() * HEALTH_SAMPLE >= 1) return;
  const n = String(degraded ? 1 : HEALTH_SAMPLE);
  try {
    for (const field of ['mode_' + sinkMode, 'airtable_' + sink.airtable, 'blob_' + sink.blob, ...extraFields]) {
      // eslint-disable-next-line no-await-in-loop
      await redisCmd(['HINCRBY', SINK_HEALTH_KEY, field, n]);
    }
    const marks = [];
    if (degraded) marks.push('last_degraded', sink.degraded.join(','));
    if (sink.blobKey) marks.push('last_blob_written_at', new Date().toISOString());
    if (marks.length > 0) await redisCmd(['HSET', SINK_HEALTH_KEY, ...marks]);
  } catch {
    // 観測できないだけ
  }
}

/**
 * 台帳行（`emailEventLedger.buildLedgerBatch` の rows）→ sink が扱う形。
 * **allow-list は Blob store 側が最終判断する**。
 * Function（`sendgrid-webhook.js`）と Edge（`sendgridEdgeLedger.js`）が同じ形で書くよう、ここを単一源にする。
 */
export function toSinkEvent(row) {
  const f = (row && row.fields) || {};
  return {
    eventKey: f.EventKey,
    eventType: f.EventType,
    eventAtMs: f.EventAt ? Date.parse(f.EventAt) : undefined,
    campaignId: f.CampaignId,
    campaignVersion: f.CampaignVersion,
    deliveryKey: f.DeliveryKey,
    campaignDeliveryRecordId: f.CampaignDeliveryRecordId,
    customerRecordId: f.CustomerRecordId,
    emailHash: f.EmailHash,
    bounceClass: f.BounceClass,
    reasonText: f.ReasonText,
    providerEventId: f.ProviderEventId,
    providerMessageId: f.ProviderMessageId,
    resolutionStatus: f.ResolutionStatus,
  };
}
