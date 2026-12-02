/**
 * points-link-verify — メールのリンクの画面で本人がボタンを押したとき（POST { t }）。ak_pts Cookie を発行する。
 * GET では消費しない（リンク検査の先読みで使えなくならない）。
 */
import { verifyPointsLink } from '../../src/lib/points/pointsLink.js';
import { jsonResult, originAllowed, redisCmdOrNull } from '../../src/lib/points/pointsFunctionSupport.js';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';

installAirtableCallMeter({ source: 'points-link-verify' });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return jsonResult(405, { ok: false });
  if (!originAllowed(event.headers?.origin)) return jsonResult(403, { ok: false });
  const cmd = redisCmdOrNull();
  const secret = process.env.SESSION_SIGNING_SECRET;
  if (!cmd || !secret) return jsonResult(503, { ok: false, error: 'unavailable' });
  let t = '';
  try { t = JSON.parse(event.body || '{}').t; } catch { return jsonResult(400, { ok: false }); }
  try {
    const r = await verifyPointsLink({ token: t, cmd, secret, nowMs: Date.now() });
    return jsonResult(r.status, r.body, r.headers || {});
  } catch {
    console.error('[points-link-verify] failed');
    return jsonResult(502, { ok: false, error: 'failed' });
  }
};
