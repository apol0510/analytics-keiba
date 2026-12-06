// 会員のポイント API（/api/points/visit・/api/points/status）。docs/POINTS_V2.md
//
// 毎日・時間帯ごとに呼ばれるので Edge に置く（Netlify Functions の起動回数を増やさない。Edge は別枠）。
// 判定と書き込みは src/lib/points/pointsHandlers.js が単一源。ここは env と HTTP の写しだけ。
// ⚠️ 応答・ログに会員の情報（メール・recordId）と鍵を出さない。

import { handlePointsVisit, handlePointsStatus } from '../../src/lib/points/pointsHandlers.js';
import { upstashCmdFromEnv } from '../../src/lib/points/pointsLedger.js';

const ENV_KEYS = ['SESSION_SIGNING_SECRET', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'POINTS_OWNER_CODE_ENABLED'];
const ALLOWED_ORIGINS = ['https://analytics.keiba.link', 'https://analytics-keiba.netlify.app'];

function readEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) {
    try {
      // @ts-ignore Netlify グローバルは型定義を持ち込まない
      env[key] = typeof Netlify !== 'undefined' && Netlify?.env?.get ? Netlify.env.get(key) : Deno?.env?.get(key);
    } catch {
      env[key] = undefined;
    }
  }
  return env;
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', ...extra },
  });
}

export default async (request: Request) => {
  const url = new URL(request.url);
  const route = url.pathname.replace(/\/+$/, '');
  const origin = request.headers.get('origin');
  // 書き込み（POST）は同じサイトからだけ受ける
  if (request.method === 'POST' && origin && !ALLOWED_ORIGINS.includes(origin) && !origin.endsWith('--analytics-keiba.netlify.app')) {
    return json(403, { ok: false });
  }
  const env = readEnv();
  const cmd = upstashCmdFromEnv(env);
  if (!cmd || !env.SESSION_SIGNING_SECRET) return json(503, { ok: false, error: 'unavailable' });
  const cookieHeader = request.headers.get('cookie') || '';
  const nowMs = Date.now();
  try {
    let r;
    if (route === '/api/points/visit' && request.method === 'POST') {
      r = await handlePointsVisit({ cmd, secret: env.SESSION_SIGNING_SECRET, nowMs, cookieHeader });
    } else if (route === '/api/points/status' && request.method === 'GET') {
      r = await handlePointsStatus({ cmd, secret: env.SESSION_SIGNING_SECRET, nowMs, cookieHeader,
        ownerCodeEnabled: env.POINTS_OWNER_CODE_ENABLED === 'true' });
    } else {
      return json(404, { ok: false });
    }
    return json(r.status, r.body, r.headers || {});
  } catch {
    console.error('[points-api] failed');
    return json(502, { ok: false, error: 'failed' });
  }
};

// 経路は netlify.toml の [[edge_functions]] だけで宣言する（inline の config と二重に書かない）
