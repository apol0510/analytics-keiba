/**
 * 入金確認による有料プラン昇格（Airtable Automation 専用）
 *
 * トリガー: Airtable Customers の PaymentConfirmed が checked になったとき
 *
 * 動作:
 *   1. recordId（または email）でレコードを取得
 *   2. 【認可】Airtable 上で PaymentConfirmed が true であることを確認（false なら 403）
 *   3. RequestedPlan / RequestedPlanType から昇格内容を決める（空なら昇格せず管理者へ通知）
 *   4. プラン / PlanType / Status=active / 有効期限（入金確認日 JST + 1年）を一括 PATCH
 *   5. 入金確認メールを送信
 *
 * 設計上の要点:
 * - MK の操作は「PaymentConfirmed にチェックを入れる」1 アクションのみ。
 *   有効期限は入金確認日を基準に自動計算するため、日付の手入力は不要。
 * - 昇格はこの Function だけが行う。bank-transfer-application.js は
 *   申込内容を Requested* に退避するだけで、有料権限を一切付与しない。
 * - 二重メール防止: PATCH に PaymentEmailSent=true を含める。Status pending→active で
 *   発火する既存 Automation (send-payment-confirmation-auto.js) はこのフラグを見て
 *   再送信をスキップするため、メールは常に 1 通になる。
 * - 二重延長防止: PATCH で Requested* をクリアする。再度チェックしても
 *   RequestedPlan が空なので昇格処理は走らない（fail closed）。
 * - 認可: この endpoint は公開 URL なので、Airtable 上の PaymentConfirmed=true を
 *   唯一の権限根拠とする（チェックできるのは Airtable にアクセスできる MK だけ）。
 *   PAYMENT_CONFIRM_SECRET が設定されている場合は x-confirm-secret ヘッダも必須にする。
 *
 * 判定ロジックの単一源: src/lib/payments/bankPaymentFlow.js
 */

import { TRANSACTIONAL_MAIL_SETTINGS } from '../../src/lib/mail/transactionalSettings.js';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
// Airtable API の呼び出し回数を Function 別に数える（月 100,000 回の上限管理 / docs/AIRTABLE_CAPACITY.md）
installAirtableCallMeter({ source: 'confirm-bank-payment' });
import { SUPPORT_EMAIL, ADMIN_EMAIL } from './config/email-config.js';
import { logNotifyFailure, sendWithRetry } from '../../src/lib/billing/adminNotifySend.js';
import { resolveVerifiedSender } from '../../src/lib/payments/senderIdentity.js';
import { customerPlanName, customerPlanTypeLabel } from '../../src/lib/payments/planDisplayName.js';
import { buildConfirmationFields, confirmationEmailView, isLowerThanActivePlan } from '../../src/lib/payments/bankPaymentFlow.js';
import {
  buildPremiumConversionFields, assertOnlyConversionFields, PREMIUM_CONVERSION_TAG,
} from '../../src/lib/payments/premiumConversion.js';
// クーポンの「利用予約 → 使用済み」。入金確認が正常完了した時点でだけ確定させる
import {
  findActiveReservation, findRedeemedReservation, buildReservationRedeemFields,
} from '../../src/lib/premiumPlus/premiumPlusCouponReservation.js';
import {
  listReservationsFor, patchReservation,
} from '../../src/lib/premiumPlus/premiumPlusCouponReservationStore.js';
import { readReopenCoupon } from '../../src/lib/premiumPlus/premiumPlusReopenCoupon.js';
import { recordPlusPurchase } from '../../src/lib/premiumPlus/premiumPlusFunnelServer.js';
import { recordPaymentConfirmation } from '../../src/lib/payments/paymentFunnelServer.js';
import { contractKind } from '../../src/lib/payments/paymentFunnel.js';
import { stopLightSubscriptionAfterUpgrade } from '../../src/lib/billing/paddle/paddleSubscriptionServer.js';
import { PRODUCTION_ORIGIN } from '../../src/lib/billing/cardSales.js';
import { makeRedisCmd } from '../../src/lib/premiumPlus/premiumPlusFunnelServer.js';
import { buildV2ConfirmationFields } from '../../src/lib/payments/promotionV2.js';
import { parseGatesFromEnv, shouldConfirmUseV2 } from '../../src/lib/payments/paymentEmailState.js';
import {
  buildSanrenpukuPlusInitFields,
  SANRENPUKU_PAID_AT_FIELD,
  assertOnlyPlusFields,
  isPlusFieldsEnabled,
} from '../../src/lib/premiumPlus/premiumPlusEligibility.js';

const CUSTOMERS_TABLE = process.env.AIRTABLE_CUSTOMERS_TABLE || 'Customers';

/**
 * 三連複購入時の Plus 初期化ログの目印。ログ検索の入口になるので変えない。
 *
 * ⚠️ この PATCH は best effort（失敗しても昇格は巻き戻さない）。だからこそ
 *    **無言で失敗させない**。三連複の購入日時は `SanrenpukuPaidAt` にしか残らず
 *    （`RequestedAmount` は承認時にクリア、金額は管理者宛メールのみ）、
 *    ここが落ちると購入の裏取りが永久に取れなくなる。
 */
const SANRENPUKU_PLUS_INIT_TAG = '[sanrenpuku-plus-init]';

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, x-confirm-secret',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  };
}

async function sendMail({ apiKey, to, subject, html }) {
  // 送信元は単一源 senderIdentity.js が決める（noreply への fallback 禁止）。
  // 不一致 / 未設定は **SendGrid へ POST する前に fail closed**。理由コードのみを投げる（env の値は含めない）。
  const sender = resolveVerifiedSender(process.env);
  if (!sender.ok) {
    throw new Error(`sender_unverified: ${sender.reason}`);
  }

  const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      mail_settings: TRANSACTIONAL_MAIL_SETTINGS,
      personalizations: [{ to: [{ email: to }] }],
      from: { email: sender.email, name: sender.name },
      reply_to: { email: SUPPORT_EMAIL },
      subject,
      content: [{ type: 'text/html', value: html }]
    })
  });
  if (!response.ok) {
    const errorText = await response.text();
    // rejected = 受け付けられなかったと分かっている（通信エラーなど結果が不明なものには付けない）
    throw Object.assign(new Error(`SendGrid failed: ${response.status} - ${errorText}`), {
      rejected: true, retryable: response.status === 429 || response.status >= 500,
    });
  }
}

/** 運営への知らせ。届いたら true（1 回だけやり直す）。鍵が無い・届かないときは記録して false */
async function alertAdmin({ apiKey, kind, subject, html }) {
  if (!apiKey) { logNotifyFailure('confirm-bank-payment', kind, 'not_configured'); return false; }
  return sendWithRetry(sendMail, { apiKey, to: ADMIN_EMAIL, subject, html }, 'confirm-bank-payment', kind);
}

/**
 * お客様への入金確認メール。'sent' / 'rejected'（届いていないと分かっている）/ 'unknown'（結果が不明）。
 * やり直すのは 429・5xx のときだけ。結果が不明なときは二重に届くおそれがあるので送り直さない
 */
async function sendCustomerMail(msg) {
  for (let i = 0; ; i += 1) {
    try { await sendMail(msg); return 'sent'; } catch (e) {
      console.error('❌ 入金確認メール送信失敗（昇格は完了済み）:', String(e && e.message).slice(0, 60));
      if (e && e.retryable && i === 0) continue;
      // sender_unverified は SendGrid へ渡す前に止めているので、届いていないと分かっている
      return e && (e.rejected || /^sender_unverified/.test(e.message)) ? 'rejected' : 'unknown';
    }
  }
}

function confirmationEmailHtml({ fullName, plan, planType, expiration }) {
  const periodLabel = planType === 'Lifetime' ? '永久アクセス' : `${expiration} まで`;
  return `<!DOCTYPE html>
<html lang="ja"><body style="margin:0;padding:24px;background:#0f172a;font-family:sans-serif;color:#e2e8f0;">
  <div style="max-width:560px;margin:0 auto;background:#1e293b;border-radius:12px;padding:28px;color:#e2e8f0;">
    <h1 style="margin:0 0 16px;font-size:20px;color:#f1f5f9;">ご入金を確認いたしました</h1>
    <p style="line-height:1.7;color:#e2e8f0;">${fullName} 様</p>
    <p style="line-height:1.7;color:#e2e8f0;">
      お振込みの確認が取れましたので、下記のプランでのご利用を開始いただけます。<br>
      いつもご利用いただきありがとうございます。
    </p>
    <table style="width:100%;margin:20px 0;border-collapse:collapse;">
      <tr><td style="padding:8px 0;color:#94a3b8;">プラン</td><td style="padding:8px 0;font-weight:700;color:#e2e8f0;">${customerPlanName(plan, planType)}</td></tr>
      <tr><td style="padding:8px 0;color:#94a3b8;">お支払い区分</td><td style="padding:8px 0;color:#e2e8f0;">${customerPlanTypeLabel(planType)}</td></tr>
      <tr><td style="padding:8px 0;color:#94a3b8;">ご利用期間</td><td style="padding:8px 0;font-weight:700;color:#e2e8f0;">${periodLabel}</td></tr>
    </table>
    <p style="line-height:1.7;color:#e2e8f0;">
      <a href="https://analytics.keiba.link/dashboard/" style="color:#60a5fa;">マイページはこちら</a>
    </p>
    <p style="line-height:1.7;font-size:13px;color:#94a3b8;margin-top:24px;">
      ご不明な点は <a href="mailto:${SUPPORT_EMAIL}" style="color:#60a5fa;">${SUPPORT_EMAIL}</a> までお問い合わせください。
    </p>
  </div>
</body></html>`;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return jsonResponse(200, {});
  if (event.httpMethod !== 'POST') return jsonResponse(405, { error: 'Method Not Allowed' });

  const AIRTABLE_API_KEY = process.env.AIRTABLE_API_KEY;
  const AIRTABLE_BASE_ID = process.env.AIRTABLE_BASE_ID;
  const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY;
  const CONFIRM_SECRET = process.env.PAYMENT_CONFIRM_SECRET;

  if (!AIRTABLE_API_KEY || !AIRTABLE_BASE_ID) {
    console.error('❌ Airtable credentials not configured');
    return jsonResponse(500, { error: 'Airtable credentials missing' });
  }

  // 共有シークレットが設定されている場合のみ必須にする（未設定でも PaymentConfirmed 検証は効く）
  if (CONFIRM_SECRET) {
    const provided = event.headers?.['x-confirm-secret'] || event.headers?.['X-Confirm-Secret'];
    if (provided !== CONFIRM_SECRET) {
      console.warn('🚫 [confirm-bank-payment] シークレット不一致');
      return jsonResponse(403, { error: 'Forbidden' });
    }
  }

  let requestData;
  try {
    requestData = JSON.parse(event.body || '{}');
  } catch {
    return jsonResponse(400, { error: 'Invalid JSON body' });
  }

  const { airtableRecordId, email: rawEmail } = requestData;
  const inputEmail = rawEmail ? String(rawEmail).trim().toLowerCase() : '';
  if (!airtableRecordId && !inputEmail) {
    return jsonResponse(400, { error: 'airtableRecordId or email is required' });
  }

  try {
    // ── Step 1: レコード取得 ──────────────────────────────
    let recordId = airtableRecordId;
    let fields = null;

    if (recordId) {
      const url = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${CUSTOMERS_TABLE}/${recordId}`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${AIRTABLE_API_KEY}` } });
      if (!res.ok) {
        console.error('❌ Airtable record fetch failed:', res.status);
        return jsonResponse(404, { error: 'Record not found' });
      }
      fields = (await res.json()).fields || {};
    } else {
      const formula = `LOWER(TRIM({Email})) = '${inputEmail.replace(/'/g, "\\'")}'`;
      const url = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${CUSTOMERS_TABLE}?filterByFormula=${encodeURIComponent(formula)}&maxRecords=1`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${AIRTABLE_API_KEY}` } });
      if (!res.ok) return jsonResponse(404, { error: 'Record not found' });
      const records = (await res.json()).records || [];
      if (records.length === 0) return jsonResponse(404, { error: 'Record not found' });
      recordId = records[0].id;
      fields = records[0].fields || {};
    }

    const email = fields['Email'];
    const fullName = fields['氏名'] || 'お客様';

    // ── Step 2: 認可 — Airtable 上で PaymentConfirmed が true か ────
    if (fields['PaymentConfirmed'] !== true) {
      console.warn(`🚫 [confirm-bank-payment] PaymentConfirmed が false: ${email} / ${recordId}`);
      return jsonResponse(403, { error: 'PaymentConfirmed is not checked', recordId });
    }

    // ── Step 3: 昇格内容を決める（fail closed）──────────────
    // gate が v2（worker が送信できるモード）のときだけ v2 挙動へ切替。
    // 既定（env 未設定）は flow=legacy → useV2=false で従来と完全に同一挙動。
    const useV2 = shouldConfirmUseV2(parseGatesFromEnv(process.env));
    const confirmedAt = new Date();
    const confirmation = useV2
      ? buildV2ConfirmationFields({
          requestedPlan: fields['RequestedPlan'],
          requestedPlanType: fields['RequestedPlanType'],
          confirmedAt,
          recordId,
          current: {
            status: fields['Status'],
            plan: fields['プラン'],
            planType: fields['PlanType'],
            expiration: fields['有効期限'] || fields['ExpiryDate'] || null,
          },
        })
      : buildConfirmationFields({
          requestedPlan: fields['RequestedPlan'],
          requestedPlanType: fields['RequestedPlanType'],
          confirmedAt,
          current: {
            status: fields['Status'],
            plan: fields['プラン'],
            planType: fields['PlanType'],
            expiration: fields['有効期限'] || fields['ExpiryDate'] || null,
          },
        });

    if (!confirmation) {
      // フォーム未経由 / 二重実行 / PlanType 不明 / 有効な上位プラン・買い切りを下げる申込。
      // 推測で昇格させず管理者へ通知する
      const downgrade = isLowerThanActivePlan({
        requestedPlan: fields['RequestedPlan'],
        requestedPlanType: fields['RequestedPlanType'],
        confirmedAt,
        current: {
          status: fields['Status'],
          plan: fields['プラン'],
          planType: fields['PlanType'],
          expiration: fields['有効期限'] || fields['ExpiryDate'] || null,
        },
      });
      const reason = downgrade
        ? `有効な上位プラン（${fields['プラン']} / ${fields['PlanType'] || '-'}）を申込（${fields['RequestedPlan']} / ${fields['RequestedPlanType'] || '-'}）で上書きしないため、昇格を止めました`
        : fields['RequestedPlan']
        ? `RequestedPlanType が不正: ${fields['RequestedPlanType']}`
        : 'RequestedPlan が空（申込フォーム未経由、または既に処理済み）';
      console.warn(`⏸️ [confirm-bank-payment] 昇格スキップ: ${email} / ${reason}`);

      const told = await alertAdmin({
        apiKey: SENDGRID_API_KEY,
        kind: 'promotion_skipped',
        subject: `【要手動対応】入金確認の自動昇格をスキップしました - ${email}`,
        html: `<p>${email}（recordId: ${recordId}）の PaymentConfirmed が押されましたが、自動昇格をスキップしました。</p>
                 <p>理由: ${reason}</p>
                 ${downgrade
                   ? '<p>上位プラン・買い切りはそのままです。お申し込みの内容（返金・別商品への振替など）をご確認ください。</p>'
                   : '<p>Airtable でプラン・PlanType・有効期限・Status を手動で設定してください。</p>'}`
      });
      // 知らせが届いていないのに 200 を返さない（Automation の失敗として見えるように）
      return jsonResponse(told ? 200 : 502, { skipped: true, reason, recordId, adminNotified: told });
    }

    // ── Step 4: 昇格（1 回の PATCH で確定）────────────────
    const patchRes = await fetch(
      `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${CUSTOMERS_TABLE}/${recordId}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${AIRTABLE_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ fields: confirmation.fields, typecast: true })
      }
    );

    if (!patchRes.ok) {
      const errorText = await patchRes.text();
      console.error('❌ Airtable PATCH failed:', errorText);
      // 握りつぶさない。Automation 側で失敗が見えるように 500 を返す
      return jsonResponse(500, { error: 'Airtable update failed', detail: errorText });
    }

    // ── 購入完了の計測（**ここが唯一の確定点**）────────────────
    // Airtable 上の PaymentConfirmed=true を再読込で検証し、昇格 PATCH が成功した後。
    // ⚠️ 画面の成功表示では記録しない。ここだけがサーバー側の確定イベント。
    // 二重計上は orderKey（この確定の識別子）で潰す。Automation の再実行・
    // Webhook 再送で何度呼ばれても 1 回しか数えない。
    // 計測が失敗しても昇格は巻き戻さない（決済成功を最優先で保持する）。
    // ⚠️ **Premium Plus の申込だけ**を数える（2026-09-29〜）。以前は全商品の入金確認を数えていて、
    //    Plus 購入件数に Light / Premium / 三連複が混入していた。商品は申込内容（RequestedPlan）で見る。
    //    判定は recordPlusPurchase 側（isPlusPurchaseProduct）が持つ。Plus 以外は書かない。
    try {
      const purchaseMetric = await recordPlusPurchase({
        recordId,
        env: process.env,
        nowMs: Date.now(),
        productPlan: fields['RequestedPlan'],
        // 確定した内容から作る安定した鍵（同じ確定は同じ鍵になる）。
        // Plus は 1 日 1 鞍の単品なので、対象日があれば対象日で注文を区別する。
        orderKey: [
          recordId,
          'premium-plus',
          fields['SaleTargetDate'] || confirmation.fields['PaidAt'] || '',
        ].join(':'),
      });
      console.log('📊 [confirm-bank-payment] 購入計測:', {
        counted: purchaseMetric.counted, reason: purchaseMetric.reason, source: purchaseMetric.source,
      });
    } catch (metricError) {
      console.error('⚠️ [confirm-bank-payment] 購入計測に失敗（昇格は成功）:', metricError.message);
    }

    // ── 決済ファネル（全プラン）: 入金確認で昇格した件数と、報告からの日数 ──────────
    // 正本 src/lib/payments/paymentFunnel.js。識別子は recordId だけ。
    // プランは申込内容（RequestedPlan・PATCH 前に読んだ値）で数える
    // （三連複の買い切りは プラン 欄を書き換えないため、昇格後の プラン では商品が分からない）。
    // ⚠️ 例外を投げない・700ms で諦める。計測の失敗で昇格を巻き戻さない。
    const paymentFunnelMetric = await recordPaymentConfirmation({
      recordId,
      planName: fields['RequestedPlan'],
      planType: fields['RequestedPlanType'],
      // 月間売上（KAO D-158）: 申込時のサーバー確定値。承認 PATCH でクリアされる前に読んだ値を使う
      amountYen: fields['RequestedAmount'],
      // 新規・再開・更新・プラン変更の区分。`fields` は昇格 PATCH 前に読んだ値（元のプランと期限が残っている）
      kind: contractKind({ requestedPlan: fields['RequestedPlan'], before: fields, nowMs: confirmedAt.getTime() }),
      env: process.env,
      nowMs: Date.now(),
    });
    console.log('📊 [confirm-bank-payment] 決済ファネル（入金確認）:', {
      counted: paymentFunnelMetric.counted, reason: paymentFunnelMetric.reason, lead: paymentFunnelMetric.lead,
    });

    console.log('✅ [confirm-bank-payment] 昇格完了:', {
      email,
      recordId,
      plan: confirmation.fields['プラン'],
      planType: confirmation.fields['PlanType'],
      expiration: confirmation.expiration
    });

    // ── Step 4.4: Light → Premium 転換履歴（best effort・2026-09-28 MK 確定）──────────
    // 昇格 PATCH が成功した**後**に、転換履歴の 2 項目だけを別 PATCH で書く。
    //   - 条件: 昇格前 Light → 昇格後 Premium、かつ PremiumConvertedAt が空（最初の転換だけ・冪等）
    //   - `fields` は昇格 PATCH **前**に読んだ値（元のプランが残っている）
    // ⚠️ ここが失敗しても昇格・メールを巻き戻さない（決済成功を最優先で保持する）。無言では失敗させない。
    let conversionOutcome = 'not_applicable';
    try {
      const conversion = buildPremiumConversionFields({
        previousFields: fields, confirmationFields: confirmation.fields, confirmedAt,
      });
      if (conversion && assertOnlyConversionFields(conversion)) {
        const convRes = await fetch(
          `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${CUSTOMERS_TABLE}/${recordId}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${AIRTABLE_API_KEY}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ fields: conversion, typecast: true })
          }
        );
        conversionOutcome = convRes.ok ? 'recorded' : `failed_http_${convRes.status}`;
      }
    } catch (e) {
      conversionOutcome = 'failed_error';
    }
    if (conversionOutcome !== 'not_applicable') {
      // 識別子（recordId / メール / 氏名）は載せない
      const line = `${PREMIUM_CONVERSION_TAG} ${JSON.stringify({ outcome: conversionOutcome, promotion: 'kept' })}`;
      if (conversionOutcome === 'recorded') console.log(line); else console.warn(line);
    }

    // ── Step 4.45: Light（カード月額）→ Premium（銀行振込）: Light の自動更新を止める（二重のお支払いを防ぐ）──
    // ⚠️ 昇格・メールは巻き戻さない。止められなかったときだけ管理者へ知らせる
    const lightStop = await stopLightSubscriptionAfterUpgrade({
      env: process.env, origin: PRODUCTION_ORIGIN, recordId, before: fields, after: confirmation.fields, redis: makeRedisCmd(process.env),
    });
    if (lightStop.result !== 'not_applicable') console.log(`[light-subscription-stop] ${JSON.stringify(lightStop)}`);
    let adminNotified = true;
    if (lightStop.result === 'failed') {
      adminNotified = await alertAdmin({
        apiKey: SENDGRID_API_KEY, kind: 'light_stop_failed',
        subject: '【要手動対応】Light の自動更新を止められませんでした',
        html: `<p>recordId: ${recordId} は銀行振込で Premium になりましたが、Light（カード月額）の自動更新が残っています。Paddle で購読を解約してください。</p><p>理由: ${lightStop.code}</p>`,
      });
    }

    // ── Step 4.5: Premium Plus 販売資格の初期化（三連複購入時のみ・best effort）──
    // 三連複の昇格が成功した**後**に、Plus 専用フィールドだけを別 PATCH で書く。
    //   - SanrenpukuPaidAt … Plus 段階公開の anchor（既に値があれば書き換えない）
    //   - PremiumPlusEligibility='review' … 新規候補は必ず管理者確認待ち。自動 eligible にしない
    //     （管理者が設定済みの eligible / blocked は上書きしない）
    // ⚠️ ここが失敗しても昇格・メールを巻き戻さない（決済成功を最優先で保持する）。
    //    フィールド未作成の本番で 422 を出さないよう PREMIUM_PLUS_FIELDS_READY で gate する。
    const isSanrenpukuPromotion = confirmation.fields['LifetimeSanrenpuku'] === true;
    // 結果を必ず 1 つ確定させる。**この PATCH は best effort なので、
    // 失敗しても昇格は巻き戻さない。ただし「無言で失敗」させない**（2026-08-08）。
    // 三連複の購入日時は SanrenpukuPaidAt にしか残らず（RequestedAmount は承認時にクリア、
    // 金額は管理者宛メールのみ）、ここが落ちると購入の裏取りが永久に取れなくなる。
    let plusInitOutcome = null;
    let plusPaidAtRecorded = false;
    // ⚠️ 条件式はこの形のまま（既存 guard が `isSanrenpukuPromotion && isPlusFieldsEnabled(...)` を固定している）
    if (isSanrenpukuPromotion && isPlusFieldsEnabled(process.env)) {
      try {
        const plusInit = buildSanrenpukuPlusInitFields({ fields, confirmedAt });
        if (!plusInit || !assertOnlyPlusFields(plusInit.fields)) {
          // 既に SanrenpukuPaidAt / eligibility があり、書くものが無い（冪等）
          plusInitOutcome = 'nothing_to_write';
        } else {
          const willRecordPaidAt = Object.prototype.hasOwnProperty.call(
            plusInit.fields, SANRENPUKU_PAID_AT_FIELD
          );
          const plusRes = await fetch(
            `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${CUSTOMERS_TABLE}/${recordId}`,
            {
              method: 'PATCH',
              headers: {
                Authorization: `Bearer ${AIRTABLE_API_KEY}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ fields: plusInit.fields, typecast: true })
            }
          );
          if (plusRes.ok) {
            plusInitOutcome = 'recorded';
            plusPaidAtRecorded = willRecordPaidAt;
          } else {
            plusInitOutcome = `failed_http_${plusRes.status}`;
          }
        }
      } catch (e) {
        plusInitOutcome = 'failed_error';
      }
    } else if (isSanrenpukuPromotion) {
      // 三連複昇格だが env gate が閉じている（未作成フィールドへ PATCH しない）
      plusInitOutcome = 'gate_closed';
    }
    if (isSanrenpukuPromotion) {
      // 構造化ログ。**識別子を一切載せない**（secret / PII / recordId / メール / 氏名すべて）。
      // 観測に必要なのは「どういう結果になったか」だけで、誰かの特定は不要。
      // ⚠️ 個別の追跡が要るときは**応答**（`sanrenpukuPlusInit` / `sanrenpukuPaidAtRecorded`）を見る。
      //    応答は Airtable Automation にしか渡らず、recordId も同じ応答に含まれている。
      const ok = plusInitOutcome === 'recorded' || plusInitOutcome === 'nothing_to_write';
      const line = `${SANRENPUKU_PLUS_INIT_TAG} ${JSON.stringify({
        outcome: plusInitOutcome,
        sanrenpukuPaidAtRecorded: plusPaidAtRecorded,
        promotion: 'kept', // 昇格は常に保持する（この PATCH の失敗で巻き戻さない）
      })}`;
      if (ok) console.log(line); else console.warn(line);
    }

    // ── Step 4.6: クーポンを使用済みにする（best effort）──────────────
    // ⚠️ **ここが無かったため、入金確認してもクーポンが「所持中」のまま残っていた**
    //    （2026-08-23 修正）。予約は振込完了報告の時点で作られている。
    //
    //   - 予約が無ければ何もしない（クーポンを使っていない通常の申込）
    //   - 期限判定は**報告受理時**で固定。MK の確認が期限をまたいでも失効させない
    //     （判定は `buildReservationRedeemFields` が台帳から再現する）
    //   - 失敗しても昇格・メールは巻き戻さない。ただし**無言で失敗させない**
    //   - **クーポンを取得していない会員では台帳を読みに行かない**。
    //     入金確認は全プランの決済経路なので、無関係な会員にまで新しい失敗要因を足さない
    //     （保有は Customers の 3 列が正本。既に取得済みの fields から判定できる）
    // クーポンを取得している会員だけを対象にする（他は台帳を読みにも行かない）
    const holdsCoupon = readReopenCoupon(fields).claimed === true;
    let couponRedeemOutcome = null;
    if (holdsCoupon) try {
      const ledger = await listReservationsFor({ env: process.env, customerRecordId: recordId });
      if (!ledger.available) {
        // 「読めなかった」を「予約なし」に丸めない
        couponRedeemOutcome = `ledger_unavailable:${ledger.reason}`;
      } else {
        const active = findActiveReservation({
          records: ledger.records, customerRecordId: recordId,
        });
        if (!active) {
          // ⚠️ 「予約が無い」と「もう使い終わっている」を取り違えない。
          //    入金確認は再実行されるので、2 回目以降はここに来る。
          couponRedeemOutcome = findRedeemedReservation({
            records: ledger.records, customerRecordId: recordId,
          }) ? 'skipped:already_redeemed' : 'no_reservation';
        } else {
          const built = buildReservationRedeemFields({ record: active, nowMs: Date.now() });
          if (built.skipped) {
            couponRedeemOutcome = `skipped:${built.skipped}`;
          } else {
            const patched = await patchReservation({
              env: process.env, recordId: active.id, fields: built.fields,
            });
            couponRedeemOutcome = patched.outcome;
          }
        }
      }
    } catch (redeemError) {
      couponRedeemOutcome = 'failed_error';
    }
    if (couponRedeemOutcome && couponRedeemOutcome !== 'no_reservation') {
      // ⚠️ 識別子を載せない。結果だけを残す（recordId は応答に含まれる）
      const line = `🎟 [confirm-bank-payment] クーポン使用済み: ${JSON.stringify({
        outcome: couponRedeemOutcome,
        promotion: 'kept',
      })}`;
      if (couponRedeemOutcome === 'redeemed') console.log(line); else console.warn(line);
    }

    // ── Step 5: 入金確認メール ────────────────────────────
    // v2 では confirm は送信しない。pending を作り、送信 worker に委譲する
    // （PaymentEmailStatus='pending' は Step 4 の PATCH で既に書かれている）。
    let confirmationEmail = 'queued';
    if (useV2) {
      console.log('📮 [confirm-bank-payment] v2: pending 生成。送信は worker が担当', { recordId });
    } else if (SENDGRID_API_KEY && email) {
      confirmationEmail = await sendCustomerMail({
        apiKey: SENDGRID_API_KEY,
        to: email,
        subject: '【KEIBA Analytics】ご入金を確認いたしました',
        // 三連複の買い切りは プラン / PlanType / 有効期限 を書かないので、商品名と「永久アクセス」を出す
        html: confirmationEmailHtml({
          fullName,
          ...confirmationEmailView(confirmation),
        })
      });
    } else {
      confirmationEmail = 'rejected';
      console.warn('⚠️ SENDGRID_API_KEY 未設定 or email 空。メール送信をスキップ');
    }

    // メールの失敗で昇格は巻き戻さない。届いていないことを記録し、運営へ知らせる
    if (confirmationEmail === 'rejected' || confirmationEmail === 'unknown') {
      let flag = 'kept';
      // 届いていないと分かっているときだけ PaymentEmailSent を外す（送っていないのに「送信済み」を残さない）
      if (confirmationEmail === 'rejected' && confirmation.fields['PaymentEmailSent'] === true) {
        const res = await fetch(
          `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${CUSTOMERS_TABLE}/${recordId}`,
          {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${AIRTABLE_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: { PaymentEmailSent: false } }),
          },
        ).catch(() => null);
        flag = res && res.ok ? 'cleared' : 'clear_failed';
      }
      const told = await alertAdmin({
        apiKey: SENDGRID_API_KEY,
        kind: 'confirmation_email_failed',
        subject: '【要手動対応】入金確認メールをお客様へ送れませんでした',
        html: `<p>recordId: ${recordId} の入金確認（有料プランへの変更）は完了していますが、お客様への確認メールが${
          confirmationEmail === 'rejected' ? '送れていません。お客様へご連絡ください。' : '届いたか分かりません。SendGrid の送信履歴で確かめ、届いていなければご連絡ください。'}</p><p>PaymentEmailSent: ${flag}</p>`,
      });
      adminNotified = adminNotified && told;
    }

    // 昇格は完了している。運営への知らせが必要なのに届かなかったときだけ 502（Automation の失敗として見えるように。
    // もう一度動いても Requested* は空なので、二重の昇格・二重のメールにはならない）
    return jsonResponse(adminNotified ? 200 : 502, {
      success: adminNotified,
      promoted: true,
      confirmationEmail,
      recordId,
      plan: confirmation.fields['プラン'],
      planType: confirmation.fields['PlanType'],
      expiration: confirmation.expiration,
      // 三連複購入のときだけ、購入日時の記録結果を返す（Automation / 運用者が失敗に気づけるように）。
      // ⚠️ ここが 'recorded' 以外でも昇格は成立している（決済成功を最優先で保持する設計）。
      ...(isSanrenpukuPromotion ? {
        sanrenpukuPlusInit: plusInitOutcome,
        sanrenpukuPaidAtRecorded: plusPaidAtRecorded,
      } : {}),
      // クーポンを使った申込のときだけ、使用済みにできたかを返す。
      // ⚠️ ここが 'redeemed' 以外でも昇格は成立している（決済成功を最優先で保持する設計）。
      ...(couponRedeemOutcome && couponRedeemOutcome !== 'no_reservation'
        ? { couponRedeem: couponRedeemOutcome } : {}),
    });
  } catch (error) {
    console.error('❌ [confirm-bank-payment] error:', error);
    return jsonResponse(500, { error: error.message });
  }
};
