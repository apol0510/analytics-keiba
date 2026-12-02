/**
 * points-owner-code — 「KEIBA OWNER で使う」: 保有ポイントを予約し、割引コードを出す（docs/POINTS_V2.md §7.1）。
 * 有効なコードがあれば同じコードを返す（二重に引かない）。停止中の会員には出さない（Airtable で確かめる・失敗は出さない側）。
 */
import { randomBytes } from 'node:crypto';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
import { createPointsLedger } from '../../src/lib/points/pointsLedger.js';
import { resolvePointsMember } from '../../src/lib/points/pointsIdentity.js';
import { resolveMembership } from '../../src/lib/auth/memberResolution.js';
import { ownerDiscount } from '../../src/lib/points/pointsRules.js';
import { readPointsConfig } from '../../src/lib/points/pointsConfig.js';
import { OWNER_SITE_URL } from '../../src/lib/points/pointsHandlers.js';
import { airtableBase, findCustomerById, jsonResult, originAllowed, redisCmdOrNull } from '../../src/lib/points/pointsFunctionSupport.js';

installAirtableCallMeter({ source: 'points-owner-code' });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return jsonResult(405, { ok: false });
  if (!originAllowed(event.headers?.origin)) return jsonResult(403, { ok: false });
  const cmd = redisCmdOrNull();
  if (!cmd) return jsonResult(503, { ok: false, error: 'unavailable' });
  // 公開の切り替えは pointsConfig（admin-points {op:'config'}）か env POINTS_OWNER_CODE_ENABLED
  if (!(await readPointsConfig({ cmd, env: process.env })).ownerCodeEnabled) return jsonResult(409, { ok: false, error: 'not_open' });
  const base = await airtableBase();
  const secret = process.env.SESSION_SIGNING_SECRET;
  if (!cmd || !base || !secret) return jsonResult(503, { ok: false, error: 'unavailable' });
  const nowMs = Date.now();
  try {
    const member = await resolvePointsMember({ cookieHeader: event.headers?.cookie || '', secret, nowMs });
    if (!member) return jsonResult(401, { ok: false, needsLink: true });
    const rec = await findCustomerById(base, member.rid);
    if (!rec || resolveMembership({ fields: rec.fields, recordId: rec.id, now: nowMs }).memberType === 'denied') {
      return jsonResult(403, { ok: false, error: 'unavailable_member' });
    }
    const r = await createPointsLedger({ cmd, randomBytes }).reserveOwnerCode({ rid: member.rid, nowMs });
    if (!r.ok) return jsonResult(r.reason === 'no_points' ? 409 : 502, { ok: false, error: r.reason });
    const d = ownerDiscount(r.points);
    return jsonResult(200, { ok: true, code: r.code, points: r.points, discountYen: d.discountYen, priceAfterYen: d.priceAfterYen,
      url: `${OWNER_SITE_URL}/ak/${r.code}`, reused: r.status === 'existing' });
  } catch {
    console.error('[points-owner-code] failed');
    return jsonResult(502, { ok: false, error: 'failed' });
  }
};
