/**
 * monthly-create-checkout — お客様向けの「月額で申し込む」共通入口（決済会社を選ばせない）
 *
 * POST { plan: 'premium'|'premium-jra'|'premium-nankan'|'premium-annual'|'premium-annual-light', email?, offer? }
 *   offer: 特別価格の限定ページ（/pricing/special/）だけが付ける受付中のキャンペーン ID（無ければ通常価格）
 *   → 200 { url, subscription, provider, price? }（未ログインの申込は戻り先の確認用 Cookie ak_pp_return も付ける・subscriptionReturnToken.js）
 *   ログイン中（ak_session）はその会員。未ログイン（無料会員・初めての方）は入力メールの会員に固定する
 *   （2026-10-21: 無料会員はセッションを持たないため、ログイン必須では申し込めなかった。旧 Stripe 月額と同じ受付に戻す）
 *   → 400 invalid_plan / email_required / invalid_email / 401 login_required（ログイン中のレコードが読めない）
 *   → 403 account_unavailable（ログインできない会員）/ 409 account_conflict（同じメールで複数）/ lifetime_bank_transfer_only
 *   → 409 already_subscribed（PayPal・Stripe の月額が生きている）/ already_premium（買い切り・期間の長い Premium）
 *   → 503 card_sales_not_open / paypal_key_missing / plan_not_configured / redis_missing（受け付けない）
 *   → 502 checkout_failed（**別の決済会社へは自動で作り直さない**）
 * 2026-10-15 MK 決定: 月額は PayPal の定期課金で受け付ける（cardSales.ACTIVE_SUBSCRIPTION_PROVIDER）。
 * 本番の受付は cardSales.SUBSCRIPTION_SALES_OPEN を true にする PR だけで開く。
 * E2E 経路は cardE2E.js（テストモード限定・専用秘密・使い捨てレコードだけ）。
 */
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
installAirtableCallMeter({ source: 'monthly-create-checkout' });
import { corsHeaders, resolveSiteOrigin, readSessionRecordId, isAllowedOrigin } from '../../src/lib/billing/stripeRuntime.js';
import { ACTIVE_SUBSCRIPTION_PROVIDER } from '../../src/lib/billing/cardSales.js';
import { createPaypalSubscription, resolvePaypalSubscriptionMode } from '../../src/lib/billing/paypal/paypalSubscriptionServer.js';
import { e2eCheck } from '../../src/lib/billing/cardE2E.js';
import { makeRedisCmd } from '../../src/lib/premiumPlus/premiumPlusFunnelServer.js';
import { returnCookieFor } from '../../src/lib/billing/paypal/subscriptionReturnToken.js';
import { createPaddleSubscriptionCheckout, resolvePaddleSubscriptionMode } from '../../src/lib/billing/paddle/paddleSubscriptionServer.js';
import { checkoutResponseBody } from '../../src/lib/billing/checkoutResponse.js';

// 2026-11-02 MK 確定: 新規の月額・年額は Paddle へ一本化（ACTIVE_SUBSCRIPTION_PROVIDER を切り替える PR で受付先が変わる）。
// Paddle の subscription は戻り先の確認に使う取引 ID（txn_…）。どちらも受け付けるのは 1 社だけ（自動フォールバックしない）
const CREATORS = Object.freeze({
  paypal: { mode: resolvePaypalSubscriptionMode, create: createPaypalSubscription },
  paddle: { mode: resolvePaddleSubscriptionMode, create: createPaddleSubscriptionCheckout },
});
const json = (statusCode, headers, body) => ({ statusCode, headers, body: JSON.stringify(body) });

/**
 * 本番の入口は exports.handler（受付先は常に cardSales.ACTIVE_SUBSCRIPTION_PROVIDER）。
 * makeHandler は決済会社ごとの経路をテストで個別に確かめるためだけ（本番の handler は引数を取らない＝外から受付先を変えられない）。
 */
const makeHandler = (activeProvider = ACTIVE_SUBSCRIPTION_PROVIDER) => async (event) => {
  const env = process.env;
  const headers = corsHeaders(event.headers);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') return json(405, headers, { error: 'method_not_allowed' });
  const reqOrigin = event.headers?.origin || event.headers?.Origin || '';
  if (reqOrigin && !isAllowedOrigin(reqOrigin, event.headers?.host || event.headers?.Host || '')) return json(403, headers, { error: 'forbidden_origin' });
  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, headers, { error: 'invalid_json' }); }
  const origin = resolveSiteOrigin(event.headers);
  const provider = CREATORS[activeProvider];
  if (!provider) return json(503, headers, { error: 'subscription_provider_unset' });
  // 受け付けない状態（鍵なし・販売前・鍵と環境の不一致）は会員照会より先に止める
  const mode = provider.mode({ env, origin });
  if (!mode.ok) return json(503, headers, { error: mode.reason });
  try {
    let recordId = await readSessionRecordId(event.headers?.cookie || event.headers?.Cookie || '', env);
    let e2e = null;
    if (!recordId && event.headers?.['x-ak-e2e-secret']) {
      e2e = await e2eCheck({ event, env, body, testMode: mode.mode === 'test' });
      recordId = e2e.id;
    }
    // Sandbox E2E の切り分け用に、テストモードのときだけ通らなかった段階を返す（本番では返さない）
    if (!recordId && e2e && mode.mode === 'test') return json(401, headers, { error: 'login_required', e2e: e2e.reason });
    // セッションがあればメールは使わない（入力値で会員を差し替えない）
    const email = recordId ? '' : String(body.email || '').slice(0, 254);
    // offer: 限定ページ（/pricing/special/）が付けるキャンペーン ID。受付中の ID と一致したときだけ特別価格を判定する
    const offer = String(body.offer || '').slice(0, 40) || null;
    const r = await provider.create({ env, origin, recordId, email, planId: String(body.plan || ''), entry: 'monthly', offer, redis: makeRedisCmd(env) });
    if (!r.ok) return json(r.status, headers, { error: r.code });
    // 未ログインの申込: 戻り先でこのブラウザだけが状態を確認できる短命の鍵（購読 ID・会員 ID に署名・HttpOnly）。
    // 鍵を出せなくても申込は止めない（戻り先はログインの案内になるだけ）。会員 ID はお客様へ返さない
    const returnCookie = r.guest && !e2e ? returnCookieFor({ env, subscriptionId: r.subscriptionId, recordId: r.recordId }) : null;
    console.log(JSON.stringify({ event: 'monthly_checkout_created', provider: r.provider, plan: String(body.plan || ''), guest: r.guest === true, returnKey: Boolean(returnCookie) }));
    // price（請求される額・特別価格の有無）も返す: 料金ページの「通常価格になります」の案内と GA4 begin_checkout の金額に使う（2026-11-27）
    return json(200, returnCookie ? { ...headers, 'Set-Cookie': returnCookie } : headers, checkoutResponseBody(r));
  } catch (e) {
    console.error(JSON.stringify({ event: 'monthly_checkout_failed', provider: activeProvider, message: String(e?.message || e).slice(0, 120) }));
    return json(502, headers, { error: 'checkout_failed' });
  }
};

exports.handler = makeHandler();
exports.makeHandler = makeHandler;
