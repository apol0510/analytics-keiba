#!/usr/bin/env node
/**
 * revenueMonthly.mjs — 月間売上の measurement（KAO D-158・`kao.revenue-month/v1`）を作る（read-only）
 *
 * 目的: AK の月間売上 100 万円以上を「継続して」達成しているかを毎月測る。
 *       KAO が `docs/measurements/revenue-YYYY-MM-01.json` を読み、MK report の「事業成果」節に出す
 *       （契約: keiba-agent-orchestrator `docs/business-kpi.md`）。
 *
 * 売上の出所（決済手段ごと・合算して net を出す。月の境界は JST）:
 *   1. bank_transfer（必須）: 入金確認（confirm-bank-payment）で決済ファネルに記録した金額の合計
 *      （admin-payment-funnel `revenueMonth`・読み取り専用の鍵 PAYMENT_FUNNEL_READ_SECRET）。
 *      取得失敗は exit 1 で何も書かない（fail-closed・「0 円」として書かない）。
 *   2. stripe（任意）: Stripe の charges / refunds の一覧（GET のみ・制限付き鍵 STRIPE_READ_KEY）。
 *      gross = 成功した charge の amount_captured、refunds = 成功 / 保留中の refund の amount。
 *   3. paypal（任意）: PayPal Transaction Search（GET /v1/reporting/transactions のみ・PAYPAL_READ_CLIENT_ID / PAYPAL_READ_CLIENT_SECRET）。
 *      gross = 完了した入金（T00xx・正の金額）、refunds = 返金・取消（T11xx・負の金額）。
 *   4. paddle（任意・2026-11-02〜 新規の月額・年額）: Paddle Billing の取引一覧（GET /transactions・GET /adjustments のみ・
 *      読み取り専用の鍵 PADDLE_READ_KEY＝transaction.read / adjustment.read）。
 *      gross = この月（JST）に請求された completed / paid の取引の grand_total、refunds = この月に作られた承認済み refund の total。
 *      同じ Paddle で売る KL・HIBI（checkout.tirol.link・custom_data.svc 付き・2026-11-24〜）の取引とその返金は AK の売上に数えない。
 *   任意の手段は、鍵が無い・取得に失敗した場合 **0 円として数えず**「未計上」と data_quality に明記する
 *   （KAO では「一部推定値」と表示される）。
 *
 * 5. subscriptions（任意）: 月額継続課金の 4 指標（新規月額契約数・継続率・解約率・MRR）を同じ鍵で数える（scripts/subscriptionMetrics.mjs・
 *    定義は docs/decisions.md 2026-11-24）。売上の合計・判定・data_quality には影響しない（失敗は subscriptions 側に書く）。
 *
 * 6. bank_contracts・contracts_daily: 銀行振込の入金を 新規・再開・更新・プラン変更・単品 に分けた件数と、日別の 報告・入金・新規有料
 *    （振込＋カード）の件数。公開の料金ページは銀行振込だけなので、subscriptions（カードの定期課金だけ）では新規の契約が数えられない。
 *    区分は入金確認の時に paymentFunnel.contractKind が記録する。集計値だけ。
 *
 * 🔴 read-only。決済会社へ書き込まない（課金・返金・購読変更・顧客連絡をしない）。PayPal の OAuth は token 取得のみ。
 * 🔴 集計値だけを出す（顧客・メール・charge / 取引 ID・明細を出さない）。例外文に鍵を含めない。
 * ⚠️ 当月（JST）を指定したときは月途中の速報値として `partial: true`・`period_end` を付け、data_quality に明記する
 *    （速報値は達成・連続月数に数えない）。
 *
 * 使い方:
 *   PAYMENT_FUNNEL_READ_SECRET=… [STRIPE_READ_KEY=…] [PAYPAL_READ_CLIENT_ID=… PAYPAL_READ_CLIENT_SECRET=…] \
 *     node scripts/revenueMonthly.mjs --month 2026-10 [--out ../docs/measurements/revenue-2026-10-01.json]
 *   --summary: 集計値の 1 行 JSON だけを出す（file を書かない・dry-run 用）
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildSubscriptionMetrics } from './subscriptionMetrics.mjs';
import { closedPaddleMonth, isPaddleClosed } from './paddleClosedAccount.mjs';

export const SCHEMA = 'kao.revenue-month/v1';
export const TARGET_JPY = 1_000_000;
export const REPO = 'analytics-keiba';
const JST_OFFSET_MS = 9 * 3600 * 1000;
const STRIPE_API = 'https://api.stripe.com/v1';
const PAYPAL_API = 'https://api-m.paypal.com';
const PADDLE_API = 'https://api.paddle.com';
const MAX_PAGES = 200;

export class RevenueError extends Error {}

const MONTH_RE = /^(20\d{2})-(0[1-9]|1[0-2])$/;

export function previousMonthJst(nowMs = Date.now()) {
  const d = new Date(nowMs + JST_OFFSET_MS);
  const y = d.getUTCMonth() === 0 ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
  const m = d.getUTCMonth() === 0 ? 12 : d.getUTCMonth();
  return `${y}-${String(m).padStart(2, '0')}`;
}

/** 'YYYY-MM' → JST の月初〜翌月初（ms）。 */
export function monthRangeJst(month) {
  const m = MONTH_RE.exec(String(month));
  if (!m) throw new RevenueError(`month must be YYYY-MM: ${month}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return {
    startMs: Date.UTC(y, mo - 1, 1) - JST_OFFSET_MS,
    endMs: Date.UTC(mo === 12 ? y + 1 : y, mo === 12 ? 0 : mo, 1) - JST_OFFSET_MS,
  };
}

/** 対象月の期間（当月なら now まで＝速報値）。未来の月は拒否。 */
export function measurementPeriod(month, nowMs = Date.now()) {
  const { startMs, endMs } = monthRangeJst(month);
  if (startMs > nowMs) throw new RevenueError(`month is in the future: ${month}`);
  const partial = nowMs < endMs;
  const untilMs = partial ? nowMs : endMs;
  const periodEnd = new Date((partial ? nowMs : endMs - 1) + JST_OFFSET_MS).toISOString().slice(0, 10);
  return { startMs, untilMs, partial, periodEnd };
}

// ---------------------------------------------------------------- bank_transfer（決済ファネル）

export async function fetchRevenueMonth({ siteUrl, secret, month, fetchImpl = fetch }) {
  if (!secret || !String(secret).trim()) throw new RevenueError('PAYMENT_FUNNEL_READ_SECRET is not set');
  const res = await fetchImpl(new URL('/.netlify/functions/admin-payment-funnel', siteUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-funnel-read-secret': secret },
    body: JSON.stringify({ action: 'revenueMonth', month }),
  });
  if (!res.ok) throw new RevenueError(`revenueMonth failed: HTTP ${res.status}`);
  const body = await res.json();
  for (const k of ['confirmedCount', 'pricedCount', 'confirmedYen']) {
    if (!Number.isInteger(body?.[k]) || body[k] < 0) throw new RevenueError(`revenueMonth: unexpected response (${k})`);
  }
  if (body.month !== month) throw new RevenueError('revenueMonth: month mismatch');
  return body;
}

// ---------------------------------------------------------------- stripe（GET のみ）

export async function stripeListAll(path, params, { key, fetchImpl = fetch }) {
  const out = [];
  let startingAfter;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const q = new URLSearchParams({ ...params, limit: '100' });
    if (startingAfter) q.set('starting_after', startingAfter);
    const res = await fetchImpl(`${STRIPE_API}/${path}?${q}`, { method: 'GET', headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new RevenueError(`stripe ${path}: HTTP ${res.status}`);
    const body = await res.json();
    if (!body || !Array.isArray(body.data)) throw new RevenueError(`stripe ${path}: unexpected response`);
    out.push(...body.data);
    if (!body.has_more || body.data.length === 0) return out;
    startingAfter = body.data[body.data.length - 1].id;
  }
  throw new RevenueError(`stripe ${path}: too many pages`);
}

/** charge / refund の一覧 → 集計値（JPY 以外があれば fail-closed）。 */
export function summarizeStripe(charges, refunds) {
  let gross = 0;
  let payments = 0;
  for (const c of charges) {
    if (c?.status !== 'succeeded' || !c.paid) continue;
    if (String(c.currency).toLowerCase() !== 'jpy') throw new RevenueError('stripe: non-JPY charge found');
    gross += Number(c.amount_captured ?? c.amount ?? 0);
    payments += 1;
  }
  let refunded = 0;
  for (const r of refunds) {
    if (r?.status !== 'succeeded' && r?.status !== 'pending') continue;
    if (String(r.currency).toLowerCase() !== 'jpy') throw new RevenueError('stripe: non-JPY refund found');
    refunded += Number(r.amount ?? 0);
  }
  return { gross, refunds: refunded, payments };
}

export async function fetchStripeMonth({ key, period, fetchImpl = fetch }) {
  const params = { 'created[gte]': String(Math.floor(period.startMs / 1000)), 'created[lt]': String(Math.floor(period.untilMs / 1000)) };
  const charges = await stripeListAll('charges', params, { key, fetchImpl });
  const refunds = await stripeListAll('refunds', params, { key, fetchImpl });
  return summarizeStripe(charges, refunds);
}

// ---------------------------------------------------------------- paypal（token 取得と GET のみ）

const ppTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Transaction Search の transaction_details → 集計値（JPY 以外は fail-closed）。 */
export function summarizePaypal(details) {
  let gross = 0;
  let refunded = 0;
  let payments = 0;
  for (const d of details) {
    const t = d?.transaction_info || {};
    if (t.transaction_status !== 'S') continue;
    const code = String(t.transaction_event_code || '');
    const amt = t.transaction_amount || {};
    const value = Number(amt.value);
    if (!Number.isFinite(value) || value === 0) continue;
    if (String(amt.currency_code).toUpperCase() !== 'JPY') throw new RevenueError('paypal: non-JPY transaction found');
    if (/^T00\d\d$/.test(code) && value > 0) { gross += Math.round(value); payments += 1; }
    else if (/^T11\d\d$/.test(code) && value < 0) { refunded += Math.round(-value); }
  }
  return { gross, refunds: refunded, payments };
}

export async function fetchPaypalMonth({ clientId, clientSecret, period, fetchImpl = fetch, apiBase = PAYPAL_API }) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const tok = await fetchImpl(`${apiBase}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!tok.ok) throw new RevenueError(`paypal token: HTTP ${tok.status}`);
  const access = (await tok.json())?.access_token;
  if (!access) throw new RevenueError('paypal token: unexpected response');
  const details = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const q = new URLSearchParams({
      start_date: ppTime(period.startMs), end_date: ppTime(period.untilMs - 1000),
      fields: 'transaction_info', page_size: '500', page: String(page),
    });
    const res = await fetchImpl(`${apiBase}/v1/reporting/transactions?${q}`, { method: 'GET', headers: { Authorization: `Bearer ${access}` } });
    if (!res.ok) throw new RevenueError(`paypal transactions: HTTP ${res.status}`);
    const body = await res.json();
    // 該当 0 件のとき PayPal は transaction_details を省く。total_items が 0 と明示された場合だけ 0 件として扱う
    if (body && body.transaction_details === undefined && body.total_items === 0) return summarizePaypal(details);
    if (!body || !Array.isArray(body.transaction_details)) {
      // 値は出さず、形の診断に必要なキー名と件数だけを残す
      const keys = body && typeof body === 'object' ? Object.keys(body).sort().join(',') : typeof body;
      throw new RevenueError(`paypal transactions: unexpected response (keys=${keys}; total_items=${body?.total_items ?? 'n/a'})`);
    }
    details.push(...body.transaction_details);
    const totalPages = Number(body.total_pages) || 1;
    if (page >= totalPages) return summarizePaypal(details);
  }
  throw new RevenueError('paypal transactions: too many pages');
}

// ---------------------------------------------------------------- paddle（GET のみ）

/** KL・HIBI（checkout.tirol.link の servicePaddle）の取引は custom_data.svc を持つ。AK の取引は持たない（ak_sub / ak_record）。 */
export function isOtherServicePaddle(t) {
  const cd = t?.custom_data;
  return Boolean(cd && typeof cd === 'object' && String(cd.svc ?? '').trim() !== '');
}

/** 当月の返金のうち、対象取引が当月の取引一覧に無いものの取引 ID（KL・HIBI かを引くため）。 */
export function refundTransactionIdsToLookup({ transactions = [], adjustments = [], period }) {
  const known = new Set(transactions.map((t) => String(t?.id ?? '')));
  const ids = new Set();
  for (const a of adjustments) {
    if (String(a?.action || '') !== 'refund' || String(a?.status || '') !== 'approved') continue;
    const t = Date.parse(String(a.created_at || ''));
    if (!(Number.isFinite(t) && t >= period.startMs && t < period.untilMs)) continue;
    const id = String(a.transaction_id ?? '').trim();
    if (id && !known.has(id)) ids.add(id);
  }
  return [...ids];
}

/**
 * 取引・返金の一覧 → 集計値（JPY 以外は fail-closed）。取引は billed_at、返金は created_at が期間内のものだけ。
 * KL・HIBI の取引（custom_data.svc）と、その取引への返金は数えない。返金の対象取引が当月の一覧に無いとき
 * （前月以前の請求への返金）は refundedTransactions（GET /transactions?id=… で引いたもの）で判定する。
 */
export function summarizePaddle({ transactions = [], adjustments = [], period, refundedTransactions = [] }) {
  const inPeriod = (iso) => {
    const t = Date.parse(String(iso || ''));
    return Number.isFinite(t) && t >= period.startMs && t < period.untilMs;
  };
  const otherService = new Set([...transactions, ...refundedTransactions].filter(isOtherServicePaddle).map((t) => String(t.id)));
  let gross = 0;
  let refunded = 0;
  let payments = 0;
  for (const t of transactions) {
    if (!['completed', 'paid'].includes(String(t?.status || '')) || !inPeriod(t.billed_at)) continue;
    if (isOtherServicePaddle(t)) continue;
    if (String(t.currency_code || '').toUpperCase() !== 'JPY') throw new RevenueError('paddle: non-JPY transaction found');
    const v = Number(t?.details?.totals?.grand_total);
    if (!Number.isFinite(v) || v <= 0) continue;
    gross += Math.round(v);
    payments += 1;
  }
  for (const a of adjustments) {
    if (String(a?.action || '') !== 'refund' || String(a?.status || '') !== 'approved' || !inPeriod(a.created_at)) continue;
    if (otherService.has(String(a.transaction_id ?? ''))) continue;
    if (String(a.currency_code || '').toUpperCase() !== 'JPY') throw new RevenueError('paddle: non-JPY adjustment found');
    const v = Number(a?.totals?.total);
    if (Number.isFinite(v) && v > 0) refunded += Math.round(v);
  }
  return { gross, refunds: refunded, payments };
}

export async function paddleList({ key, url, fetchImpl, label }) {
  const out = [];
  let next = url;
  for (let page = 1; page <= MAX_PAGES && next; page += 1) {
    const res = await fetchImpl(next, { method: 'GET', headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new RevenueError(`paddle ${label}: HTTP ${res.status}`);
    const body = await res.json();
    if (!body || !Array.isArray(body.data)) throw new RevenueError(`paddle ${label}: unexpected response`);
    out.push(...body.data);
    next = body.meta?.pagination?.has_more ? body.meta.pagination.next : null;
  }
  if (next) throw new RevenueError(`paddle ${label}: too many pages`);
  return out;
}

export async function fetchPaddleMonth({ key, period, fetchImpl = fetch, apiBase = PADDLE_API }) {
  const iso = (ms) => new Date(ms).toISOString();
  const tq = new URLSearchParams({ status: 'completed,paid', 'billed_at[GTE]': iso(period.startMs), 'billed_at[LT]': iso(period.untilMs), per_page: '200' });
  const transactions = await paddleList({ key, url: `${apiBase}/transactions?${tq}`, fetchImpl, label: 'transactions' });
  const aq = new URLSearchParams({ action: 'refund', status: 'approved', per_page: '200' });
  const adjustments = await paddleList({ key, url: `${apiBase}/adjustments?${aq}`, fetchImpl, label: 'adjustments' });
  const lookup = refundTransactionIdsToLookup({ transactions, adjustments, period });
  const refundedTransactions = [];
  for (let i = 0; i < lookup.length; i += 50) {
    const rq = new URLSearchParams({ id: lookup.slice(i, i + 50).join(','), per_page: '200' });
    refundedTransactions.push(...(await paddleList({ key, url: `${apiBase}/transactions?${rq}`, fetchImpl, label: 'refunded transactions' })));
  }
  return summarizePaddle({ transactions, adjustments, period, refundedTransactions });
}

// ---------------------------------------------------------------- 文書

export function sustainedMonths(month, netJpy, previous) {
  if (netJpy < TARGET_JPY) return 0;
  let streak = 1;
  let cursor = month;
  for (;;) {
    const [y, m] = cursor.split('-').map(Number);
    cursor = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const prev = previous.get(cursor);
    if (prev === undefined || !(prev >= TARGET_JPY)) return streak;
    streak += 1;
  }
}

export function readPrevious(dir) {
  const out = new Map();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (!/^revenue-20\d{2}-\d{2}-01\.json$/.test(name)) continue;
    try {
      const doc = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      // 速報値（月途中）は連続月数に数えない
      if (doc.schema === SCHEMA && typeof doc.month === 'string' && typeof doc.net_jpy === 'number' && doc.partial !== true) out.set(doc.month, doc.net_jpy);
    } catch { /* 壊れた file は連続月数に数えない */ }
  }
  return out;
}

/**
 * 区分の記録（2026-12-16〜）より前の入金確認のうち、会員の記録で区分を確かめたもの（日付|プラン → 区分）。
 * その日のそのプランに区分の無い入金があるときだけ使う。
 */
export const CONFIRMED_KIND_BEFORE_RECORDING = Object.freeze({
  '2026-12-11|light': 'renewed', // Light 月額の継続の入金（1 件）
});

const CONTRACT_KIND_KEYS = ['new', 'reactivated', 'renewed', 'plan_changed', 'addon'];

/**
 * 決済ファネルの日別（summary.days）とカードの新しい契約（subscriptions.new_by_day）→ 振込の区分別の件数と日別の表。
 * 本番の API が日別を返さない間は null（0 件として書かない）。
 */
export function buildContracts({ summary, subscriptions = null }) {
  if (!Array.isArray(summary?.days)) return null;
  const totals = Object.fromEntries(CONTRACT_KIND_KEYS.map((k) => [k, 0]));
  const newByPlan = {};
  let reported = 0;
  let confirmed = 0;
  let unclassified = 0;
  const rows = new Map();
  const row = (day) => {
    if (!rows.has(day)) rows.set(day, { day, bank_reported: 0, bank_confirmed: 0, bank_new: 0, bank_unclassified: 0, card_new: 0 });
    return rows.get(day);
  };
  for (const d of summary.days) {
    const r = row(d.day);
    r.bank_reported += d.received;
    r.bank_confirmed += d.confirmed;
    reported += d.received;
    confirmed += d.confirmed;
    const kinds = { ...d.kinds };
    const known = () => Object.values(kinds).reduce((a, b) => a + b, 0);
    for (const [key, kind] of Object.entries(CONFIRMED_KIND_BEFORE_RECORDING)) {
      const [day, plan] = key.split('|');
      if (day === d.day && known() < d.confirmed) kinds[`${plan}|${kind}`] = (kinds[`${plan}|${kind}`] || 0) + 1;
    }
    for (const [key, n] of Object.entries(kinds)) {
      const [plan, kind] = key.split('|');
      if (!CONTRACT_KIND_KEYS.includes(kind)) continue;
      totals[kind] += n;
      if (kind === 'new' || kind === 'reactivated') {
        r.bank_new += n;
        newByPlan[plan] = (newByPlan[plan] || 0) + n;
      }
    }
    r.bank_unclassified = Math.max(0, d.confirmed - known());
    unclassified += r.bank_unclassified;
  }
  // 1 社でも未計上なら、カードの新規は日別に出さない（0 件と書かない）
  const providers = Object.values(subscriptions?.by_provider ?? {});
  const cardMeasured = providers.length > 0 && providers.every((p) => p?.measured === true);
  if (cardMeasured) for (const [day, n] of Object.entries(subscriptions.new_by_day ?? {})) row(day).card_new += n;
  return {
    bank_contracts: { reported, confirmed, ...totals, unclassified, confirmed_by_plan: summary.confirmedByPlan ?? {}, new_by_plan: newByPlan },
    contracts_daily: [...rows.values()].sort((a, b) => a.day.localeCompare(b.day)).map((r) => (cardMeasured ? r : { ...r, card_new: null })),
    card_new_measured: cardMeasured,
  };
}

const CHANNEL_LABEL = { stripe: 'Stripe', paypal: 'PayPal', paddle: 'Paddle' };

/**
 * channels.stripe / channels.paypal:
 *   undefined → 鍵なし（未計上）／ { unavailable: reason } → 取得失敗（未計上）／ { gross, refunds, payments } → 計上
 */
export function buildDoc({ month, summary, channels = {}, period, previous = new Map(), nowMs = Date.now() }) {
  const quality = [];
  const unpriced = summary.confirmedCount - summary.pricedCount;
  if (unpriced > 0) quality.push(`銀行振込: 入金確認 ${summary.confirmedCount} 件のうち ${unpriced} 件は金額の記録が無く未計上`);
  const monthStart = month.replace('-', '') + '01';
  if (summary.firstPricedDay === null || summary.firstPricedDay === undefined || summary.firstPricedDay > monthStart) {
    quality.push('銀行振込: 金額の記録はこの月の途中（または未開始）から — 月初からの全額ではない');
  }
  quality.push('銀行振込: 返金は記録が無く差し引いていない');

  const byChannel = {
    bank_transfer: { gross_jpy: summary.confirmedYen, refunds_jpy: 0, net_jpy: summary.confirmedYen, payments: summary.pricedCount },
  };
  let gross = summary.confirmedYen;
  let refunds = 0;
  for (const name of ['stripe', 'paypal', 'paddle']) {
    const c = channels[name];
    if (c === undefined || c === null) {
      byChannel[name] = { measured: false };
      quality.push(`${CHANNEL_LABEL[name]}: 未計上（読取り鍵が未設定）`);
    } else if (c.unavailable) {
      byChannel[name] = { measured: false };
      quality.push(`${CHANNEL_LABEL[name]}: 未計上（取得失敗: ${c.unavailable}）`);
    } else {
      byChannel[name] = { gross_jpy: c.gross, refunds_jpy: c.refunds, net_jpy: c.gross - c.refunds, payments: c.payments };
      gross += c.gross;
      refunds += c.refunds;
      if (c.note) quality.push(c.note);
    }
  }
  const partial = Boolean(period?.partial);
  if (partial) quality.unshift(`月途中の速報値（${period.periodEnd} まで）— 月末の確定値ではない`);
  const net = gross - refunds;
  const doc = {
    schema: SCHEMA,
    repo: REPO,
    month,
    currency: 'JPY',
    generatedAt: new Date(nowMs).toISOString(),
    target_jpy: TARGET_JPY,
    gross_jpy: gross,
    refunds_jpy: refunds,
    net_jpy: net,
    by_channel: byChannel,
    achieved: !partial && net >= TARGET_JPY,
    sustained_months: partial ? 0 : sustainedMonths(month, net, previous),
    data_quality: quality,
    next_tasks: [],
  };
  if (partial) Object.assign(doc, { partial: true, period_end: period.periodEnd });
  return doc;
}

/** 任意の手段を読む。鍵が無ければ undefined、失敗は理由（鍵を含まない短い文）を返す。 */
async function optionalChannel(enabled, fn) {
  if (!enabled) return undefined;
  try {
    return await fn();
  } catch (e) {
    return { unavailable: e instanceof RevenueError ? e.message : 'unexpected' };
  }
}

export async function buildRevenueMonth({ month, env, fetchImpl = fetch, previous = new Map(), nowMs = Date.now() }) {
  const period = measurementPeriod(month, nowMs);
  const summary = await fetchRevenueMonth({
    siteUrl: env.SITE_URL || 'https://analytics.keiba.link/', secret: env.PAYMENT_FUNNEL_READ_SECRET, month, fetchImpl,
  });
  const stripeKey = String(env.STRIPE_READ_KEY || '').trim();
  const ppId = String(env.PAYPAL_READ_CLIENT_ID || '').trim();
  const ppSecret = String(env.PAYPAL_READ_CLIENT_SECRET || '').trim();
  const paddleKey = String(env.PADDLE_READ_KEY || '').trim();
  const channels = {
    stripe: await optionalChannel(Boolean(stripeKey), () => fetchStripeMonth({ key: stripeKey, period, fetchImpl })),
    paypal: await optionalChannel(Boolean(ppId && ppSecret), () => fetchPaypalMonth({ clientId: ppId, clientSecret: ppSecret, period, fetchImpl })),
    paddle: await optionalChannel(Boolean(paddleKey), () => fetchPaddleMonth({ key: paddleKey, period, fetchImpl })),
  };
  // Paddle は 2026-12-23 に閉鎖（API は 404）。読めないときは閉鎖までの確定記録で計上する
  if ((!channels.paddle || channels.paddle.unavailable) && isPaddleClosed(nowMs)) channels.paddle = closedPaddleMonth(period);
  const doc = buildDoc({ month, summary, channels, period, previous, nowMs });
  // 月額継続課金の 4 指標（docs/decisions.md 2026-11-24）。売上の判定・data_quality には影響させない（失敗しても売上は書く）
  try {
    doc.subscriptions = await buildSubscriptionMetrics({ env, period, nowMs, fetchImpl });
  } catch (e) {
    doc.subscriptions = { measured: false, reason: e instanceof RevenueError ? e.message : 'unexpected' };
  }
  const contracts = buildContracts({ summary, subscriptions: doc.subscriptions });
  if (contracts) Object.assign(doc, contracts);
  return doc;
}

/** dry-run 用の 1 行（集計値だけ）。 */
export function summaryLine(doc) {
  const ch = Object.fromEntries(Object.entries(doc.by_channel).map(([k, v]) => [k, v.measured === false ? 'unmeasured' : { net_jpy: v.net_jpy, payments: v.payments }]));
  return { status: 'ok', month: doc.month, partial: Boolean(doc.partial), net_jpy: doc.net_jpy, gross_jpy: doc.gross_jpy, refunds_jpy: doc.refunds_jpy,
    by_channel: ch, data_quality: doc.data_quality, ...(doc.subscriptions ? { subscriptions: doc.subscriptions } : {}),
    ...(doc.bank_contracts ? { bank_contracts: doc.bank_contracts, contracts_daily: doc.contracts_daily } : {}) };
}

async function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const month = arg('--month') ?? previousMonthJst();
  const out = arg('--out');
  const doc = await buildRevenueMonth({ month, env: process.env, previous: out ? readPrevious(dirname(out)) : new Map() });
  if (argv.includes('--summary')) {
    console.log(JSON.stringify(summaryLine(doc)));
    return;
  }
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log(JSON.stringify({ status: 'ok', month, out, partial: Boolean(doc.partial), achieved: doc.achieved }));
  } else {
    process.stdout.write(text);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => {
    // 🔴 例外文に鍵を含めない（HTTP status と理由だけ）
    console.error(JSON.stringify({ status: 'error', reason: e instanceof RevenueError ? e.message : 'unexpected' }));
    process.exit(1);
  });
}
