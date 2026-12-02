/**
 * pointsDaily.js — ポイントの毎日の定期処理（cron-points-daily・0:30 JST・docs/POINTS_V2.md）。
 *
 * 1. 30 日たっても確定しない KEIBA OWNER コードを期限切れにして返還
 * 2. 有効期限を過ぎた lot を失効（履歴に残す）
 * 3. 会員表を 1 回読み、有料の毎月の継続（暦月ごと 1,000pt）・有料会員登録キャンペーン（new_paid）・休眠の名簿（dormant）
 * 4. 失効の 30 日前・7 日前の通知（会員×期限日×日数で 1 回）
 *
 * 付与はすべて冪等キー付き（同じ日に 2 回動いても二重にならない）。
 */
import { createPointsLedger } from './pointsLedger.js';
import { loadCampaigns } from './pointsHandlers.js';
import { CAMPAIGN_KIND, CAMPAIGN_TARGET, isActive } from './pointsCampaigns.js';
import { addDays, jstDateKey, jstMonthKey, LOGIN_POINTS, EXPIRY_NOTICE_DAYS, isDateKey } from './pointsRules.js';
import { resolveMembership } from '../auth/memberResolution.js';
import { isUnverifiedCheckoutRecord } from '../marketing/unverifiedCheckoutRecord.js';

const dateOnly = (v) => {
  const s = String(v || '').slice(0, 10);
  return isDateKey(s) ? s : null;
};

/**
 * 会員表は全件を読まない。必要な人だけを条件で引く（check:no-unbounded-scan の考え方）:
 *   paidCandidates()            … 有効期限が今日以降で、プランが Free でない方（判定は resolveMembership）
 *   dormantCandidates(cutoff)   … 最終ログインが cutoff より前か空の方（休眠キャンペーンの開始時だけ）
 *   customerById(rid)           … 失効の通知の宛先（その日の対象者だけ）
 * @param {{ cmd: Function, nowMs: number,
 *   paidCandidates: () => Promise<{id: string, fields: object}[]>,
 *   dormantCandidates: (cutoffDateKey: string) => Promise<{id: string, fields: object}[]>,
 *   customerById: (rid: string) => Promise<{id: string, fields: object}|null>,
 *   sendMail?: (msg: {to: string, name: string, points: number, expiry: string, days: number}) => Promise<void> }} d
 */
export async function runPointsDaily({ cmd, nowMs, paidCandidates, dormantCandidates, customerById, sendMail }) {
  const L = createPointsLedger({ cmd });
  const today = jstDateKey(nowMs);
  const month = jstMonthKey(nowMs);
  const out = { codesExpired: 0, lotsExpiredMembers: 0, lotsExpiredPoints: 0, paidMonthly: 0, newPaidCampaign: 0, dormantListed: 0, notices: 0, errors: 0 };

  // 1. コードの期限切れ
  for (const r of await L.expireDueCodes({ nowMs, limit: 500 })) if (r.ok && !r.already) out.codesExpired++;

  // 2. 失効
  const due = await L.membersWithExpiryBetween('0000-01-01', addDays(today, -1));
  for (const rid of new Set(due.map((x) => x.rid))) {
    try {
      const p = await L.expireLots({ rid, nowMs });
      if (p > 0) { out.lotsExpiredMembers++; out.lotsExpiredPoints += p; }
    } catch { out.errors++; }
  }
  await L.dropExpiryIndexBefore(today);

  // 3. 会員表
  const campaigns = await loadCampaigns(cmd, L);
  const newPaidCamps = campaigns.filter((c) => c.kind === CAMPAIGN_KIND.VISIT_BONUS && c.target === CAMPAIGN_TARGET.NEW_PAID && isActive(c, today));
  const dormantCamps = [];
  for (const c of campaigns.filter((x) => x.target === CAMPAIGN_TARGET.DORMANT && isActive(x, today))) {
    if (!(await cmd(['GET', `${L.keys.campEligible(c.id)}:built`]))) dormantCamps.push(c);
  }
  for (const rec of (await paidCandidates()) || []) {
    const f = rec.fields || {};
    const m = resolveMembership({ fields: f, recordId: rec.id, now: nowMs });
    if (m.memberType !== 'paid' || m.entitlementSource !== 'paid_contract') continue;
    try {
      if (await L.grant({ rid: rec.id, idemKey: `paid:${month}`, points: LOGIN_POINTS.paidMonthly, reason: 'paid_monthly', nowMs })) out.paidMonthly++;
      const paidAt = dateOnly(f.PaidAt);
      for (const c of newPaidCamps) {
        if (paidAt && c.startDate <= paidAt && paidAt <= c.endDate
          && await L.grant({ rid: rec.id, idemKey: `camp:${c.id}`, points: c.points, reason: `campaign:${c.id}`, nowMs })) out.newPaidCampaign++;
      }
    } catch { out.errors++; }
  }
  for (const c of dormantCamps) {
    const cutoff = addDays(c.startDate, -c.dormantDays);
    const rids = [];
    for (const rec of (await dormantCandidates(cutoff)) || []) {
      const f = rec.fields || {};
      if (resolveMembership({ fields: f, recordId: rec.id, now: nowMs }).memberType === 'denied') continue;
      const last = dateOnly(f['最終ログイン']);
      if (!last || last <= cutoff) rids.push(rec.id);
    }
    for (let i = 0; i < rids.length; i += 500) await cmd(['SADD', L.keys.campEligible(c.id), ...rids.slice(i, i + 500)]);
    await cmd(['SET', `${L.keys.campEligible(c.id)}:built`, today]);
    out.dormantListed += rids.length;
  }

  // 4. 失効の通知
  if (sendMail) {
    for (const days of EXPIRY_NOTICE_DAYS) {
      const target = addDays(today, days);
      for (const { rid, exp } of await L.membersWithExpiryBetween(target, target)) {
        try {
          const pts = Number(await cmd(['HGET', L.keys.lots(rid), exp])) || 0;
          if (pts <= 0) continue;
          const rec = await customerById(rid);
          if (!rec || isUnverifiedCheckoutRecord(rec.fields || {})
            || resolveMembership({ fields: rec.fields || {}, recordId: rec.id, now: nowMs }).memberType === 'denied') continue;
          const who = { email: String(rec.fields?.Email || '').trim().toLowerCase(), name: String(rec.fields?.['氏名'] || '').trim() || 'お客様' };
          if (!who.email) continue;
          if (Number(await cmd(['SADD', L.keys.notice(rid), `exp${days}:${exp}`])) !== 1) continue;
          await sendMail({ to: who.email, name: who.name, points: pts, expiry: exp, days });
          out.notices++;
        } catch { out.errors++; }
      }
    }
  }
  return out;
}

export function expiryNoticeEmail({ name, points, expiry, days, siteBase = 'https://analytics.keiba.link' }) {
  const [y, m, d] = expiry.split('-').map(Number);
  const when = `${y}年${m}月${d}日`;
  const pts = points.toLocaleString('ja-JP');
  const url = `${siteBase}/dashboard/?utm_source=sendgrid&utm_medium=email&utm_campaign=points_expiry_${days}d#points`;
  const subject = `【KEIBA Analytics】${pts}pt のポイントが${m}月${d}日に有効期限を迎えます`;
  const lines = [
    `${name} 様`, '',
    `KEIBA Analytics のポイント ${pts}pt が、${when}に有効期限を迎えます（あと${days}日）。`,
    `ポイントは 1pt＝1円として、KEIBA OWNER のご購入にお使いいただけます。`,
    'マイページで、割引額と割引後の価格をご確認ください。',
  ];
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return {
    subject,
    text: [...lines, '', `▼ マイページでポイントを見る`, url].join('\n'),
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Noto Sans JP',sans-serif;max-width:560px;margin:0 auto;padding:20px;background:#f8fafc"><div style="background:#fff;border-radius:12px;padding:28px">${
      lines.map((l) => (l ? `<p style="color:#334155;font-size:15px;line-height:1.7;margin:0 0 10px">${esc(l)}</p>` : '')).join('')
    }<p style="text-align:center;margin:26px 0 6px"><a href="${esc(url)}" style="display:inline-block;background:#f59e0b;color:#fff;padding:14px 30px;border-radius:999px;text-decoration:none;font-weight:700">マイページでポイントを見る</a></p></div></div>`,
  };
}
