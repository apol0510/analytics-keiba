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
export async function importOpeningBalances({ cmd, customers, nowMs, execute = true }) {
  const L = createPointsLedger({ cmd });
  const targets = customers.map((rec) => ({ rid: rec.id, p: Math.floor(Number(rec.fields?.['ポイント']) || 0) })).filter((x) => x.p > 0);
  const total = targets.reduce((a, x) => a + x.p, 0);
  if (!execute) {
    const start = (await cmd(['HGET', L.keys.meta(), 'start'])) || null;
    return { dryRun: true, start, members: targets.length, points: total };
  }
  await cmd(['HSETNX', L.keys.meta(), 'start', jstDateKey(nowMs)]);
  const start = await cmd(['HGET', L.keys.meta(), 'start']);
  let members = 0, points = 0, skipped = 0, failed = 0;
  const one = (x) => ({ rid: x.rid, idemKey: 'opening', points: x.p, reason: 'opening', nowMs, earnedOn: start });
  for (let i = 0; i < targets.length; i += 200) {
    const batch = targets.slice(i, i + 200);
    const results = typeof cmd.pipeline === 'function'
      ? await cmd.pipeline(batch.map((x) => L.grantCommand(one(x))))
      : await Promise.all(batch.map((x) => L.grant(one(x)).catch((e) => e)));
    results.forEach((r, j) => {
      if (r instanceof Error) failed++;
      else if (Number(r) > 0) { members++; points += batch[j].p; } else skipped++;
    });
  }
  return { start, expiry: expiryForEarnedOn(start), members, points, skipped, failed, sourceMembers: targets.length, sourcePoints: total };
}

/** 本番の Redis で台帳の Lua が動くかを試験用の鍵で確かめ、最後に消す（会員のデータに触れない） */
export async function selfTest({ cmd, nowMs, randomBytes }) {
  const root = `ak:pts:selftest:${Buffer.from(randomBytes(4)).toString('hex')}:`;
  const T = createPointsLedger({ cmd, root, randomBytes });
  const rid = 'recSELFTESTSELF01';
  const out = {};
  try {
    out.visit = (await T.visit({ rid, nowMs })).total;
    out.visitAgain = (await T.visit({ rid, nowMs })).total;
    out.grant = await T.grant({ rid, idemKey: 'g', points: 100, reason: 'x', nowMs });
    const r = await T.reserveOwnerCode({ rid, nowMs });
    out.reserve = r.points;
    out.confirm = (await T.confirmCode({ code: r.code, orderId: 'o1', nowMs })).ok;
    out.cancel = (await T.releaseCode({ code: r.code, reason: 'cancel', orderId: 'o1', nowMs })).points;
    const m = await T.readMember({ rid, nowMs });
    out.balanceAfter = Object.values(m.lots).reduce((a, b) => a + b, 0);
    out.ok = out.visit === 10 && out.visitAgain === 0 && out.grant === 100 && out.reserve === 110 && out.confirm === true
      && out.cancel === 110 && out.balanceAfter === 110;
  } finally {
    let cursor = '0';
    let cleaned = 0;
    do {
      const [next, keys] = await cmd(['SCAN', cursor, 'MATCH', `${root}*`, 'COUNT', '200']);
      cursor = String(next);
      if (keys && keys.length) { await cmd(['DEL', ...keys]); cleaned += keys.length; }
    } while (cursor !== '0');
    out.cleaned = cleaned;
  }
  return out;
}

export async function pointsSummary({ cmd }) {
  const L = createPointsLedger({ cmd });
  const [members, openCodes, start] = await Promise.all([
    cmd(['SCARD', L.keys.members()]), cmd(['ZCARD', L.keys.openCodes()]), cmd(['HGET', L.keys.meta(), 'start']),
  ]);
  return { members: Number(members) || 0, openCodes: Number(openCodes) || 0, start: start || null };
}
