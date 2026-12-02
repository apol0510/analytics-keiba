/**
 * points-link-request — 無料会員がログインポイントの受け取りを始めるメールを送る（docs/POINTS_V2.md §3）。
 * POST { email } → 登録の有無にかかわらず同じ応答（会員を列挙させない）。
 */
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
import { requestPointsLink, pointsLinkEmail } from '../../src/lib/points/pointsLink.js';
import {
  airtableBase, findCustomersByEmail, jsonResult, originAllowed, redisCmdOrNull, sendTransactional, SITE_BASE,
} from '../../src/lib/points/pointsFunctionSupport.js';

installAirtableCallMeter({ source: 'points-link-request' });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return jsonResult(405, { ok: false });
  if (!originAllowed(event.headers?.origin)) return jsonResult(403, { ok: false });
  const cmd = redisCmdOrNull();
  const base = await airtableBase();
  if (!cmd || !base) return jsonResult(503, { ok: false, error: 'unavailable' });
  let email = '';
  try { email = JSON.parse(event.body || '{}').email; } catch { return jsonResult(400, { ok: false }); }
  try {
    const r = await requestPointsLink({
      email, cmd, nowMs: Date.now(), siteBase: SITE_BASE,
      findCustomersByEmail: (e) => findCustomersByEmail(base, e),
      sendMail: ({ to, name, url }) => sendTransactional(process.env, { to, ...pointsLinkEmail({ name, url }) }),
    });
    return jsonResult(r.status, r.body);
  } catch {
    console.error('[points-link-request] failed');
    return jsonResult(502, { ok: false, error: 'failed' });
  }
};
