/**
 * pointsHandlers.js — 会員向けのポイント API の本体（Edge `/api/points/*` から呼ぶ・docs/POINTS_V2.md）。
 * HTTP の器から切り離し、cmd（Redis）・secret・時刻を注入してテストする。
 *
 * 🔴 応答に会員の情報（メール・氏名）を入れない。recordId も返さない。
 */
import { createPointsLedger } from './pointsLedger.js';
import { POINTS_CONFIG_KEY } from './pointsConfig.js';
import { resolvePointsMember, signPointsToken, buildPointsCookie } from './pointsIdentity.js';
import { loginMultiplier, visitBonuses, campaignsForMember, CAMPAIGN_TARGET, isActive } from './pointsCampaigns.js';
import {
  jstDateKey, usableBalance, expiringSoon, ownerDiscount, SLOTS, SLOT_LABEL, SLOT_HOURS, LOGIN_POINTS, slotOf,
} from './pointsRules.js';

export const OWNER_SITE_URL = 'https://keiba.ai-membership-cloud.com';

export async function loadCampaigns(cmd, ledger) {
  try {
    const raw = await cmd(['GET', ledger.keys.campaigns()]);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function memberContext({ cmd, ledger, member, campaigns, today }) {
  const needDormant = campaigns.some((c) => c.target === CAMPAIGN_TARGET.DORMANT && isActive(c, today));
  let dormantEligible = false;
  if (needDormant) {
    for (const c of campaigns.filter((x) => x.target === CAMPAIGN_TARGET.DORMANT && isActive(x, today))) {
      if (Number(await cmd(['SISMEMBER', ledger.keys.campEligible(c.id), member.rid])) === 1) { dormantEligible = true; break; }
    }
  }
  return { memberType: member.memberType, dormantEligible };
}

async function refreshCookie(member, secret, nowMs) {
  if (!member.refresh) return null;
  return buildPointsCookie(await signPointsToken({ rid: member.rid, secret, nowMs }));
}

/** POST /api/points/visit — その時間帯のログインポイントを受け取る（何度呼んでも 1 回） */
export async function handlePointsVisit({ cmd, secret, nowMs, cookieHeader }) {
  const member = await resolvePointsMember({ cookieHeader, secret, nowMs });
  if (!member) return { status: 401, body: { ok: false, needsLink: true } };
  const ledger = createPointsLedger({ cmd });
  const today = jstDateKey(nowMs);
  const campaigns = await loadCampaigns(cmd, ledger);
  const ctx = await memberContext({ cmd, ledger, member, campaigns, today });
  const v = await ledger.visit({ rid: member.rid, nowMs, multiplier: loginMultiplier(campaigns, today, ctx) });
  let campaignPoints = 0;
  const campaignNames = [];
  for (const c of visitBonuses(campaigns, today, ctx)) {
    const g = await ledger.grant({ rid: member.rid, idemKey: `camp:${c.id}`, points: c.points, reason: `campaign:${c.id}`, nowMs });
    if (g > 0) { campaignPoints += g; campaignNames.push(c.name); }
  }
  const cookie = await refreshCookie(member, secret, nowMs);
  return {
    status: 200,
    headers: cookie ? { 'Set-Cookie': cookie } : {},
    body: {
      ok: true, slot: v.slot, slotLabel: SLOT_LABEL[v.slot],
      granted: v.total + campaignPoints,
      slotPoints: v.slotGranted, completePoints: v.completeGranted, streakBonus: v.streakBonus,
      streakCount: v.streakCount, multiplier: v.multiplier, campaignPoints, campaignNames,
    },
  };
}

const HISTORY_LABEL = {
  login_am: '朝のログイン', login_noon: '昼のログイン', login_pm: '夜のログイン', login_complete: 'コンプリートボーナス',
  streak_7: '7日連続ログイン', streak_30: '30日連続ログイン', paid_monthly: '有料会員の毎月継続', opening: 'これまでのポイント',
  owner_code: 'KEIBA OWNER の割引コード', owner_code_used: 'KEIBA OWNER の割引に利用', owner_code_cancel: '割引コードの取消で返還',
  owner_code_expire: '割引コードの期限切れで返還', expired: '有効期限切れ', adjust: '調整',
};

export function historyLabel(h, campaigns = []) {
  const r = String(h.r || '');
  if (r.startsWith('campaign:')) {
    const c = campaigns.find((x) => x.id === r.slice(9));
    return c ? c.name : 'キャンペーン';
  }
  const base = r.replace(/:x\d+$/, '');
  const mul = r.match(/:x(\d+)$/);
  return (HISTORY_LABEL[base] || (h.t === 'adjust' ? '調整' : 'ポイント')) + (mul ? `（${mul[1]}倍）` : '');
}

/** GET /api/points/status — マイページの表示（読むだけ） */
export async function handlePointsStatus({ cmd, secret, nowMs, cookieHeader, ownerCodeEnabled }) {
  const member = await resolvePointsMember({ cookieHeader, secret, nowMs });
  if (!member) return { status: 401, body: { ok: false, needsLink: true } };
  const ledger = createPointsLedger({ cmd });
  const today = jstDateKey(nowMs);
  // 公開の切り替えは env が無ければ pointsConfig（Upstash・admin-points {op:'config'}）
  const [m, campaigns, cfgEnabled] = await Promise.all([
    ledger.readMember({ rid: member.rid, nowMs }), loadCampaigns(cmd, ledger),
    ownerCodeEnabled ? true : cmd(['HGET', POINTS_CONFIG_KEY, 'ownerCodeEnabled']).then((v) => v === 'true'),
  ]);
  const ctx = await memberContext({ cmd, ledger, member, campaigns, today });
  const balance = usableBalance(m.lots, today);
  const reserved = m.ownerCode ? m.ownerCode.points : 0;
  const soon = expiringSoon(m.lots, today, 30);
  const mul = loginMultiplier(campaigns, today, ctx);
  const cookie = await refreshCookie(member, secret, nowMs);
  return {
    status: 200,
    headers: cookie ? { 'Set-Cookie': cookie } : {},
    body: {
      ok: true,
      memberType: member.memberType,
      balance,
      today: {
        date: today,
        currentSlot: slotOf(nowMs),
        slots: SLOTS.map((s) => ({ key: s, label: SLOT_LABEL[s], hours: SLOT_HOURS[s], points: LOGIN_POINTS.slot * mul, done: m.slotsToday.includes(s) })),
        complete: { points: LOGIN_POINTS.complete * mul, done: m.slotsToday.length === 3 },
        multiplier: mul,
      },
      streak: { count: m.streak.count, next7: 7 - (m.streak.count % 7), next30: 30 - (m.streak.count % 30) },
      paidMonthly: LOGIN_POINTS.paidMonthly,
      campaigns: campaignsForMember(campaigns, today, ctx),
      expiry: {
        soonPoints: soon.points, soonDate: soon.nearest,
        lots: Object.entries(m.lots).filter(([e, p]) => e >= today && p > 0).sort(([a], [b]) => (a < b ? -1 : 1))
          .slice(0, 6).map(([date, points]) => ({ date, points })),
      },
      history: m.history.slice(0, 30).map((h) => ({ at: h.at, points: h.p, label: historyLabel(h, campaigns), type: h.t })),
      owner: {
        ...ownerDiscount(balance),
        reservedCode: m.ownerCode ? {
          code: m.ownerCode.code, points: reserved, expiresAt: new Date(m.ownerCode.expiresAtMs).toISOString(),
          url: `${OWNER_SITE_URL}/ak/${m.ownerCode.code}`, priceAfterYen: ownerDiscount(reserved).priceAfterYen,
        } : null,
        enabled: Boolean(cfgEnabled),
        siteUrl: OWNER_SITE_URL,
      },
    },
  };
}
