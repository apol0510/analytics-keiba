/**
 * owner-reward-settle — KEIBA OWNER からの利用確定・取消（署名つき・docs/POINTS_V2.md §7.3・KI と同じ契約）。
 * POST { action: 'confirm'|'cancel', code, orderId }・X-KO-Timestamp / X-KO-Signature
 */
import { settleOwnerCode } from '../../src/lib/points/ownerCodeApi.js';
import { readPointsConfig } from '../../src/lib/points/pointsConfig.js';
import { jsonResult, redisCmdOrNull } from '../../src/lib/points/pointsFunctionSupport.js';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';

installAirtableCallMeter({ source: 'owner-reward-settle' });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return jsonResult(405, { ok: false });
  const cmd = redisCmdOrNull();
  if (!cmd) return jsonResult(503, { ok: false, error: 'unavailable' });
  const rawBody = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  try {
    // 共有鍵は台帳の Upstash（pointsConfig・env の 4KB 上限を避ける）。env があればそちら
    const { koSettleSecret } = await readPointsConfig({ cmd, env: process.env });
    const r = await settleOwnerCode({ cmd, secret: koSettleSecret, headers: event.headers || {}, rawBody, nowMs: Date.now() });
    console.log(`[owner-reward-settle] ${r.status} ${r.body.status || r.body.error || ''}`);
    return jsonResult(r.status, r.body);
  } catch {
    console.error('[owner-reward-settle] failed');
    return jsonResult(502, { ok: false, error: 'failed' });
  }
};
