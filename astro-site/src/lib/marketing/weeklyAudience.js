/**
 * weeklyAudience.js — 週 2 回の配信（AK Weekly）の**宛先の置き場所**（Netlify Blobs・I/O は注入）
 *
 * 2026-12-20 MK 承認（MKD-0137）: SendGrid の Marketing プランを使わない。
 * 宛先は SendGrid の list `ak-drm-engaged` から、この保存先へ移した（中身は同じ人）。
 *
 * - 1 人 1 件（`m/<hash>`）。同じ人を何度足しても 1 件のまま・別の書き込みを消さない
 * - 足すのは**反応した人だけ**（判定は `sendgridContinuation.planContinuation`）
 * - 配信停止・bounce・苦情は**ここから消さない**。送る直前に SendGrid の記録と照合して外す
 * - ログ・戻り値の要約に**アドレスを出さない**（件数だけ）
 */

import { createHash } from 'node:crypto';
import { planContinuation } from './sendgridContinuation.js';

export const WEEKLY_AUDIENCE_STORE = 'ak-weekly-audience';
export const MEMBER_PREFIX = 'm/';
const READ_CONCURRENCY = 50;

const norm = (v) => String(v || '').trim().toLowerCase();
const looksLikeEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export const memberKey = (email) =>
  `${MEMBER_PREFIX}${createHash('sha256').update(norm(email)).digest('hex')}`;

/** 宛先へ足す（**反応した人だけを渡すこと**）。1 件でも書けなければ投げる */
export async function addToWeeklyAudience({ store, emails, source, nowMs = Date.now() }) {
  const list = [...new Set((emails || []).map(norm))].filter(looksLikeEmail);
  await Promise.all(list.map((email) => store.setJSON(memberKey(email), {
    email, source: String(source || ''), addedAt: new Date(nowMs).toISOString(),
  })));
  return { added: list.length };
}

/**
 * webhook が拾った状態変化から、反応した人を宛先へ足す（選別が終わった後の導線）。
 * 失敗は `criticalFailure` で返す（webhook が SendGrid に再送させる）。**アドレスは返さない**。
 */
export async function applyWeeklyAudienceAdd({ changes, getStore, nowMs = Date.now() }) {
  const plan = planContinuation({ changes });
  const out = { enabled: true, reason: 'selection_finished', 対象: plan.emails.length, 入れた件数: 0, errors: 0, criticalFailure: false };
  if (plan.emails.length === 0) return out;
  try {
    out.入れた件数 = (await addToWeeklyAudience({
      store: await getStore(), emails: plan.emails, source: 'webhook', nowMs,
    })).added;
  } catch {
    out.errors = 1; out.criticalFailure = true; out.reason = 'audience_write_failed';
  }
  return out;
}

/** 人数だけ（管理画面用） */
export async function countWeeklyAudience({ store }) {
  const { blobs } = await store.list({ prefix: MEMBER_PREFIX });
  return blobs.length;
}

/**
 * 宛先を全員読む。**1 件でも読めなければ投げる**（欠けた名簿で送らない）。
 * @returns {Promise<string[]>}
 */
export async function readWeeklyAudience({ store }) {
  const { blobs } = await store.list({ prefix: MEMBER_PREFIX });
  const out = new Set();
  for (let i = 0; i < blobs.length; i += READ_CONCURRENCY) {
    // eslint-disable-next-line no-await-in-loop -- 同時に読む数を抑える
    const rows = await Promise.all(
      blobs.slice(i, i + READ_CONCURRENCY).map((b) => store.get(b.key, { type: 'json' })),
    );
    for (const r of rows) {
      const email = norm(r && r.email);
      if (!looksLikeEmail(email)) throw new Error('weekly_audience_unreadable');
      out.add(email);
    }
  }
  return [...out];
}

/**
 * v1 形式（`handler(event)`）の Function から保存先を開く（読み取り用）。開けなければ null。
 * ⚠️ v1 では `connectLambda` を先に呼ばないと Blobs を使えない。
 */
export async function openAudienceStore(event) {
  try {
    const { getStore, connectLambda } = await import('@netlify/blobs');
    if (event) connectLambda(event);
    return getStore(WEEKLY_AUDIENCE_STORE);
  } catch { return null; }
}
