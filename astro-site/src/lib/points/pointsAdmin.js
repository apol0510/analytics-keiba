/**
 * pointsAdmin.js — 管理画面のポイント操作（キャンペーンの企画・予約・変更・調整・状況）。docs/POINTS_V2.md §5
 * 🔴 管理者の Basic 認証の内側からだけ呼ぶ（admin-points Function）。
 */
import { createPointsLedger } from './pointsLedger.js';
import { validateCampaign } from './pointsCampaigns.js';
import { loadCampaigns } from './pointsHandlers.js';
import { jstDateKey, expiryForEarnedOn } from './pointsRules.js';

export async function listCampaigns({ cmd }) {
  const L = createPointsLedger({ cmd });
  return (await loadCampaigns(cmd, L)).sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
}

/** 追加・変更（id が同じなら置き換え）。書き込みは楽観ロックなしの単一キーなので WATCH 代わりに Lua で入れ替える */
const SAVE_LUA = `
local list = cjson.decode(redis.call('GET', KEYS[1]) or '[]')
local c = cjson.decode(ARGV[1])
local out, found = {}, false
for _, x in ipairs(list) do
  if x.id == c.id then
    if ARGV[2] ~= 'delete' then table.insert(out, c) end
    found = true
  else
    table.insert(out, x)
  end
end
if not found and ARGV[2] ~= 'delete' then table.insert(out, c) end
if #out == 0 then redis.call('SET', KEYS[1], '[]') else redis.call('SET', KEYS[1], cjson.encode(out)) end
return #out`;

export async function saveCampaign({ cmd, input }) {
  const v = validateCampaign(input);
  if (!v.ok) return { status: 400, body: { ok: false, errors: v.errors } };
  const L = createPointsLedger({ cmd });
  await cmd(['EVAL', SAVE_LUA, '1', L.keys.campaigns(), JSON.stringify(v.campaign), 'save']);
  return { status: 200, body: { ok: true, campaign: v.campaign } };
}

export async function deleteCampaign({ cmd, id }) {
  const L = createPointsLedger({ cmd });
  await cmd(['EVAL', SAVE_LUA, '1', L.keys.campaigns(), JSON.stringify({ id: String(id || '') }), 'delete']);
  return { status: 200, body: { ok: true } };
}

/** 運営の調整（付与・減算）。idemKey で 1 回だけ */
export async function adjustPoints({ cmd, rid, delta, reason, idemKey, nowMs }) {
  const n = Math.trunc(Number(delta));
  if (!n || Math.abs(n) > 1000000 || !idemKey) return { status: 400, body: { ok: false, error: 'bad_request' } };
  const L = createPointsLedger({ cmd });
  const why = `adjust:${String(reason || '').slice(0, 40)}`;
  if (n > 0) {
    const g = await L.grant({ rid, idemKey: `adj:${idemKey}`, points: n, reason: why, nowMs });
    return { status: 200, body: { ok: true, applied: g, duplicate: g === 0 } };
  }
  const r = await L.deduct({ rid, idemKey: `adj:${idemKey}`, points: -n, reason: why, nowMs });
  return { status: 200, body: { ok: true, applied: -r.points, duplicate: Boolean(r.duplicate) } };
}

/**
 * 開始残高（新制度の開始日の Airtable「ポイント」）を台帳へ 1 回だけ入れる。期限は開始日 + 365 日。
 * 開始日は最初に実行した日（meta.start・2 回目以降は変わらない）。
 */
export async function importOpeningBalances({ cmd, customers, nowMs }) {
  const L = createPointsLedger({ cmd });
  await cmd(['HSETNX', L.keys.meta(), 'start', jstDateKey(nowMs)]);
  const start = await cmd(['HGET', L.keys.meta(), 'start']);
  let members = 0, points = 0, skipped = 0;
  for (const rec of customers) {
    const p = Math.floor(Number(rec.fields?.['ポイント']) || 0);
    if (p <= 0) continue;
    const g = await L.grant({ rid: rec.id, idemKey: 'opening', points: p, reason: 'opening', nowMs, earnedOn: start });
    if (g > 0) { members++; points += g; } else skipped++;
  }
  return { start, expiry: expiryForEarnedOn(start), members, points, skipped };
}

export async function pointsSummary({ cmd }) {
  const L = createPointsLedger({ cmd });
  const [members, openCodes, start] = await Promise.all([
    cmd(['SCARD', L.keys.members()]), cmd(['ZCARD', L.keys.openCodes()]), cmd(['HGET', L.keys.meta(), 'start']),
  ]);
  return { members: Number(members) || 0, openCodes: Number(openCodes) || 0, start: start || null };
}
