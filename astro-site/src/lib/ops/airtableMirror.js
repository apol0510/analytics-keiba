/**
 * airtableMirror.js — Airtable への書き込みを Cloudflare D1 の写しへも送る（MKD-0145・2026-12-21）
 *
 * ## なぜ
 *
 * Airtable をやめて D1 へ移す前に、2 週間、同じ書き込みを両方へ入れて差が出ないことを確かめる
 * （設計: keiba-agent-orchestrator docs/airtable-exit.md §4・受け口: apol0510/airtable-d1 の `/mirror`）。
 *
 * ## 何をするか
 *
 * 正本は Airtable のまま。Airtable が書き込みに成功して返した応答（レコード ID・作成時刻・全 field）を
 * そのまま写す。受け口は同じレコードを何度送っても同じ結果になる。
 *
 * - 写しの失敗・遅れは本体に影響させない（例外を投げない・最大 1.5 秒・続けて失敗したら 1 分送らない）。
 *   落ちた分は毎日の照合（airtable-d1 scripts/reconcile.mjs）が埋める。
 * - ログには件数と理由だけを出す（アドレス・レコードの中身は出さない）。
 * - 鍵は AIRTABLE_API_KEY から HMAC で作る。Netlify の env は 4KB の上限に近いので足さない。
 *   Airtable の鍵そのものは送らない。Airtable の鍵を替えたら Worker の secret も作り直す（airtable-d1 README）。
 */

export const MIRROR_BASE_ID = 'apptmQUPAlgZMmBC9';
export const MIRROR_ENDPOINT = 'https://airtable-d1-ak.apolone-bkm.workers.dev';
/** 止めるときは false にする（正本は Airtable なので、止めても本番の動きは変わらない） */
export const MIRROR_ENABLED = true;

const KEY_LABEL = 'ak-airtable-d1-mirror:v1';
const TIMEOUT_MS = 1500;
const MAX_FAILS = 3;
const REST_MS = 60000;
const REC_ID = /^rec[A-Za-z0-9]{14}$/;
const WRITES = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

const state = { fails: 0, restUntil: 0, keys: new Map() };
/** テスト用 */
export function resetMirrorState() { state.fails = 0; state.restUntil = 0; state.keys.clear(); }

/** 写しの鍵（hex 64 文字）。受け口の secret と同じ計算 */
export async function deriveMirrorKey(apiKey) {
  if (!apiKey) return null;
  if (state.keys.has(apiKey)) return state.keys.get(apiKey);
  const enc = new TextEncoder();
  const { subtle } = globalThis.crypto;
  const k = await subtle.importKey('raw', enc.encode(apiKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await subtle.sign('HMAC', k, enc.encode(KEY_LABEL)));
  const hex = Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
  state.keys.set(apiKey, hex);
  return hex;
}

/** 写す対象の書き込みなら表の名前（URL のまま）を返す。読み取り・別の base・一覧の POST は null */
export function mirrorTarget(url, method) {
  if (!WRITES.has(String(method || 'GET').toUpperCase())) return null;
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  if (u.origin !== 'https://api.airtable.com') return null;
  const m = /^\/v0\/(app[A-Za-z0-9]{14})\/([^/]+)(?:\/([^/]+))?\/?$/.exec(u.pathname);
  if (!m || m[1] !== MIRROR_BASE_ID || m[3] === 'listRecords') return null;
  return m[2];
}

/** Airtable の応答から、写すレコードと消すレコードを取り出す */
export function mirrorPayload(body) {
  if (!body || typeof body !== 'object') return null;
  const list = Array.isArray(body.records) ? body.records : [body];
  const records = []; const deleted = [];
  for (const r of list) {
    if (!r || !REC_ID.test(r.id || '')) continue;
    if (r.deleted) deleted.push(r.id);
    else if (r.createdTime && r.fields) records.push({ id: r.id, createdTime: r.createdTime, fields: r.fields });
  }
  return records.length || deleted.length ? { records, deleted } : null;
}

/** 写しへ送る。成功したら true。例外は投げない */
export async function sendMirror(table, payload, { env = process.env, fetchImpl, nowMs = Date.now() } = {}) {
  if (!MIRROR_ENABLED || !payload || nowMs < state.restUntil) return false;
  const doFetch = fetchImpl || globalThis.__akOriginalFetch || globalThis.fetch;
  let reason;
  try {
    const key = await deriveMirrorKey(env.AIRTABLE_API_KEY);
    if (!key) return false;
    const res = await doFetch(`${MIRROR_ENDPOINT}/mirror/${MIRROR_BASE_ID}/${table}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      // 素の AbortSignal を書かない（esbuild が改名して airtable SDK が壊れる・airtableCallMeter.js 参照）
      signal: globalThis.AbortSignal?.timeout ? globalThis.AbortSignal.timeout(TIMEOUT_MS) : undefined,
    });
    if (res.ok) { state.fails = 0; return true; }
    reason = `http_${res.status}`;
  } catch (e) {
    reason = (e && e.name) || 'error';
  }
  state.fails += 1;
  if (state.fails >= MAX_FAILS) { state.restUntil = nowMs + REST_MS; state.fails = 0; }
  console.warn('[airtable-mirror] skipped', JSON.stringify({ reason, records: payload.records.length, deleted: payload.deleted.length }));
  return false;
}

/** fetch の応答を写す（airtableCallMeter が包んだ fetch から呼ぶ）。応答の本文は複製を読む */
export async function mirrorFetchResponse(input, init, res, opts = {}) {
  try {
    if (!MIRROR_ENABLED || !res || !res.ok || typeof res.clone !== 'function') return false;
    const isObj = input && typeof input === 'object';
    const url = isObj ? (input.url || input.href) : input;
    const table = mirrorTarget(url, (init && init.method) || (isObj && input.method) || 'GET');
    if (!table) return false;
    return await sendMirror(table, mirrorPayload(await res.clone().json()), opts);
  } catch {
    return false;
  }
}

/**
 * airtable SDK の base（`new Airtable(...).base(id)`）の書き込みも写すようにする。同じ base を返す。
 * SDK は自前の node-fetch を使うので、包んだ fetch を通らない。書き込みは全部 runAction を通る。
 */
export function mirrorSdkBase(base, opts = {}) {
  try {
    const inner = base && base._base;
    if (!MIRROR_ENABLED || !inner || inner.getId() !== MIRROR_BASE_ID || inner.__akMirrored) return base;
    const run = inner.runAction.bind(inner);
    inner.runAction = (method, path, query, body, callback) => {
      const table = mirrorTarget(`https://api.airtable.com/v0/${MIRROR_BASE_ID}${path}`, method);
      if (!table) return run(method, path, query, body, callback);
      return run(method, path, query, body, (err, resp, result) => {
        const done = () => callback(err, resp, result);
        if (err) return done();
        return sendMirror(table, mirrorPayload(result), opts).then(done, done);
      });
    };
    inner.__akMirrored = true;
  } catch { /* 写せなくても本体は動かす */ }
  return base;
}
