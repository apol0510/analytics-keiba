/**
 * 会員 API・本人確認・KO の確認/確定・毎日の定期処理・管理画面を本物の Redis で確かめる（redis-server が無ければ skip）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useTestRedis } from './testRedis.helper.mjs';
import { createSession } from '../auth/session.js';
import { handlePointsVisit, handlePointsStatus } from './pointsHandlers.js';
import { signPointsToken } from './pointsIdentity.js';
import { requestPointsLink, verifyPointsLink } from './pointsLink.js';
import { lookupOwnerCode, settleOwnerCode, signSettle } from './ownerCodeApi.js';
import { runPointsDaily, expiryNoticeEmail } from './pointsDaily.js';
import { saveCampaign, deleteCampaign, listCampaigns, importOpeningBalances, adjustPoints, selfTest } from './pointsAdmin.js';
import { createPointsLedger } from './pointsLedger.js';
import { randomBytes } from 'node:crypto';
import { readPointsConfig, savePointsConfig, pointsConfigView, POINTS_CONFIG_KEY } from './pointsConfig.js';

const { cmd, opts } = useTestRedis();
const SECRET = randomBytes(32).toString('hex'); // 実行ごとに作る（固定の鍵をコードに置かない）
const KO = randomBytes(32).toString('hex');
const FREE = 'recFREEFREEFREE01';
const PAID = 'recPAIDPAIDPAID01';
const T = (mo, d, h) => Date.UTC(2026, mo - 1, d, h - 9, 5);
const freeCookie = async (rid = FREE, nowMs = T(12, 2, 8)) => `ak_pts=${await signPointsToken({ rid, secret: SECRET, nowMs })}`;
const flush = () => cmd(['FLUSHDB']);
/** 本番の Airtable 条件（pointsFunctionSupport の formula）と同じ絞り込みをする見本 */
const lookups = (customers) => ({
  paidCandidates: async () => customers.filter((c) => c.fields['有効期限'] && String(c.fields['プラン'] || '').toLowerCase() !== 'free'),
  dormantCandidates: async (cutoff) => customers.filter((c) => !c.fields['最終ログイン'] || String(c.fields['最終ログイン']).slice(0, 10) <= cutoff),
  customerById: async (rid) => customers.find((c) => c.id === rid) || null,
});

test('本人の確認ができなければ付与しない（Cookie なし・改ざん・他の会員の Cookie）', opts, async () => {
  await flush();
  assert.equal((await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 2, 8), cookieHeader: '' })).status, 401);
  const c = await freeCookie();
  // 署名の途中の 1 文字を替える（最後の文字は base64url の余りのビットを含み、A↔B では復号後の署名が変わらないことがある）
  const sigAt = c.lastIndexOf('.') + 1 + Math.floor((c.length - c.lastIndexOf('.') - 1) / 2);
  const tampered = c.slice(0, sigAt) + (c[sigAt] === 'A' ? 'B' : 'A') + c.slice(sigAt + 1);
  assert.notEqual(tampered, c);
  assert.equal((await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 2, 8), cookieHeader: tampered })).status, 401);
  const r = await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 2, 8), cookieHeader: c });
  assert.equal(r.body.granted, 10);
  const other = await handlePointsStatus({ cmd, secret: SECRET, nowMs: T(12, 2, 8), cookieHeader: await freeCookie(PAID) });
  assert.equal(other.body.balance, 0);
});

test('有料会員はセッションで受け取り、キャンペーン倍率・対象・訪問ボーナスが効く', opts, async () => {
  await flush();
  await saveCampaign({ cmd, input: { id: 'nenmatsu', name: '年末年始キャンペーン', kind: 'login_multiplier', multiplier: 2, target: 'all', startDate: '2026-12-01', endDate: '2026-12-31', announcement: 'ログインポイント2倍' } });
  await saveCampaign({ cmd, input: { id: 'kansha', name: 'お客様感謝キャンペーン', kind: 'visit_bonus', points: 300, target: 'paid', startDate: '2026-12-01', endDate: '2026-12-31' } });
  const { token } = await createSession({ secret: SECRET, sub: PAID, plan: 'premium', venueAccess: ['nankan', 'jra'], now: T(12, 2, 8), ttlMs: 864e5 });
  const r = await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 2, 8), cookieHeader: `ak_session=${token}` });
  assert.equal(r.body.slotPoints, 20);
  assert.equal(r.body.campaignPoints, 300);
  const again = await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 2, 9), cookieHeader: `ak_session=${token}` });
  assert.equal(again.body.granted, 0);
  const free = await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 2, 8), cookieHeader: await freeCookie() });
  assert.equal(free.body.granted, 20); // 無料会員に感謝キャンペーン（paid 向け）は付かない
  const s = await handlePointsStatus({ cmd, secret: SECRET, nowMs: T(12, 2, 9), cookieHeader: `ak_session=${token}` });
  assert.equal(s.body.balance, 320);
  assert.equal(s.body.today.multiplier, 2);
  assert.deepEqual(s.body.today.slots.map((x) => x.done), [true, false, false]);
  assert.equal(s.body.owner.priceAfterYen, 398000 - 320);
  assert.equal(s.body.history[0].label, 'お客様感謝キャンペーン');
  assert.equal(s.body.history[1].label, '朝のログイン（2倍）');
  assert.equal(JSON.stringify(s.body).includes(PAID), false); // recordId を返さない
  await deleteCampaign({ cmd, id: 'kansha' });
  assert.deepEqual((await listCampaigns({ cmd })).map((c) => c.id), ['nenmatsu']);
});

test('メールでの本人確認: 登録の有無で応答を変えない・リンクは 1 回だけ・停止中の会員には送らない', opts, async () => {
  await flush();
  const sent = [];
  const base = { cmd, nowMs: T(12, 2, 8), siteBase: 'https://analytics.keiba.link', sendMail: async (m) => sent.push(m) };
  const known = { id: FREE, fields: { Email: 'a@example.com', 'プラン': 'Free', '氏名': 'テスト' } };
  const r1 = await requestPointsLink({ ...base, email: 'nobody@example.com', findCustomersByEmail: async () => [] });
  const r2 = await requestPointsLink({ ...base, email: 'A@example.com ', findCustomersByEmail: async () => [known] });
  assert.deepEqual(r1, r2);
  assert.equal(sent.length, 1);
  const t = new URL(sent[0].url).searchParams.get('t');
  const v = await verifyPointsLink({ token: t, cmd, secret: SECRET, nowMs: T(12, 2, 8) });
  assert.equal(v.status, 200);
  assert.match(v.headers['Set-Cookie'], /^ak_pts=.+HttpOnly; SameSite=Lax; Secure$/);
  assert.equal((await verifyPointsLink({ token: t, cmd, secret: SECRET, nowMs: T(12, 2, 8) })).status, 410);
  const cookie = v.headers['Set-Cookie'].split(';')[0];
  assert.equal((await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 2, 8), cookieHeader: cookie })).body.granted, 10);
  await requestPointsLink({ ...base, email: 'b@example.com', findCustomersByEmail: async () => [{ id: PAID, fields: { 'プラン': 'Free', ForceLogout: true } }] });
  assert.equal(sent.length, 1);
  for (let i = 0; i < 6; i++) await requestPointsLink({ ...base, email: 'a@example.com', findCustomersByEmail: async () => [known] });
  assert.equal(sent.length, 1 + 4); // 1 時間に 5 回まで
});

test('KO: 確認 API は会員情報を返さない・確定と取消は署名が必要・同じ注文は冪等・別の注文は 409', opts, async () => {
  await flush();
  const now = T(12, 2, 12);
  const L = createPointsLedger({ cmd, randomBytes });
  await L.grant({ rid: FREE, idemKey: 'g', points: 5000, reason: 'x', nowMs: now });
  const { code } = await L.reserveOwnerCode({ rid: FREE, nowMs: now });
  const look = await lookupOwnerCode({ cmd, code: code.toLowerCase(), nowMs: now });
  assert.deepEqual(Object.keys(look.body).sort(), ['code', 'discount', 'expiresAt', 'points', 'source', 'status', 'valid']);
  assert.equal(look.body.valid, true);
  assert.equal(look.body.discount, 5000);
  assert.equal((await lookupOwnerCode({ cmd, code: 'KI-AAAA-BBBB', nowMs: now })).status, 400);
  assert.equal((await lookupOwnerCode({ cmd, code: 'AK-AAAA-BBBB', nowMs: now })).status, 404);
  const call = (action, orderId, { sig, ts = Math.floor(now / 1000) } = {}) => {
    const rawBody = JSON.stringify({ action, code, orderId });
    return settleOwnerCode({ cmd, secret: KO, rawBody, nowMs: now,
      headers: { 'X-KO-Timestamp': String(ts), 'X-KO-Signature': sig ?? signSettle(KO, ts, rawBody) } });
  };
  assert.equal((await call('confirm', 'o1', { sig: '00' })).status, 401);
  assert.equal((await call('confirm', 'o1', { ts: Math.floor(now / 1000) - 301 })).status, 401);
  assert.equal((await call('confirm', 'o1')).status, 200);
  assert.equal((await call('confirm', 'o1')).status, 200);
  assert.equal((await call('confirm', 'o2')).status, 409);
  assert.equal((await lookupOwnerCode({ cmd, code, nowMs: now })).body.valid, false);
  assert.equal((await call('cancel', 'o1')).body.points, 5000);
  assert.equal((await handlePointsStatus({ cmd, secret: SECRET, nowMs: now, cookieHeader: await freeCookie(FREE, now) })).body.balance, 5000);
});

test('毎日の処理: 有料の毎月 1,000pt は暦月に 1 回（無料特典だけ・無料・停止は対象外）・失効・期限切れのコード・通知 1 回', opts, async () => {
  await flush();
  const L = createPointsLedger({ cmd, randomBytes });
  const customers = [
    { id: PAID, fields: { Email: 'p@example.com', '氏名': '有料', 'プラン': 'Premium', '有効期限': '2027-03-01', PaymentConfirmed: true, PaidAt: '2026-12-01' } },
    { id: FREE, fields: { Email: 'f@example.com', 'プラン': 'Free' } },
  ];
  const sent = [];
  const day1 = await runPointsDaily({ cmd, nowMs: T(12, 2, 0), ...lookups(customers), sendMail: async (m) => sent.push(m) });
  assert.equal(day1.paidMonthly, 1);
  const day2 = await runPointsDaily({ cmd, nowMs: T(12, 3, 0), ...lookups(customers), sendMail: async (m) => sent.push(m) });
  assert.equal(day2.paidMonthly, 0);
  assert.equal((await runPointsDaily({ cmd, nowMs: Date.UTC(2027, 0, 5, 0), ...lookups(customers) })).paidMonthly, 1); // 2027-01
  // 失効の通知（期限 30 日前・7 日前・1 回だけ）と失効
  await L.grant({ rid: FREE, idemKey: 'old', points: 70, reason: 'x', nowMs: T(12, 2, 0), earnedOn: '2026-01-07' }); // 期限 2027-01-06
  await runPointsDaily({ cmd, nowMs: T(12, 7, 0), ...lookups(customers), sendMail: async (m) => sent.push(m) });
  await runPointsDaily({ cmd, nowMs: T(12, 7, 1), ...lookups(customers), sendMail: async (m) => sent.push(m) });
  assert.equal(sent.filter((m) => m.to === 'f@example.com').length, 1);
  assert.equal(sent.at(-1).points, 70);
  assert.equal(sent.at(-1).days, 30);
  const after = await runPointsDaily({ cmd, nowMs: Date.UTC(2027, 0, 7, 0), ...lookups(customers) });
  assert.equal(after.lotsExpiredPoints, 70);
  // 期限切れのコードは戻る
  await L.grant({ rid: FREE, idemKey: 'c', points: 100, reason: 'x', nowMs: Date.UTC(2027, 0, 7, 0) });
  await L.reserveOwnerCode({ rid: FREE, nowMs: Date.UTC(2027, 0, 7, 0) });
  const late = await runPointsDaily({ cmd, nowMs: Date.UTC(2027, 1, 7, 0), ...lookups(customers) });
  assert.equal(late.codesExpired, 1);
  const m = expiryNoticeEmail({ name: 'テスト', points: 1234, expiry: '2027-12-01', days: 30 });
  assert.equal(m.subject, '【KEIBA Analytics】1,234pt のポイントが12月1日に有効期限を迎えます');
});

test('有料会員登録キャンペーン（new_paid）と休眠会員の名簿（dormant）', opts, async () => {
  await flush();
  await saveCampaign({ cmd, input: { id: 'paid-join', name: '有料会員登録キャンペーン', kind: 'visit_bonus', points: 3000, target: 'new_paid', startDate: '2026-12-01', endDate: '2026-12-31' } });
  await saveCampaign({ cmd, input: { id: 'comeback', name: '休眠会員復活キャンペーン', kind: 'visit_bonus', points: 500, target: 'dormant', dormantDays: 60, startDate: '2026-12-05', endDate: '2026-12-20' } });
  const customers = [
    { id: PAID, fields: { 'プラン': 'Premium', '有効期限': '2027-03-01', PaymentConfirmed: true, PaidAt: '2026-12-03' } },
    { id: FREE, fields: { 'プラン': 'Free', '最終ログイン': '2026-08-01' } },
    { id: 'recACTIVEACTIVE01', fields: { 'プラン': 'Free', '最終ログイン': '2026-12-01' } },
  ];
  const r = await runPointsDaily({ cmd, nowMs: T(12, 5, 0), ...lookups(customers) });
  assert.equal(r.newPaidCampaign, 1);
  assert.equal(r.dormantListed, 2); // FREE と PAID（最終ログインなし）。12/1 にログインした方は入らない
  const v = await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 6, 8), cookieHeader: await freeCookie(FREE, T(12, 6, 8)) });
  assert.equal(v.body.campaignPoints, 500);
  const a = await handlePointsVisit({ cmd, secret: SECRET, nowMs: T(12, 6, 8), cookieHeader: await freeCookie('recACTIVEACTIVE01', T(12, 6, 8)) });
  assert.equal(a.body.campaignPoints, 0);
});

test('開始残高: 1 回だけ・開始日から 365 日・ポイント 0 の会員は入れない／運営の調整', opts, async () => {
  await flush();
  const customers = [{ id: FREE, fields: { 'ポイント': 1230 } }, { id: PAID, fields: { 'ポイント': 0 } }];
  assert.deepEqual(await importOpeningBalances({ cmd, customers, nowMs: T(12, 3, 10), execute: false }), { dryRun: true, start: null, members: 1, points: 1230 });
  const a = await importOpeningBalances({ cmd, customers, nowMs: T(12, 3, 10) });
  assert.deepEqual(a, { start: '2026-12-03', expiry: '2027-12-02', members: 1, points: 1230, skipped: 0, failed: 0, sourceMembers: 1, sourcePoints: 1230 });
  // pipeline（本番の Upstash）経路でも同じ結果
  const piped = Object.assign((a) => cmd(a), { pipeline: (list) => Promise.all(list.map((c) => cmd(c).catch((e) => e))) });
  const b = await importOpeningBalances({ cmd: piped, customers, nowMs: T(12, 9, 10) });
  assert.equal(b.members, 0);
  assert.equal(b.skipped, 1);
  assert.equal(b.start, '2026-12-03');
  const s = await handlePointsStatus({ cmd, secret: SECRET, nowMs: T(12, 9, 10), cookieHeader: await freeCookie(FREE, T(12, 9, 10)) });
  assert.equal(s.body.balance, 1230);
  assert.equal(s.body.history[0].label, 'これまでのポイント');
  assert.deepEqual(s.body.expiry.lots, [{ date: '2027-12-02', points: 1230 }]);
  assert.equal((await adjustPoints({ cmd, rid: FREE, delta: -30, reason: 'test', idemKey: 'k1', nowMs: T(12, 9, 10) })).body.applied, -30);
  assert.equal((await adjustPoints({ cmd, rid: FREE, delta: -30, reason: 'test', idemKey: 'k1', nowMs: T(12, 9, 10) })).body.duplicate, true);
});

test('本番用の自己診断: 試験用の鍵だけを使い、最後に消す', opts, async () => {
  await flush();
  await cmd(['SET', 'ak:pts:v1:members', 'keep']);
  const r = await selfTest({ cmd, nowMs: T(12, 2, 8), randomBytes });
  assert.equal(r.ok, true);
  assert.ok(r.cleaned > 0);
  assert.deepEqual(await cmd(['KEYS', 'ak:pts:selftest:*']), []);
  assert.equal(await cmd(['GET', 'ak:pts:v1:members']), 'keep');
});

test('運用設定（env の 4KB 上限を避けて Upstash に置く）: 鍵は応答に出さない・env が優先・公開の切り替えがマイページに効く', opts, async () => {
  await flush();
  assert.deepEqual(await pointsConfigView({ cmd }), { koSettleSecretSet: false, ownerCodeEnabled: false });
  assert.equal((await savePointsConfig({ cmd, input: { koSettleSecret: 'short' } })).status, 400);
  assert.equal((await savePointsConfig({ cmd, input: { ownerCodeEnabled: 'yes' } })).status, 400);
  assert.equal((await savePointsConfig({ cmd, input: {} })).status, 400);
  const r = await savePointsConfig({ cmd, input: { koSettleSecret: KO } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.config, { koSettleSecretSet: true, ownerCodeEnabled: false });
  assert.equal(JSON.stringify(r.body).includes(KO), false, '鍵の値を応答に出さない');
  assert.equal((await readPointsConfig({ cmd })).koSettleSecret, KO);
  assert.equal((await readPointsConfig({ cmd, env: { KO_SETTLE_SECRET: 'e'.repeat(64) } })).koSettleSecret, 'e'.repeat(64), 'env があればそちら');

  // 台帳の鍵で確定できる（owner-reward-settle と同じ読み方）
  const now = T(12, 2, 10);
  await createPointsLedger({ cmd }).grant({ rid: FREE, points: 3000, reason: 'test', idemKey: 'cfg-grant', nowMs: now });
  const code = (await createPointsLedger({ cmd, randomBytes }).reserveOwnerCode({ rid: FREE, nowMs: now })).code;
  const rawBody = JSON.stringify({ action: 'confirm', code, orderId: 'bt_cfg' });
  const ts = Math.floor(now / 1000);
  const { koSettleSecret } = await readPointsConfig({ cmd });
  const ok = await settleOwnerCode({ cmd, secret: koSettleSecret, rawBody, nowMs: now, headers: { 'X-KO-Timestamp': String(ts), 'X-KO-Signature': signSettle(KO, ts, rawBody) } });
  assert.equal(ok.status, 200);

  // 「KEIBA OWNER で使う」の公開: env が無くても台帳の設定で開く
  const st = async () => (await handlePointsStatus({ cmd, secret: SECRET, nowMs: now, cookieHeader: await freeCookie(FREE, now) })).body.owner.enabled;
  assert.equal(await st(), false);
  await savePointsConfig({ cmd, input: { ownerCodeEnabled: true } });
  assert.equal(await st(), true);
  assert.equal((await cmd(['HGET', POINTS_CONFIG_KEY, 'koSettleSecret'])), KO, '公開を切り替えても鍵は残る');
});
