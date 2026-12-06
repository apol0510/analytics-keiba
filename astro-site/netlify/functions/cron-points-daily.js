/**
 * cron-points-daily — ポイントの毎日の処理（0:30 JST・docs/POINTS_V2.md）。本体は src/lib/points/pointsDaily.js。
 * 期限切れのコードの返還・失効・有料の毎月の継続・キャンペーン・失効の通知。すべて冪等（同じ日に 2 回動いても二重にならない）。
 */
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
import { runPointsDaily, expiryNoticeEmail } from '../../src/lib/points/pointsDaily.js';
import {
  airtableBase, dormantCandidateFormula, findCustomerById, PAID_CANDIDATE_FORMULA, redisCmdOrNull, selectCustomers, sendTransactional,
} from '../../src/lib/points/pointsFunctionSupport.js';

installAirtableCallMeter({ source: 'cron-points-daily' });

export default async function handler() {
  const cmd = redisCmdOrNull();
  const base = await airtableBase();
  if (!cmd || !base) {
    console.error('[cron-points-daily] env missing');
    return new Response(JSON.stringify({ ok: false, error: 'unavailable' }), { status: 503 });
  }
  try {
    const out = await runPointsDaily({
      cmd, nowMs: Date.now(),
      paidCandidates: () => selectCustomers(base, PAID_CANDIDATE_FORMULA),
      dormantCandidates: (cutoff) => selectCustomers(base, dormantCandidateFormula(cutoff)),
      customerById: (rid) => findCustomerById(base, rid),
      sendMail: ({ to, name, points, expiry, days }) => sendTransactional(process.env, { to, ...expiryNoticeEmail({ name, points, expiry, days }) }),
    });
    console.log(`[cron-points-daily] ${JSON.stringify(out)}`);
    return new Response(JSON.stringify({ ok: true, ...out }), { status: 200 });
  } catch {
    console.error('[cron-points-daily] failed');
    return new Response(JSON.stringify({ ok: false }), { status: 500 });
  }
}

export const config = { schedule: '30 15 * * *' };
