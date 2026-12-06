/**
 * owner-reward-code — KEIBA OWNER が AK の割引コードを確かめる（読むだけ・公開・docs/POINTS_V2.md §7.2・KI と同じ契約）。
 * GET ?code=AK-XXXX-XXXX → { valid, code, source, points, discount, status, expiresAt }
 * 🔴 会員の情報は返さない。
 */
import { lookupOwnerCode } from '../../src/lib/points/ownerCodeApi.js';
import { redisCmdOrNull } from '../../src/lib/points/pointsFunctionSupport.js';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';

installAirtableCallMeter({ source: 'owner-reward-code' });

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
};

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: HEADERS, body: '' };
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers: HEADERS, body: JSON.stringify({ valid: false, error: 'method_not_allowed' }) };
  const cmd = redisCmdOrNull();
  if (!cmd) return { statusCode: 503, headers: HEADERS, body: JSON.stringify({ valid: false, error: 'unavailable' }) };
  try {
    const r = await lookupOwnerCode({ cmd, code: event.queryStringParameters?.code, nowMs: Date.now() });
    return { statusCode: r.status, headers: HEADERS, body: JSON.stringify(r.body) };
  } catch {
    console.error('[owner-reward-code] failed');
    return { statusCode: 502, headers: HEADERS, body: JSON.stringify({ valid: false, error: 'lookup_failed' }) };
  }
};
