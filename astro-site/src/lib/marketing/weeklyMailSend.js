/**
 * weeklyMailSend.js — AK Weekly を SendGrid の Email API で**予約する**（I/O は注入）
 *
 * 2026-12-20 MK 承認（MKD-0137）: Marketing プラン（Single Send）をやめ、本体の Email API で送る。
 * 1 回の API 呼び出しに最大 1,000 人を載せ、`send_at` で SendGrid に配らせる。
 * **自前の待ち行列・再試行・分割配信は持たない**（配るのは SendGrid）。
 *
 * ## 二重に送らない
 * - 枠の名前（`AK Weekly YYYY-MM-DD`）を Redis の `HSETNX` で**先に取る**。取れなければ送らない
 * - SendGrid が受け付けたか分からないとき（通信の失敗）は名前を**取ったまま**にする（送り直さない）
 * - はっきり断られたとき（4xx / 5xx の応答・まだ 1 人も受け付けられていない）だけ名前を戻す
 *
 * ## 止め方
 * 予約に `batch_id` を付ける。配信の 10 分前までなら SendGrid の
 * `POST /v3/user/scheduled_sends`（`status: cancel`）で取り消せる。
 *
 * ⚠️ 戻り値・例外に**アドレスを載せない**。
 */

import { AK_MARKETING_GROUP } from '../unsubscribe/akMarketingGroup.js';
import { SUPPRESSION_LISTS } from './providerSuppression.js';

/** 送った枠の記録（Redis の hash。field = 枠の名前） */
export const WEEKLY_SENDS_KEY = 'ak:mkt:weekly:v1:sends';
/** 実績（SendGrid の category 別集計）を引く名前 */
export const WEEKLY_CATEGORY = 'ak-weekly';
/** 1 回の API 呼び出しに載せられる人数（SendGrid の上限） */
export const MAX_PER_REQUEST = 1000;

/** 差出人（Single Send のときと同じ） */
export const WEEKLY_FROM = Object.freeze({ email: 'noreply@keiba.link', name: 'KEIBA Analytics' });
export const WEEKLY_REPLY_TO = Object.freeze({ email: 'support@keiba.link' });

/**
 * 送る前に外す一覧。**一時的な受信拒否（blocks）は外さない**: Single Send も送り続けていた相手で、
 * SendGrid も止めない。外すと宛先が少しずつ減っていく。
 */
export const WEEKLY_SUPPRESSION_LISTS = Object.freeze(SUPPRESSION_LISTS.filter((l) => l.key !== 'blocks'));

const norm = (v) => String(v || '').trim().toLowerCase();

/** 送れない人（配信停止・bounce・苦情など）を外す（純粋） */
export function selectRecipients({ audience = [], suppressed } = {}) {
  if (!(suppressed instanceof Set)) throw new Error('suppression_missing');
  const all = [...new Set(audience.map(norm))].filter(Boolean);
  const to = all.filter((e) => !suppressed.has(e));
  return { to, excluded: all.length - to.length };
}

/** AK の配信停止（group 34108）の一覧。読めなければ投げる */
export async function fetchGroupUnsubscribes({ apiKey, fetchImpl = fetch }) {
  const r = await fetchImpl(`https://api.sendgrid.com/v3/asm/groups/${AK_MARKETING_GROUP.id}/suppressions`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!r.ok) throw new Error(`group_suppressions_http_${r.status}`);
  const rows = await r.json();
  if (!Array.isArray(rows)) throw new Error('group_suppressions_invalid');
  return rows.map(norm);
}

/** Email API へ渡す形（純粋）。宛先は**1 人 1 personalization**（互いのアドレスは見えない） */
export function buildWeeklyPayloads({ name, rendered, to, sendAt, batchId }) {
  const sendAtSec = Math.floor(Date.parse(sendAt) / 1000);
  if (!Number.isFinite(sendAtSec)) throw new Error('send_at_invalid');
  const out = [];
  for (let i = 0; i < to.length; i += MAX_PER_REQUEST) {
    out.push({
      personalizations: to.slice(i, i + MAX_PER_REQUEST).map((email) => ({ to: [{ email }] })),
      from: { ...WEEKLY_FROM },
      reply_to: { ...WEEKLY_REPLY_TO },
      subject: rendered.subject,
      content: [
        { type: 'text/plain', value: rendered.text },
        { type: 'text/html', value: rendered.html },
      ],
      asm: { group_id: AK_MARKETING_GROUP.id, groups_to_display: [AK_MARKETING_GROUP.id] },
      categories: [WEEKLY_CATEGORY, name],
      // Single Send と同じ計測（開封・クリック）を続ける
      tracking_settings: {
        click_tracking: { enable: true, enable_text: false },
        open_tracking: { enable: true },
      },
      send_at: sendAtSec,
      batch_id: batchId,
    });
  }
  return out;
}

/** 送った（予約した）枠の名前 */
export async function readWeeklySendNames({ redis }) {
  const names = await redis(['HKEYS', WEEKLY_SENDS_KEY]);
  if (!Array.isArray(names)) throw new Error('weekly_sends_unreadable');
  return names.map(String);
}

/**
 * 枠を取って予約する。
 * @returns {Promise<{ok: boolean, reason: string|null, accepted: number, sideEffects: string}>}
 */
export async function scheduleWeekly({
  slot, rendered, to, excluded = 0, redis, apiKey, fetchImpl = fetch, nowMs = Date.now(),
}) {
  if (!Array.isArray(to) || to.length === 0) {
    return { ok: false, reason: 'no_recipients', accepted: 0, sideEffects: 'none' };
  }
  const post = (path, body) => fetchImpl(`https://api.sendgrid.com${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  // 取り消し用の番号。ここで失敗しても何も送っていない
  const b = await post('/v3/mail/batch');
  const batchId = b.ok ? (await b.json()).batch_id : null;
  if (!batchId) return { ok: false, reason: `batch_http_${b.status}`, accepted: 0, sideEffects: 'none' };

  const record = (state, accepted) => JSON.stringify({
    state, sendAt: slot.sendAt, batchId, accepted, excluded, at: new Date(nowMs).toISOString(),
  });
  if (Number(await redis(['HSETNX', WEEKLY_SENDS_KEY, slot.name, record('claimed', 0)])) !== 1) {
    return { ok: false, reason: 'already_planned', accepted: 0, sideEffects: 'none' };
  }

  let accepted = 0;
  for (const payload of buildWeeklyPayloads({ name: slot.name, rendered, to, sendAt: slot.sendAt, batchId })) {
    let status = 0;
    try {
      // eslint-disable-next-line no-await-in-loop -- 前の塊が受け付けられてから次を渡す
      status = (await post('/v3/mail/send', payload)).status;
    } catch { status = 0; }
    if (status !== 202) {
      if (status >= 400 && accepted === 0) {
        // はっきり断られた＝誰にも届かない。名前を戻す
        // eslint-disable-next-line no-await-in-loop -- 直後に return する
        await redis(['HDEL', WEEKLY_SENDS_KEY, slot.name]);
        return { ok: false, reason: `mail_http_${status}`, accepted, sideEffects: 'none' };
      }
      // eslint-disable-next-line no-await-in-loop -- 直後に return する
      await redis(['HSET', WEEKLY_SENDS_KEY, slot.name, record(accepted > 0 ? 'partial' : 'unknown', accepted)]);
      return { ok: false, reason: status ? `mail_http_${status}` : 'mail_unreachable', accepted, sideEffects: 'mail_scheduled_unknown' };
    }
    accepted += payload.personalizations.length;
  }
  await redis(['HSET', WEEKLY_SENDS_KEY, slot.name, record('scheduled', accepted)]);
  return { ok: true, reason: null, accepted, sideEffects: 'mail_scheduled' };
}

/** category 別集計（日ごと）を 1 つに足す（純粋） */
export function sumCategoryStats(rows) {
  const out = { requests: 0, delivered: 0, opens: 0, clicks: 0, bounces: 0, unsubscribes: 0 };
  for (const d of Array.isArray(rows) ? rows : []) {
    for (const s of (d && d.stats) || []) {
      const m = (s && s.metrics) || {};
      out.requests += Number(m.requests) || 0;
      out.delivered += Number(m.delivered) || 0;
      out.opens += Number(m.unique_opens) || 0;
      out.clicks += Number(m.unique_clicks) || 0;
      out.bounces += Number(m.bounces) || 0;
      out.unsubscribes += Number(m.unsubscribes) || 0;
    }
  }
  return out;
}
