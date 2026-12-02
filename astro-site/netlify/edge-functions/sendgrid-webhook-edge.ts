// SendGrid Event Webhook の Edge 前段（/.netlify/functions/sendgrid-webhook の手前）。
//
// open / delivered だけで、Function が台帳（Blob）と Redis の集計以外に何もしないバッチは
// ここで台帳へ書いて 200 を返す（Netlify Functions の起動回数を減らす。Edge は別枠）。
// それ以外・迷うものは **raw body とヘッダを変えずに** Function へ渡す（Function が署名を検証し直す）。
//
// 判定と書き込みは `src/lib/webhooks/sendgridEdgeLedger.js` が単一源。ここは
// 「env・Blob・Redis を渡して結果を HTTP へ写す」だけにする（admin-auth.ts と同じ方式）。
// ⚠️ ログ・応答に件数と理由コード以外（アドレス・鍵・ID）を出さない。

import { getStore } from '@netlify/blobs';
import {
  handleSendgridWebhookEdge, makeEdgeRedisCmd, EDGE_HEADER,
} from '../../src/lib/webhooks/sendgridEdgeLedger.js';

const ENV_KEYS = [
  'SENDGRID_WEBHOOK_VERIFICATION_KEY',
  'SENDGRID_WEBHOOK_MAX_SKEW_SEC',
  'EMAIL_EVENT_LEDGER_ENABLED',
  'AIRTABLE_API_KEY',
  'AIRTABLE_BASE_ID',
  'MARKETING_EVENT_SINK',
  'MARKETING_PROSPECT_EVENTS_ENABLED',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
];

function readEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) {
    try {
      // @ts-ignore Netlify グローバルは型定義を持ち込まない
      env[key] = typeof Netlify !== 'undefined' && Netlify?.env?.get
        // @ts-ignore
        ? Netlify.env.get(key)
        // @ts-ignore
        : Deno?.env?.get(key);
    } catch {
      env[key] = undefined;
    }
  }
  return env;
}

/** Function の応答はそのまま（status・body・ヘッダ）で、目印のヘッダだけ足す */
function withEdgeMark(res: Response, mark: string): Response {
  try {
    const headers = new Headers(res.headers);
    headers.set(EDGE_HEADER, mark);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } catch {
    return res;
  }
}

// deno-lint-ignore no-explicit-any
export default async (request: Request, context: any) => {
  if (request.method !== 'POST') return context.next();

  // 判定だけを try に入れる。Function へ渡す context.next() は**必ず 1 回だけ**（二重に起動しない）
  let forwardReason = 'unexpected_error';
  try {
    // 元の request の body は使わずに残す（Function へ渡すときにそのまま流す）
    const bytes = new Uint8Array(await request.clone().arrayBuffer());
    // Function 側の `req.text()` と同じく UTF-8 として読む
    const rawBody = new TextDecoder('utf-8').decode(bytes);

    const env = readEnv();
    const redisCmd = makeEdgeRedisCmd(env);
    const deps = redisCmd
      ? {
        setBlob: (key: string, body: string) => getStore('ak-email-events').set(key, body),
        redisCmd,
      }
      : null;

    const decision = await handleSendgridWebhookEdge({
      method: request.method,
      rawBody,
      getHeader: (name: string) => request.headers.get(name),
      env,
      deps,
    });

    if (decision.action === 'respond') {
      return new Response(decision.body, { status: decision.status, headers: decision.headers });
    }
    forwardReason = decision.reason;
  } catch {
    // 想定外は Function に任せる（Function が従来どおり全段を処理する）
    console.error('❌ [sendgrid-webhook-edge] 想定外のエラー（Function へ渡す）');
  }
  // 理由コードはログにだけ出す（件数の集計用）。応答には「Edge が渡した」目印だけを付ける
  console.log('↪️ [sendgrid-webhook-edge] Function へ渡す:', forwardReason);
  return withEdgeMark(await context.next(), 'forward');
};
