/**
 * pointsLedger.js — AK ポイント台帳（Upstash Redis・docs/POINTS_V2.md §4）。
 *
 * 🔴 付与・予約・確定・返還・失効は、それぞれ 1 回の Lua（原子的）で行う。
 * 🔴 付与は冪等キーを持つ（同じキーの 2 回目は何もしない）。同じ時間帯・リロード・複数端末でも 1 回だけ。
 * 🔴 台帳に入れるのは Airtable の recordId と数字・日付だけ（メール・氏名を入れない）。
 *
 * 依存注入: `cmd(args: string[]) => Promise<any>`（Upstash REST の 1 コマンド）。
 */
import {
  addDays, expiryForEarnedOn, jstDateKey, slotOf, LOGIN_POINTS, OWNER_BUYOUT_PRICE_YEN,
  OWNER_CODE_VALID_DAYS, RETURN_GRACE_DAYS, SLOTS, generateOwnerCode, normalizeOwnerCode,
} from './pointsRules.js';

export const POINTS_ROOT = 'ak:pts:v1:';
const RID_RE = /^rec[A-Za-z0-9]{14}$/;

export function assertRecordId(rid) {
  if (!RID_RE.test(String(rid || ''))) throw new Error('invalid_record_id');
  return rid;
}

export function pointsKeys(root = POINTS_ROOT) {
  const m = (rid, s) => `${root}m:${assertRecordId(rid)}:${s}`;
  return Object.freeze({
    root,
    lots: (rid) => m(rid, 'lots'),
    hist: (rid) => m(rid, 'hist'),
    idem: (rid) => m(rid, 'idem'),
    streak: (rid) => m(rid, 'streak'),
    day: (rid, dateKey) => m(rid, `day:${dateKey}`),
    memberCode: (rid) => m(rid, 'code'),
    code: (code) => `${root}code:${code}`,
    members: () => `${root}members`,
    openCodes: () => `${root}codes:open`,
    meta: () => `${root}meta`,
    campaigns: () => `${root}campaigns`,
    campEligible: (id) => `${root}camp:${id}:eligible`,
    notice: (rid) => m(rid, 'notice'),
    expiries: () => `${root}expiries`,
    link: (tokenHash) => `${root}link:${tokenHash}`,
    linkRate: (emailHash) => `${root}linkrl:${emailHash}`,
  });
}

// ── Lua ───────────────────────────────────────────────────────────────
// 共通: 履歴 1 行 = cjson {t, p, r, e?, c?, at}
const LUA_HIST = `
local function hist(key, t, p, r, e, c, at)
  local h = {t=t, p=p, r=r, at=at}
  if e and e ~= '' then h.e = e end
  if c and c ~= '' then h.c = c end
  redis.call('RPUSH', key, cjson.encode(h))
end
local function indexExpiry(idxKey, rid, e)
  if idxKey and idxKey ~= '' then redis.call('ZADD', idxKey, tonumber((string.gsub(e, '-', ''))), rid .. '|' .. e) end
end
local function sortedLots(lotsKey, today)
  local raw = redis.call('HGETALL', lotsKey)
  local lots = {}
  for i = 1, #raw, 2 do
    local p = tonumber(raw[i+1])
    if raw[i] >= today and p and p > 0 then table.insert(lots, {raw[i], p}) end
  end
  table.sort(lots, function(a, b) return a[1] < b[1] end)
  return lots
end
`;

/** KEYS: lots, hist, idem, members, expiries / ARGV: idemKey, points, expiry, reason, at, rid */
export const GRANT_LUA = `${LUA_HIST}
if redis.call('SADD', KEYS[3], ARGV[1]) == 0 then return 0 end
local p = tonumber(ARGV[2])
if not p or p <= 0 then return -1 end
redis.call('HINCRBY', KEYS[1], ARGV[3], p)
indexExpiry(KEYS[5], ARGV[6], ARGV[3])
hist(KEYS[2], 'grant', p, ARGV[4], ARGV[3], '', ARGV[5])
redis.call('SADD', KEYS[4], ARGV[6])
return p`;

/**
 * KEYS: lots, hist, idem, members, day, streak, expiries
 * ARGV: rid, today, yesterday, slot, slotPts, completePts, expiry, at, dayTtl, streak7Pts, streak30Pts, multiplier
 * 戻り: {slotGranted, completeGranted, streakCount, streakBonus}（slotGranted=0 は受取済み）
 */
export const VISIT_LUA = `${LUA_HIST}
local today, slot = ARGV[2], ARGV[4]
if redis.call('SADD', KEYS[5], slot) == 0 then
  local c = tonumber(redis.call('HGET', KEYS[6], 'count') or '0')
  return {0, 0, c, 0}
end
redis.call('EXPIRE', KEYS[5], tonumber(ARGV[9]))
redis.call('SADD', KEYS[4], ARGV[1])
local exp, at, mul = ARGV[7], ARGV[8], ARGV[12]
local function grant(key, p, reason)
  if p <= 0 then return 0 end
  if redis.call('SADD', KEYS[3], key) == 0 then return 0 end
  redis.call('HINCRBY', KEYS[1], exp, p)
  indexExpiry(KEYS[7], ARGV[1], exp)
  hist(KEYS[2], 'grant', p, reason, exp, '', at)
  return p
end
local suffix = ''
if mul ~= '1' then suffix = ':x' .. mul end
local s = grant('login:' .. today .. ':' .. slot, tonumber(ARGV[5]), 'login_' .. slot .. suffix)
local comp = 0
if redis.call('SISMEMBER', KEYS[5], 'am') == 1 and redis.call('SISMEMBER', KEYS[5], 'noon') == 1
  and redis.call('SISMEMBER', KEYS[5], 'pm') == 1 then
  comp = grant('complete:' .. today, tonumber(ARGV[6]), 'login_complete' .. suffix)
end
local last = redis.call('HGET', KEYS[6], 'last')
local count = tonumber(redis.call('HGET', KEYS[6], 'count') or '0')
local bonus = 0
if last ~= today then
  if last == ARGV[3] then count = count + 1 else count = 1 end
  redis.call('HSET', KEYS[6], 'last', today, 'count', count)
  if count % 7 == 0 then bonus = bonus + grant('streak7:' .. today, tonumber(ARGV[10]), 'streak_7') end
  if count % 30 == 0 then bonus = bonus + grant('streak30:' .. today, tonumber(ARGV[11]), 'streak_30') end
end
return {s, comp, count, bonus}`;

/**
 * KEYS: lots, hist, memberCode, code, openCodes
 * ARGV: rid, code, maxPts, today, at, expiresAtMs, codeRoot, nowMs
 * 戻り: {'reserved', code, pts} / {'existing', code, pts} / {'collision'} / {'no_points'}
 */
export const RESERVE_LUA = `${LUA_HIST}
local cur = redis.call('GET', KEYS[3])
if cur then
  local ck = ARGV[7] .. cur
  local st = redis.call('HGET', ck, 'status')
  local ex = tonumber(redis.call('HGET', ck, 'expiresAtMs') or '0')
  if st == 'reserved' and ex > tonumber(ARGV[8]) then
    return {'existing', cur, redis.call('HGET', ck, 'points')}
  end
  if st == 'reserved' then return {'existing_expired', cur} end
end
if redis.call('EXISTS', KEYS[4]) == 1 then return {'collision'} end
local lots = sortedLots(KEYS[1], ARGV[4])
local need = tonumber(ARGV[3])
local taken, total = {}, 0
for _, l in ipairs(lots) do
  if need <= 0 then break end
  local x = math.min(need, l[2])
  table.insert(taken, {l[1], x})
  total = total + x
  need = need - x
end
if total <= 0 then return {'no_points'} end
for _, t in ipairs(taken) do
  local left = redis.call('HINCRBY', KEYS[1], t[1], -t[2])
  if left <= 0 then redis.call('HDEL', KEYS[1], t[1]) end
end
redis.call('HSET', KEYS[4], 'rid', ARGV[1], 'points', total, 'status', 'reserved', 'createdAt', ARGV[5],
  'expiresAtMs', ARGV[6], 'lots', cjson.encode(taken))
redis.call('SET', KEYS[3], ARGV[2])
redis.call('ZADD', KEYS[5], ARGV[6], ARGV[2])
hist(KEYS[2], 'reserve', -total, 'owner_code', '', ARGV[2], ARGV[5])
return {'reserved', ARGV[2], tostring(total)}`;

/**
 * KEYS: code, hist, memberCode, openCodes / ARGV: rid, orderId, at, nowMs, code
 * 戻り: {'used'} / {'conflict'} / {'not_reserved', status} / {'expired'} / {'wrong_member'}
 */
export const CONFIRM_LUA = `${LUA_HIST}
if redis.call('HGET', KEYS[1], 'rid') ~= ARGV[1] then return {'wrong_member'} end
local st = redis.call('HGET', KEYS[1], 'status')
if st == 'used' then
  if redis.call('HGET', KEYS[1], 'orderId') == ARGV[2] then return {'used'} end
  return {'conflict'}
end
if st ~= 'reserved' then return {'not_reserved', st or ''} end
if tonumber(redis.call('HGET', KEYS[1], 'expiresAtMs')) <= tonumber(ARGV[4]) then return {'expired'} end
redis.call('HSET', KEYS[1], 'status', 'used', 'orderId', ARGV[2], 'usedAt', ARGV[3])
if redis.call('GET', KEYS[3]) == ARGV[5] then redis.call('DEL', KEYS[3]) end
redis.call('ZREM', KEYS[4], ARGV[5])
hist(KEYS[2], 'confirm', 0, 'owner_code_used', '', ARGV[5], ARGV[3])
return {'used'}`;

/**
 * 予約を返す（KO の取消・期限切れ）。
 * KEYS: code, lots, hist, memberCode, openCodes, expiries
 * ARGV: rid, reason(cancel|expire), orderId, today, fallbackExpiry, at, nowMs, code
 * 戻り: {'released', pts} / {'already', status} / {'not_due'} / {'conflict'} / {'wrong_member'}
 */
export const RELEASE_LUA = `${LUA_HIST}
if redis.call('HGET', KEYS[1], 'rid') ~= ARGV[1] then return {'wrong_member'} end
local st = redis.call('HGET', KEYS[1], 'status')
local reason = ARGV[2]
if st == 'released' or st == 'expired' then return {'already', st} end
if st == 'reserved' then
  if reason == 'expire' and tonumber(redis.call('HGET', KEYS[1], 'expiresAtMs')) > tonumber(ARGV[7]) then return {'not_due'} end
elseif st == 'used' then
  if reason ~= 'cancel' or ARGV[3] == '' or redis.call('HGET', KEYS[1], 'orderId') ~= ARGV[3] then return {'conflict'} end
else
  return {'conflict'}
end
local lots = cjson.decode(redis.call('HGET', KEYS[1], 'lots') or '[]')
local total = 0
for _, l in ipairs(lots) do
  local e = l[1]
  if e < ARGV[4] then e = ARGV[5] end
  redis.call('HINCRBY', KEYS[2], e, l[2])
  indexExpiry(KEYS[6], ARGV[1], e)
  total = total + l[2]
end
local newSt = 'released'
if reason == 'expire' then newSt = 'expired' end
redis.call('HSET', KEYS[1], 'status', newSt, 'releasedAt', ARGV[6], 'releaseReason', reason)
if redis.call('GET', KEYS[4]) == ARGV[8] then redis.call('DEL', KEYS[4]) end
redis.call('ZREM', KEYS[5], ARGV[8])
hist(KEYS[3], 'release', total, 'owner_code_' .. reason, '', ARGV[8], ARGV[6])
return {'released', tostring(total)}`;

/** KEYS: lots, hist / ARGV: today, at → 失効した pt */
export const EXPIRE_LUA = `${LUA_HIST}
local raw = redis.call('HGETALL', KEYS[1])
local total = 0
for i = 1, #raw, 2 do
  if raw[i] < ARGV[1] then
    local p = tonumber(raw[i+1]) or 0
    redis.call('HDEL', KEYS[1], raw[i])
    if p > 0 then
      hist(KEYS[2], 'expire', -p, 'expired', raw[i], '', ARGV[2])
      total = total + p
    end
  end
end
return total`;

/** KEYS: lots, hist, idem / ARGV: idemKey, points, today, reason, at → 引いた pt（-1 は重複） */
export const DEDUCT_LUA = `${LUA_HIST}
if redis.call('SADD', KEYS[3], ARGV[1]) == 0 then return -1 end
local need = tonumber(ARGV[2])
local total = 0
for _, l in ipairs(sortedLots(KEYS[1], ARGV[3])) do
  if need <= 0 then break end
  local x = math.min(need, l[2])
  local left = redis.call('HINCRBY', KEYS[1], l[1], -x)
  if left <= 0 then redis.call('HDEL', KEYS[1], l[1]) end
  total = total + x
  need = need - x
end
if total > 0 then hist(KEYS[2], 'adjust', -total, ARGV[4], '', '', ARGV[5]) end
return total`;

const DAY_TTL_SEC = 3 * 24 * 60 * 60;

function str(v) { return String(v); }
function asArr(v) { return Array.isArray(v) ? v.map((x) => (x === null ? null : String(x))) : [String(v)]; }

/**
 * @param {{ cmd: (args: string[]) => Promise<any>, root?: string, randomBytes?: (n:number)=>Uint8Array, codePrefix?: 'AK'|'KI' }} deps
 */
export function createPointsLedger({ cmd, root = POINTS_ROOT, randomBytes, codePrefix = 'AK' }) {
  if (typeof cmd !== 'function') throw new Error('cmd_required');
  const k = pointsKeys(root);
  const evalLua = (lua, keys, args) => cmd(['EVAL', lua, str(keys.length), ...keys, ...args.map(str)]);

  /** 冪等な付与。戻り: 付与した pt（0 は付与済み） */
  async function grant({ rid, idemKey, points, reason, nowMs, earnedOn }) {
    const pts = Math.floor(Number(points));
    if (!Number.isInteger(pts) || pts <= 0) throw new Error('invalid_points');
    if (!idemKey) throw new Error('idem_required');
    const exp = expiryForEarnedOn(earnedOn || jstDateKey(nowMs));
    const r = await evalLua(GRANT_LUA, [k.lots(rid), k.hist(rid), k.idem(rid), k.members(), k.expiries()],
      [idemKey, pts, exp, reason, new Date(nowMs).toISOString(), rid]);
    return Math.max(0, Number(r) || 0);
  }

  /** grant と同じ処理のコマンド（pipeline で多人数へまとめて送る用） */
  function grantCommand({ rid, idemKey, points, reason, nowMs, earnedOn }) {
    const pts = Math.floor(Number(points));
    if (!Number.isInteger(pts) || pts <= 0 || !idemKey) throw new Error('invalid_grant');
    const exp = expiryForEarnedOn(earnedOn || jstDateKey(nowMs));
    const keys = [k.lots(rid), k.hist(rid), k.idem(rid), k.members(), k.expiries()];
    return ['EVAL', GRANT_LUA, str(keys.length), ...keys, ...[idemKey, pts, exp, reason, new Date(nowMs).toISOString(), rid].map(str)];
  }

  /** ログインポイント（朝・昼・夜・コンプリート・連続）。multiplier はキャンペーン倍率 */
  async function visit({ rid, nowMs, multiplier = 1 }) {
    const today = jstDateKey(nowMs);
    const slot = slotOf(nowMs);
    const mul = Number.isInteger(multiplier) && multiplier >= 1 && multiplier <= 5 ? multiplier : 1;
    const r = await evalLua(VISIT_LUA,
      [k.lots(rid), k.hist(rid), k.idem(rid), k.members(), k.day(rid, today), k.streak(rid), k.expiries()],
      [rid, today, addDays(today, -1), slot, LOGIN_POINTS.slot * mul, LOGIN_POINTS.complete * mul,
        expiryForEarnedOn(today), new Date(nowMs).toISOString(), DAY_TTL_SEC, LOGIN_POINTS.streak7,
        LOGIN_POINTS.streak30, mul]);
    const [slotGranted, completeGranted, streakCount, streakBonus] = asArr(r).map(Number);
    return { today, slot, slotGranted, completeGranted, streakCount, streakBonus,
      total: slotGranted + completeGranted + streakBonus, multiplier: mul };
  }

  /** KEIBA OWNER の割引コードを発行する（保有ポイントを予約・上限は買い切り価格） */
  async function reserveOwnerCode({ rid, nowMs, maxPoints = OWNER_BUYOUT_PRICE_YEN }) {
    if (typeof randomBytes !== 'function') throw new Error('random_required');
    const today = jstDateKey(nowMs);
    const expiresAtMs = nowMs + OWNER_CODE_VALID_DAYS * 24 * 60 * 60 * 1000;
    for (let i = 0; i < 5; i++) {
      const code = generateOwnerCode(codePrefix, randomBytes);
      const r = asArr(await evalLua(RESERVE_LUA,
        [k.lots(rid), k.hist(rid), k.memberCode(rid), k.code(code), k.openCodes()],
        [rid, code, Math.min(maxPoints, OWNER_BUYOUT_PRICE_YEN), today, new Date(nowMs).toISOString(), expiresAtMs,
          `${root}code:`, nowMs]));
      if (r[0] === 'collision') continue;
      if (r[0] === 'existing_expired') {
        await releaseCode({ code: r[1], reason: 'expire', nowMs });
        continue;
      }
      if (r[0] === 'reserved' || r[0] === 'existing') return { ok: true, status: r[0], code: r[1], points: Number(r[2]) };
      return { ok: false, reason: r[0] };
    }
    return { ok: false, reason: 'collision' };
  }

  async function readCode(rawCode) {
    const code = normalizeOwnerCode(rawCode);
    if (!code) return null;
    const h = await cmd(['HGETALL', k.code(code)]);
    const o = hashToObject(h);
    if (!o.rid) return null;
    return { code, rid: o.rid, points: Number(o.points) || 0, status: o.status, expiresAtMs: Number(o.expiresAtMs) || 0,
      orderId: o.orderId || null, createdAt: o.createdAt || null };
  }

  async function confirmCode({ code: rawCode, orderId, nowMs }) {
    const c = await readCode(rawCode);
    if (!c) return { ok: false, reason: 'not_found' };
    const r = asArr(await evalLua(CONFIRM_LUA, [k.code(c.code), k.hist(c.rid), k.memberCode(c.rid), k.openCodes()],
      [c.rid, String(orderId), new Date(nowMs).toISOString(), nowMs, c.code]));
    return r[0] === 'used' ? { ok: true, status: 'used', points: c.points } : { ok: false, reason: r[0], status: r[1] };
  }

  async function releaseCode({ code: rawCode, reason, orderId = '', nowMs }) {
    const c = await readCode(rawCode);
    if (!c) return { ok: false, reason: 'not_found' };
    const today = jstDateKey(nowMs);
    const r = asArr(await evalLua(RELEASE_LUA,
      [k.code(c.code), k.lots(c.rid), k.hist(c.rid), k.memberCode(c.rid), k.openCodes(), k.expiries()],
      [c.rid, reason, orderId, today, addDays(today, RETURN_GRACE_DAYS), new Date(nowMs).toISOString(), nowMs, c.code]));
    if (r[0] === 'released') return { ok: true, status: reason === 'expire' ? 'expired' : 'released', points: Number(r[1]) };
    if (r[0] === 'already') return { ok: true, status: r[1], points: 0, already: true };
    return { ok: false, reason: r[0] };
  }

  /** 期限を過ぎたコードを返還する（定期処理） */
  async function expireDueCodes({ nowMs, limit = 200 }) {
    const due = await cmd(['ZRANGEBYSCORE', k.openCodes(), '-inf', str(nowMs), 'LIMIT', '0', str(limit)]);
    const out = [];
    for (const code of due || []) out.push({ code, ...(await releaseCode({ code, reason: 'expire', nowMs })) });
    return out;
  }

  async function expireLots({ rid, nowMs }) {
    return Number(await evalLua(EXPIRE_LUA, [k.lots(rid), k.hist(rid)], [jstDateKey(nowMs), new Date(nowMs).toISOString()])) || 0;
  }

  /** 期限日が from〜to（YYYY-MM-DD）の lot を持つ会員（失効・通知の定期処理）。index の古い行は lot を見て判断する */
  async function membersWithExpiryBetween(from, to) {
    const rows = await cmd(['ZRANGEBYSCORE', k.expiries(), from.replace(/-/g, ''), to.replace(/-/g, '')]);
    return (rows || []).map((r) => { const [rid, exp] = String(r).split('|'); return { rid, exp }; });
  }

  async function dropExpiryIndexBefore(dateKey) {
    return cmd(['ZREMRANGEBYSCORE', k.expiries(), '-inf', `(${dateKey.replace(/-/g, '')}`]);
  }

  async function deduct({ rid, idemKey, points, reason, nowMs }) {
    const r = Number(await evalLua(DEDUCT_LUA, [k.lots(rid), k.hist(rid), k.idem(rid)],
      [idemKey, Math.floor(points), jstDateKey(nowMs), reason, new Date(nowMs).toISOString()]));
    return r < 0 ? { ok: true, duplicate: true, points: 0 } : { ok: true, points: r };
  }

  /** マイページの表示用（読むだけ） */
  async function readMember({ rid, nowMs, historyLimit = 50 }) {
    const today = jstDateKey(nowMs);
    const [lotsRaw, histRaw, streakRaw, dayRaw, curCode] = await Promise.all([
      cmd(['HGETALL', k.lots(rid)]),
      cmd(['LRANGE', k.hist(rid), str(-historyLimit), '-1']),
      cmd(['HGETALL', k.streak(rid)]),
      cmd(['SMEMBERS', k.day(rid, today)]),
      cmd(['GET', k.memberCode(rid)]),
    ]);
    const lots = {};
    for (const [e, p] of Object.entries(hashToObject(lotsRaw))) lots[e] = Number(p) || 0;
    const streak = hashToObject(streakRaw);
    const history = (histRaw || []).map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean).reverse();
    let code = null;
    if (curCode) {
      const c = await readCode(curCode);
      if (c && c.status === 'reserved' && c.expiresAtMs > nowMs) code = c;
    }
    const lastDay = streak.last || null;
    const count = Number(streak.count) || 0;
    const streakAlive = lastDay === today || (lastDay && addDays(lastDay, 1) === today);
    return {
      today, lots, history,
      slotsToday: SLOTS.filter((s) => (dayRaw || []).includes(s)),
      streak: { count: streakAlive ? count : 0, last: lastDay },
      ownerCode: code ? { code: code.code, points: code.points, expiresAtMs: code.expiresAtMs } : null,
    };
  }

  async function listMembers() {
    let cursor = '0';
    const out = [];
    do {
      const [next, batch] = await cmd(['SSCAN', k.members(), cursor, 'COUNT', '500']);
      cursor = String(next);
      out.push(...(batch || []));
    } while (cursor !== '0');
    return out;
  }

  return { keys: k, grant, grantCommand, visit, reserveOwnerCode, readCode, confirmCode, releaseCode, expireDueCodes, expireLots,
    deduct, readMember, listMembers, membersWithExpiryBetween, dropExpiryIndexBefore };
}

/** Upstash は HGETALL を [k, v, k, v] で返す（オブジェクトのこともある） */
export function hashToObject(h) {
  if (!h) return {};
  if (!Array.isArray(h)) return { ...h };
  const o = {};
  for (let i = 0; i + 1 < h.length; i += 2) o[h[i]] = h[i + 1];
  return o;
}

/** Upstash REST の 1 コマンド呼び出し（AK 既存 env） */
export function upstashCmdFromEnv(env = process.env, fetchImpl = fetch) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const cmd = async (args) => {
    const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(args) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`upstash_${res.status}`);
    return body.result;
  };
  /** 複数のコマンドを 1 回の HTTP で送る（各コマンドは個別に原子的・順に実行）。戻り: 結果の配列（失敗は Error） */
  cmd.pipeline = async (list) => {
    const res = await fetchImpl(`${String(url).replace(/\/+$/, '')}/pipeline`, { method: 'POST', headers, body: JSON.stringify(list) });
    const body = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(body)) throw new Error(`upstash_pipeline_${res.status}`);
    return body.map((x) => (x && x.error ? new Error(String(x.error)) : x?.result));
  };
  return cmd;
}
