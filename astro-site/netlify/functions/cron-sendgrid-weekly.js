/**
 * cron-sendgrid-weekly.js — 選別後の**週 2 回の一斉配信**を自動で組む（既定は何もしない）
 *
 * ## やること
 *
 * 1. 反応した人（`weeklyAudience.js`）と、すでに送った枠を読む
 * 2. 次の枠（水・土 19:00 JST）を決める。**すでにあれば作らない**
 * 3. 前日の実績から文面を組み、**品質基準を通らなければ送らない**
 * 4. 配信停止・bounce などを SendGrid の記録と照合して外し、Email API で**予約する**（配るのは SendGrid）
 *
 * ## やらないこと
 *
 * - **選別中は動かない**（27 通と重なると 1 日 2 通になる）
 * - **自前で配らない**（待ち行列も分割配信も持たない。`send_at` を付けて 1 回渡すだけ）
 * - **1 週間に 3 通目を作らない**
 * - env `SENDGRID_WEEKLY_ENABLED=true` が無ければ**読みもしない**（完全に不活性）
 *
 * ⚠️ 判定は `weeklyNewsletterPlan.js`、文面は `weeklyNewsletterContent.js`（どちらも純粋）。
 * ⚠️ 宛先・送った枠・配信停止の**どれか 1 つでも読めなければ送らない**。
 * ⚠️ SendGrid の Marketing API（`/v3/marketing/*`）は使わない（2026-12-20 MK 承認・MKD-0137）。
 */

import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
// Airtable API の呼び出し回数を Function 別に数える（月 100,000 回の上限管理 / docs/AIRTABLE_CAPACITY.md）
installAirtableCallMeter({ source: 'cron-sendgrid-weekly' });
import {
  planWeeklySend, validateWeeklyContent, summarizeWeeklyPlan, WEEKLY_REFUSE,
} from '../../src/lib/marketing/weeklyNewsletterPlan.js';
import { buildWeeklyContent, renderWeekly } from '../../src/lib/marketing/weeklyNewsletterContent.js';
import { buildLatestShowcase } from '../../src/lib/resultsShowcase.js';
import { resolveProspectEngine } from '../../src/lib/marketing/sendgridCutover.js';
import {
  WEEKLY_AUDIENCE_STORE, countWeeklyAudience, readWeeklyAudience,
} from '../../src/lib/marketing/weeklyAudience.js';
import {
  readWeeklySendNames, fetchGroupUnsubscribes, selectRecipients, scheduleWeekly, WEEKLY_SUPPRESSION_LISTS,
} from '../../src/lib/marketing/weeklyMailSend.js';
import { fetchProviderSuppression } from '../../src/lib/marketing/providerSuppression.js';

/** 開けるまで**何もしない**（既定は不活性） */
export const WEEKLY_GATE_ENV = 'SENDGRID_WEEKLY_ENABLED';
/** 選別の最終配信（これを過ぎるまで週次は作らない）*/
export const SELECTION_ENDS_ENV = 'SENDGRID_SELECTION_ENDS_AT';

const redis = async (args) => {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('upstash_not_configured');
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`upstash_http_${r.status}`);
  return (await r.json()).result;
};

export default async function handler() {
  const log = (o) => console.log(JSON.stringify({ fn: 'sendgrid-weekly', ...o }));
  const done = (body) => { log(body); return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }); };

  if (String(process.env[WEEKLY_GATE_ENV] || '').trim() !== 'true') {
    return done({ ok: true, action: 'skip', reason: 'gate_closed', sideEffects: 'none' });
  }
  // ⚠️ 旧 AK が prospect を送る設定に戻っていたら**触らない**（二重配信を作らない）
  if (resolveProspectEngine(process.env) !== 'sendgrid') {
    return done({ ok: true, action: 'skip', reason: 'engine_not_sendgrid', sideEffects: 'none' });
  }

  const now = Date.now();
  const selectionEndsMs = Date.parse(String(process.env[SELECTION_ENDS_ENV] || ''));

  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) return done({ ok: false, reason: 'sendgrid_key_missing', sideEffects: 'none' });

  let store = null;
  let audienceCount = 0;
  let existingNames = [];
  try {
    const { getStore } = await import('@netlify/blobs');
    store = getStore({ name: WEEKLY_AUDIENCE_STORE, consistency: 'strong' });
    [audienceCount, existingNames] = await Promise.all([
      countWeeklyAudience({ store }), readWeeklySendNames({ redis }),
    ]);
  } catch (e) {
    return done({ ok: false, reason: String((e && e.message) || 'audience_unavailable'), sideEffects: 'none' });
  }

  const plan = planWeeklySend({
    nowMs: now,
    selectionEndsMs: Number.isFinite(selectionEndsMs) ? selectionEndsMs : null,
    existingNames,
    audienceCount,
  });
  if (!plan.ok) {
    return done({ ok: true, action: 'skip', reason: plan.reason, sideEffects: 'none' });
  }

  /** 文面は**前日の実績**から組む。素材が無ければ送らない */
  let archive = [];
  try {
    const mod = await import('../../src/data/archiveResults.json', { with: { type: 'json' } });
    archive = (mod && (mod.default || mod)) || [];
  } catch { archive = []; }
  const showcase = buildLatestShowcase(archive);
  const content = buildWeeklyContent({ dateKey: plan.slot.dateKey, showcase });
  if (!content.ok) {
    return done({ ok: true, action: 'skip', reason: `content:${content.reason}`, sideEffects: 'none' });
  }
  const verdict = validateWeeklyContent(content.step);
  if (!verdict.ok) {
    // ⚠️ **品質基準を通らない文面は送らない**（黙って送らない・理由だけ残す）
    return done({ ok: true, action: 'skip', reason: WEEKLY_REFUSE.COPY_REJECTED, issues: verdict.issues, sideEffects: 'none' });
  }

  const rendered = renderWeekly(content.step);
  let result = null;
  try {
    const [audience, provider, group] = await Promise.all([
      readWeeklyAudience({ store }),
      fetchProviderSuppression({ apiKey, useCache: false, lists: WEEKLY_SUPPRESSION_LISTS }),
      fetchGroupUnsubscribes({ apiKey }),
    ]);
    if (!provider.ok) throw new Error(`suppression_${provider.error}`);
    const { to, excluded } = selectRecipients({
      audience, suppressed: new Set([...provider.emails, ...group]),
    });
    result = await scheduleWeekly({ slot: plan.slot, rendered, to, excluded, redis, apiKey, nowMs: now });
    result.excluded = excluded;
  } catch (e) {
    return done({ ok: false, action: 'failed', reason: String((e && e.message) || 'schedule_failed'), sideEffects: 'unknown' });
  }
  if (!result.ok) return done({ ok: false, action: 'failed', ...result });

  return done({
    ok: true, action: 'scheduled', ...summarizeWeeklyPlan(plan),
    受付人数: result.accepted, 除外人数: result.excluded, sideEffects: result.sideEffects,
  });
}

/** **毎日 1 回**（03:00 UTC = 12:00 JST）。枠が無ければ何もしない */
export const config = { schedule: '0 3 * * *' };
