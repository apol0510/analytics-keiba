/**
 * 銀行振込完了の報告フォーム処理
 * 振込完了後のユーザーから報告を受け付け、確認メールを送信する。
 * 事前予約・事前申し込みではないため、サーバー側で振込完了日の未来日を拒否する。
 */

import { TRANSACTIONAL_MAIL_SETTINGS } from '../../src/lib/mail/transactionalSettings.js';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
// Airtable API の呼び出し回数を Function 別に数える（月 100,000 回の上限管理 / docs/AIRTABLE_CAPACITY.md）
installAirtableCallMeter({ source: 'bank-transfer-application' });
import { SUPPORT_EMAIL, ADMIN_EMAIL, FROM_EMAIL } from './config/email-config.js';
import { buildApplicationFields } from '../../src/lib/payments/bankPaymentFlow.js';
// 「誰の申込か」の単一源。ログイン中は**セッションのアドレス以外で申し込めない**
import {
  decideApplicationEmail, APPLICATION_EMAIL, APPLICATION_EMAIL_MISMATCH_MESSAGE,
} from '../../src/lib/payments/applicationIdentity.js';
// 申込価格の正本（クーポン適用込み）。**クライアントの言い値を使わない**
import { resolveOrderPricing } from '../../src/lib/premiumPlus/premiumPlusCouponApply.js';
// 全会員向けキャンペーン割引。**価格はサーバーが決める**（クライアントの申告は読まない）
import { resolveCampaignPricing, isCampaignActive } from '../../src/lib/promotions/campaignOffers.js';
import { derivePlanFromProductName, hasOwnSpecialPrice } from '../../src/lib/payments/productName.js';
import { customerProductName } from '../../src/lib/payments/planDisplayName.js';
import { campaignControlStore } from '../../src/lib/promotions/campaignControlStore.js';
import { resolveCampaignAllowed } from '../../src/lib/promotions/campaignControl.js';
import { sendWithRetry } from '../../src/lib/billing/adminNotifySend.js';
import { fromAirtableFields, resolveEntitlements } from '../../src/lib/entitlements/resolveEntitlements.js';
import { resolveDuplicatePurchase } from '../../src/lib/payments/duplicatePurchase.js';
// クーポンの「利用予約」。**振込完了報告が正常受理された時点でだけ**作る
import {
  resolveReservationDecision, buildReservationFields, RESERVATION_REJECT,
  describeCouponLifecycle,
} from '../../src/lib/premiumPlus/premiumPlusCouponReservation.js';
import { describeCouponUsageForMember } from '../../src/lib/premiumPlus/premiumPlusReopenCoupon.js';
import {
  listReservationsFor, createReservation,
} from '../../src/lib/premiumPlus/premiumPlusCouponReservationStore.js';
// 有効期限は「再募集の開始日時 + 14 日」。開始状態はサーバー側の単一源からしか読まない
// （client が期限・開始日時を送ってきても採用しない）。
import { loadReopenStart } from '../../src/lib/premiumPlus/premiumPlusReopenStartStore.js';
import { withReopenStart } from '../../src/lib/premiumPlus/premiumPlusReopenStart.js';
import { checkMemberOnlyPricing } from '../../src/lib/pricing/pricingEligibility.js';
import { decideBankProductAvailability } from '../../src/lib/payments/discontinuedBankProducts.js';
import { resolveOrderSaleDate, buildSaleProductName, isPremiumPlusProductName } from '../../src/lib/premiumPlus/premiumPlusSaleDate.js';
import { shapeRaceCalendar } from '../../src/lib/premiumPlus/premiumPlusRaceCalendar.js';
import { isSaleDateFieldEnabled, SALE_TARGET_DATE_FIELD } from '../../src/lib/payments/bankPaymentFlow.js';
import raceCalendarRaw from '../../src/data/premiumPlusRaceCalendar.json' with { type: 'json' };
import { recordPlusCheckoutStart } from '../../src/lib/premiumPlus/premiumPlusFunnelServer.js';
import { recordPaymentApplication } from '../../src/lib/payments/paymentFunnelServer.js';
import { saveBankPayer } from '../../src/lib/payments/bankPayerRecord.js';
import { makeRedisCmd } from '../../src/lib/premiumPlus/premiumPlusFunnelServer.js';
import { createOrderStore, recordOrderOnApplication } from '../../src/lib/premiumPlus/premiumPlusOrderService.js';
import { isRepeatEligible } from '../../src/lib/premiumPlus/premiumPlusPass.js';
import { normalizeSalePaused, PP_SALE_PAUSE_FIELDS } from '../../src/lib/premiumPlus/premiumPlusRelease.js';
import { resolveUpsellForCustomer } from '../../src/lib/upsell/upsellTarget.js';
// 未ログインの申込で**既存のお客様のレコードを書き換えない**（KAO registry 339e0bd2・2026-11-18）
import {
  APPLICATION_WRITE, decideApplicationWrite, OWNER_ACTION, LOGIN_REQUIRED,
  generateApplicationToken, isWellFormedToken, buildConfirmUrl, escapeHtml,
  buildPendingApplication, describePendingForOwner,
  savePendingApplication, readPendingApplication, takePendingApplication,
  restorePendingApplication, deletePendingApplication,
} from '../../src/lib/payments/guestApplicationConfirm.js';

/**
 * 検証済みセッション（ak_session Cookie）から Customers の Email を引く。
 *
 * ⚠️ **読めないときは空文字を返す**（Cookie 無し / 署名鍵未設定 / 署名不正 / 期限切れ /
 *    Airtable 障害）。呼び出し側は空 = 未ログイン扱いで**申込を通す**こと。
 *    ここを fail closed にすると、障害時に購入導線が全部止まる。
 *    目的はなりすまし防止ではなく**アドレスの取り違え防止**なので、この非対称は意図的。
 *
 * @returns {Promise<string>} 正規化前の Email（無ければ ''）
 */
async function resolveSessionEmail(event) {
  try {
    const KEY = process.env.AIRTABLE_API_KEY;
    const BASE = process.env.AIRTABLE_BASE_ID;
    const secret = process.env.SESSION_SIGNING_SECRET;
    if (!KEY || !BASE || !secret) return '';

    const { checkSigningSecret, readSessionCookie, verifySession } = await import('../../src/lib/auth/index.js');
    if (!checkSigningSecret(secret).ok) return '';

    const token = readSessionCookie(event.headers?.cookie || event.headers?.Cookie || '');
    if (!token) return '';

    const verified = await verifySession({ token, secret, now: Date.now() });
    if (!verified.ok) return '';

    const recordId = String(verified.payload?.sub || '');
    if (!recordId) return '';

    const res = await fetch(
      `https://api.airtable.com/v0/${BASE}/Customers/${encodeURIComponent(recordId)}`,
      { headers: { Authorization: `Bearer ${KEY}` } },
    );
    if (!res.ok) return '';
    const rec = await res.json();
    return String(rec?.fields?.Email || '');
  } catch (e) {
    // 判定できないだけ。申込は止めない。
    console.warn('⚠️ [bank-transfer] セッション解決に失敗（未ログイン扱いで継続）:', String(e && e.message).slice(0, 120));
    return '';
  }
}

exports.handler = async (event, context) => {
  // CORSヘッダー設定
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json'
  };

  // プリフライトリクエスト対応
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  // POSTメソッドのみ許可
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method Not Allowed' })
    };
  }

  try {
    // フォームデータ取得
    const formData = JSON.parse(event.body);

    // 確定画面（/bank-transfer/confirm/）からの操作は別経路
    if (formData && Object.values(OWNER_ACTION).includes(formData.action)) {
      return await handleOwnerAction({ action: formData.action, token: formData.token, headers, event });
    }
    const {
      fullName,
      email: rawEmail,
      transferDate,
      transferTime,
      transferAmount,
      transferName,
      remarks,
      productName,
      // 選択されたクーポン（**id だけ**。割引額・最終価格は受け取らない）
      couponId,
      saleTargetDate,
      funnelSource,
      paymentCompletedConfirm,
      timestamp
    } = formData;

    // 📧 Email 正規化（trim + lowercase）— 検索・登録すべてこの値で行う
    const email = rawEmail ? String(rawEmail).trim().toLowerCase() : '';

    // 必須項目チェック
    if (!fullName || !email || !transferDate || !transferTime || !transferAmount || !transferName) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: '必須項目が入力されていません' })
      };
    }

    // ========================================
    // 申込アドレスの一致チェック（2026-09-01）
    // ログイン中は**セッションのアドレス以外で申し込めない**。
    // 本アドレスとサブアドレスの二重申込で Customers に別レコードができ、
    // 二重付与の一歩手前まで行った事故（八重樫様）への恒久対応。
    // 未ログイン（＝セッションを読めない場合を含む）は従来どおり通す。
    // 判定は単一源 src/lib/payments/applicationIdentity.js。
    // ========================================
    const sessionEmail = await resolveSessionEmail(event);
    const identity = decideApplicationEmail({ sessionEmail, submittedEmail: email });
    if (!identity.ok) {
      console.warn('⚠️ [bank-transfer] ログイン中のアドレスと不一致のため拒否:'
        + ` session=${identity.sessionEmail} submitted=${identity.submittedEmail}`);
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({
          success: false,
          error: APPLICATION_EMAIL_MISMATCH_MESSAGE,
          code: APPLICATION_EMAIL.MISMATCH,
          loginEmail: identity.sessionEmail,
        })
      };
    }
    // 検証済みセッションのアドレスと申込アドレスが一致したときだけ「本人」。
    // 未ログイン（セッションを読めない場合を含む）は、既存のお客様のレコードを**書き換えない**。
    const authenticated = identity.reason === APPLICATION_EMAIL.MATCH;

    // Premium Plus は会員ページ（ログイン必須）からだけ売る。未ログインの申込は
    // 会員レコードを引く前に・アドレスの有無に関係なく同じ応答で止める（登録の有無を明かさない）
    if (isPremiumPlusProductName(productName) && !authenticated) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({
          success: false, error: LOGIN_REQUIRED.plusMessage, code: LOGIN_REQUIRED.code, sideEffects: 'none',
        }),
      };
    }

    // ========================================
    // 入金済み確認チェック（必須）
    // 本フォームは振込完了の報告用。チェックなしの送信は受け付けない。
    // フロントの required を DevTools 等で外しても、ここで弾く。
    // ========================================
    if (paymentCompletedConfirm !== true) {
      console.warn('⚠️ Rejected: paymentCompletedConfirm not true:', { paymentCompletedConfirm, email });
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: '銀行振込完了後にチェックを入れてから送信してください。'
        })
      };
    }

    // ========================================
    // 振込完了日バリデーション（JST基準）
    // 未来日は絶対に受け付けない。
    // 本フォームは振込完了の報告用のため、報告時点で振込が完了済みである必要がある。
    // ========================================
    const FUTURE_DATE_ERROR = '振込完了日に未来の日付は指定できません。実際に振込を完了してからご送信ください。';

    // YYYY-MM-DD 形式チェック
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(transferDate))) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: '振込完了日の形式が正しくありません（YYYY-MM-DD）' })
      };
    }

    // JST 今日（YYYY-MM-DD）を算出
    const jstTodayStr = (() => {
      const now = new Date();
      const jstMs = now.getTime() + 9 * 60 * 60 * 1000;
      return new Date(jstMs).toISOString().slice(0, 10);
    })();

    // 未来日チェック（文字列比較で YYYY-MM-DD は辞書順 = 時系列）
    if (transferDate > jstTodayStr) {
      console.warn('⚠️ Rejected future transferDate:', { transferDate, jstTodayStr, email });
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: FUTURE_DATE_ERROR })
      };
    }

    // 日本時間表示用
    const japanTime = new Date(timestamp).toLocaleString('ja-JP', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    // ────────────────────────────────────────────────────────────
    // 🔒 会員限定価格（/pricing/ の乗り換え特典価格 '... - Campaign'）の裏づけ確認
    //
    // 価格の出し分けは localStorage 由来の**非権威**情報で行われるため、
    // 実際の請求額に効く申込では **Airtable の課金契約**を根拠に再判定する。
    // 判定の単一源は src/lib/pricing/pricingEligibility.js
    // （無料特典 = promotional grant では価格資格が上がらない）。
    //
    // ⚠️ 資格が確認できなくても申込は拒否しない。本フォームは「振込完了の報告」で、
    //    既に送金した人を締め出すと事故になる。管理者メールに警告を出し、
    //    MK が PaymentConfirmed を押す前に判断できるようにするだけ。
    //    ここでは Airtable を 1 バイトも書かず、金額も書き換えない。
    // 通常価格の申込では Airtable を追加照会しない（Campaign 価格のときだけ 1 回 GET）。
    // ────────────────────────────────────────────────────────────
    // ── Premium Plus: 対象日をサーバーで確定させる ──────────────────
    // ⚠️ 画面の値をそのまま採用しない。フォームを開いたまま 16:30 をまたぐと
    //    「本日分」のつもりの注文が実際には翌日分になる。**サーバーが出し直す**。
    //    ここで確定した商品名（対象日入り）が、管理者通知メール・お客様控え・
    //    申請履歴のすべてを通って残る＝どの日の買い目を届けるかが経路の端まで伝わる。
    const isPremiumPlusOrder = isPremiumPlusProductName(productName);
    // 決済開始の計測に使う recordId。下の対象日照会で引けたら再利用し、
    // 引けなかったときだけ計測直前に 1 回だけ引き直す（Airtable の GET を増やさない）。
    let plusCustomerRecordId = null;
    // 同じ照会で得た会員 fields（販売の一時停止判定に使う）
    let plusCustomerFields = null;
    // ── 既に確定している対象日を読む（冪等の要）──────────────────
    // 未確定の申込（PaymentConfirmed=false）に保存された対象日があれば、
    // **再送・再読込・翌日以降の再実行でもそれを使い、再計算しない**。
    let existingSaleTargetDate = null;
    if (isPremiumPlusOrder && isSaleDateFieldEnabled(process.env)
        && process.env.AIRTABLE_API_KEY && process.env.AIRTABLE_BASE_ID) {
      try {
        const q = new URLSearchParams({
          filterByFormula: `LOWER(TRIM({Email})) = '${String(email).toLowerCase().replace(/'/g, "\\'")}'`,
          maxRecords: '1',
        });
        const res = await fetch(
          `https://api.airtable.com/v0/${process.env.AIRTABLE_BASE_ID}/Customers?${q}`,
          { headers: { Authorization: `Bearer ${process.env.AIRTABLE_API_KEY}` } },
        );
        if (res.ok) {
          const data = await res.json();
          const rec0 = (data.records || [])[0] || null;
          const f = rec0?.fields || {};
          // 同じ照会で recordId と販売状態も拾っておく（決済開始の計測 / 停止判定で使う）
          if (rec0?.id) plusCustomerRecordId = rec0.id;
          plusCustomerFields = rec0 ? f : null;
          // 入金確認済みの注文の日付は引き継がない（次の注文は新しい対象日）
          if (f['PaymentConfirmed'] !== true) {
            const v = f[SALE_TARGET_DATE_FIELD];
            if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) existingSaleTargetDate = v;
          }
        }
      } catch (e) {
        // 読めなくても申込は止めない。**新規に確定させる**（推測はしない）
        console.warn('⚠️ [bank-transfer] 既存の対象日を読めませんでした:', e.message);
      }
    }
    let saleOrder = null;
    if (isPremiumPlusOrder) {
      // ⚠️ 画面が送ってきた saleTargetDate は**採用しない**（開いたまま 16:30 をまたぐとズレる）。
      //    既に注文へ保存済みの対象日があればそれが正（冪等）。無ければサーバーが決める。
      const stored = existingSaleTargetDate;
      saleOrder = resolveOrderSaleDate({
        storedDate: stored,
        nowMs: Date.now(),
        calendar: shapeRaceCalendar(raceCalendarRaw),
      });
      if (!stored && saleTargetDate && saleTargetDate !== saleOrder.date) {
        console.warn('⚠️ [bank-transfer] 対象日が画面とズレたためサーバー値を採用:', {
          claimed: saleTargetDate, server: saleOrder.date,
        });
      }
      // 例外が連続する等の異常時のみ売らない（通常は常に販売可）
      if (!saleOrder.sellable) {
        console.warn('🚫 [bank-transfer] 対象日の開催を確認できないため受付しません:', {
          reason: saleOrder.reason,
        });
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            error: '現在お申し込みを受け付けていません。次回受付時にあらためてお願いいたします。',
            code: `sale_not_available:${saleOrder.reason}`,
            sideEffects: 'none',
          }),
        };
      }
      console.log('📅 [bank-transfer] Premium Plus 対象日:', {
        date: saleOrder.date, reused: saleOrder.reused, reason: saleOrder.reason,
      });
    }

    // ── Premium Plus: 会員単位の販売 一時停止を**サーバーで**確認する ──────────
    // ⚠️ 画面（CTA の非表示 / ボタン disabled）は URL 直打ち・コンソール操作・
    //    古いタブからの再送で回避できる。**申込を止められるのはここだけ。**
    //    停止中の会員の申込は、メール送信より前に・副作用ゼロで打ち切る。
    //
    // 「販売対象外(blocked)」ではなく「一時停止」なので、文言も別にする
    // （顧客には理由を明かさず、再開があり得ることだけ伝える）。
    if (isPremiumPlusOrder) {
      try {
        if (plusCustomerFields === null
            && process.env.AIRTABLE_API_KEY && process.env.AIRTABLE_BASE_ID) {
          const q = new URLSearchParams({
            filterByFormula: `LOWER(TRIM({Email})) = '${String(email).toLowerCase().replace(/'/g, "\\'")}'`,
            maxRecords: '1',
          });
          const res = await fetch(
            `https://api.airtable.com/v0/${process.env.AIRTABLE_BASE_ID}/Customers?${q}`,
            { headers: { Authorization: `Bearer ${process.env.AIRTABLE_API_KEY}` } },
          );
          if (res.ok) {
            const data = await res.json();
            const rec0 = (data.records || [])[0] || null;
            if (rec0) {
              plusCustomerRecordId = rec0.id;
              plusCustomerFields = rec0.fields || {};
            }
          }
        }
      } catch (e) {
        // 読めなかったときは**通常会員の申込まで巻き添えで止めない**。
        // 停止は正本（PremiumPlusSalePaused）が「停止」と読めたときだけ効かせる。
        // ⚠️ この窓では停止済み会員の申込を捕まえられない。
        //    それでも「Airtable が読めない」だけを理由に全員を止める設計は採らない。
        console.warn('⚠️ [bank-transfer] 会員レコードを読めませんでした:', e.message);
      }
      // ── 停止判定 ───────────────────────────────────────────
      // 正本は Airtable の `PremiumPlusSalePaused` **のみ**。
      // 画面（CTA 非表示・ボタン disabled）は URL 直打ち・古いタブからの再送で
      // 回避できるため、**申込を止められるのはここだけ**。
      if (plusCustomerFields
          && normalizeSalePaused(plusCustomerFields[PP_SALE_PAUSE_FIELDS.PAUSED])) {
        console.warn('🚫 [bank-transfer] Premium Plus 申込を拒否（販売停止）:', {
          recordId: plusCustomerRecordId || null,
        });
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({
            error: '現在お申し込みを受け付けていません。再開までしばらくお待ちください。',
            code: 'sale_paused',
            sideEffects: 'none',
          }),
        };
      }
    }
    // ── Premium Plus: 購入できる会員かを**サーバーで**確認する（2026-09-29 MK 決定 A）──────
    // 画面（商品ページの 404 / CTA 非表示）は URL 直打ち・古いタブ・フォームの直接 POST で回避できる。
    // **申込を止められるのはここだけ**なので、商品ページと**同じ単一源**
    // （resolveUpsellForCustomer().plus.purchaseEnabled）で判定する。ここに条件を書き足さない。
    //   - 三連複の権利が無い / 販売資格なし / 段階公開前 / 停止中 / 受付外 → 申込を受け付けない
    //   - 会員レコードを読めない・特定できない → 受け付けない（fail closed。Plus の申込だけを止める）
    // メール送信・Airtable・注文台帳・計測のどれにも触れる前に打ち切る（副作用ゼロ）。
    if (isPremiumPlusOrder) {
      let plusPurchasable = false;
      try {
        if (plusCustomerFields) {
          const up = resolveUpsellForCustomer({
            fields: plusCustomerFields,
            nowMs: Date.now(),
            fallbackAnchor: process.env.PREMIUM_PLUS_FUNNEL_ANCHOR,
          });
          plusPurchasable = up && up.plus && up.plus.purchaseEnabled === true;
        }
      } catch (e) {
        plusPurchasable = false;
      }
      if (!plusPurchasable) {
        console.warn('🚫 [bank-transfer] Premium Plus 申込を拒否（購入できる会員ではない）:', {
          recordFound: Boolean(plusCustomerFields),
        });
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({
            error: '現在お申し込みを受け付けていません。',
            code: 'plus_not_purchasable',
            sideEffects: 'none',
          }),
        };
      }
    }

    // ── Premium Plus: 購入済み会員の 2 回目以降は初回価格（¥68,000）で受け付けない（2026-10-04 MK 決定）──
    // 一度購入した会員の次回は定価 ¥98,000。申込はマイページの「価格据え置きの枠確保」から受ける
    // （/api/premium-plus-pass.json）。ここは副作用ゼロの地点で止めるだけ。
    // 台帳を読めないときは止めない（初回購入者の申込を巻き込まない。重複は入金確認で判断できる）。
    if (isPremiumPlusOrder && plusCustomerRecordId) {
      let repeat = false;
      try {
        const cmd0 = makeRedisCmd(process.env);
        if (cmd0) {
          const orders0 = await createOrderStore({ redisCmd: cmd0 }).list();
          repeat = isRepeatEligible(orders0, plusCustomerRecordId);
        }
      } catch (e) {
        repeat = false;
      }
      if (repeat) {
        console.warn('🚫 [bank-transfer] Premium Plus 購入済み会員の初回価格申込を停止（マイページへ案内）');
        return {
          statusCode: 409,
          headers,
          body: JSON.stringify({
            error: 'ご購入済みのお客様は、マイページの「価格据え置きの枠確保」からお申し込みください。',
            code: 'plus_repeat_member',
            sideEffects: 'none',
          }),
        };
      }
    }

    // ── クーポン検証（**副作用ゼロの地点で行う**）───────────────────
    // ⚠️ 本人が couponId を**明示的に選んだ**申込で検証に失敗したときは、
    //    黙って通常価格へ落として受理してはいけない。
    //    58,000円のつもりで申し込んだ人が 68,000円の申込を作られるのが最悪の事故。
    //    所持していない / 未知の id / 判定不能 は**申込ごと停止**し、
    //    Customers / PromotionalOffers / queue / メール のどれにも触れずに返す。
    //
    //    クーポンを**最初から選んでいない**申込は従来どおり通常価格で進む。
    let serverPricing = null;
    // 再募集の開始状態（＝クーポン有効期限の確定）。読めなければ期限未確定のまま進む
    let plusCouponDef = null;
    if (isPremiumPlusOrder) {
      // ⚠️ 会員ごとの開始日時。**申込者本人の recordId**で読む（client の申告は使わない）
      const reopenState = await loadReopenStart({
        recordId: plusCustomerRecordId || null, env: process.env,
      });
      plusCouponDef = withReopenStart(reopenState.startsAtIso);
      const selectedCouponId = String(couponId ?? '').trim();
      if (selectedCouponId) {
        // ⚠️ **もう使ったクーポンで割引の申込を作らせない**（2026-08-23）。
        //    保有（Customers の 3 列）は使い終わっても消えないため、
        //    保有だけを見ていると同じクーポンで何度でも 58,000円 の申込が通る。
        //    読めないときも通さない（誤った金額で受け付けない＝ fail closed）。
        let couponUsable = false;
        try {
          const ledger = await listReservationsFor({
            env: process.env, customerRecordId: plusCustomerRecordId || null,
          });
          couponUsable = ledger.available === true && describeCouponUsageForMember({
            lifecycle: describeCouponLifecycle({
              fields: plusCustomerFields,
              offerRows: ledger.records,
              ledgerAvailable: true,
              customerRecordId: plusCustomerRecordId || '',
            }).state,
            ledgerAvailable: true,
            claimed: true,
          }).blocksOrder !== true;
        } catch (e) {
          couponUsable = false;
        }
        if (!couponUsable) {
          console.warn('🚫 [bank-transfer] 利用できないクーポンのため申込を停止');
          return {
            statusCode: 409,
            headers,
            body: JSON.stringify({
              error: 'このクーポンはご利用済みか、ご利用状況を確認できませんでした。'
                + 'お手数ですが、ページを再読み込みのうえ、もう一度お試しください。',
              code: 'coupon_unavailable',
              sideEffects: 'none',
            }),
          };
        }
        try {
          serverPricing = resolveOrderPricing({
            fields: plusCustomerFields,
            couponId: selectedCouponId,
            nowMs: Date.now(),
            def: plusCouponDef,
          });
        } catch (e) {
          serverPricing = null;  // 判定不能。下で拒否する
        }
        // 検証に落ちた（理由あり）／判定できなかった／割引が乗らなかった → 申込を止める
        if (!serverPricing || serverPricing.reason || !serverPricing.couponApplied) {
          console.warn('🚫 [bank-transfer] クーポン検証に失敗したため申込を停止:', {
            recordId: plusCustomerRecordId || null,
            reason: serverPricing ? serverPricing.reason : 'pricing_unavailable',
          });
          return {
            statusCode: 409,
            headers,
            body: JSON.stringify({
              error: 'クーポンを確認できませんでした。お手数ですが、'
                + 'ページを再読み込みのうえ、もう一度お試しください。',
              code: 'coupon_unavailable',
              sideEffects: 'none',
            }),
          };
        }
      }
    }

    // 対象日を含む確定商品名。**以後の処理・メール・履歴はこれを使う**
    const orderProductName = (isPremiumPlusOrder && saleOrder && saleOrder.date)
      ? buildSaleProductName(saleOrder.label, 68000)
      : productName;

    let memberPricingWarning = null;
    try {
      const preCheck = checkMemberOnlyPricing({ productName: orderProductName, fields: null });
      if (preCheck.memberOnly) {
        const KEY = process.env.AIRTABLE_API_KEY;
        const BASE = process.env.AIRTABLE_BASE_ID;
        let fields = null;
        if (KEY && BASE) {
          const url = `https://api.airtable.com/v0/${BASE}/Customers?filterByFormula=`
            + encodeURIComponent(`LOWER(TRIM({Email})) = '${email.replace(/'/g, "\\'")}'`)
            + '&maxRecords=1';
          const res = await fetch(url, { headers: { Authorization: `Bearer ${KEY}` } });
          if (res.ok) fields = ((await res.json()).records || [])[0]?.fields || null;
        }
        const verdict = checkMemberOnlyPricing({ productName: orderProductName, fields });
        if (!verdict.eligible) {
          memberPricingWarning = verdict.warning;
          console.warn('⚠️ [bank-transfer] 会員限定価格の資格が確認できない申込:', {
            email, productName: orderProductName, pricingTier: verdict.tier,
          });
        }
      }
    } catch (e) {
      // 判定できないときは警告を出さない（申込を妨げない）
      console.warn('⚠️ [bank-transfer] 会員限定価格の裏づけ確認に失敗:', e.message);
    }

    // 銀行振込で受け付ける商品の判定（MK 2026-12-07: 7/31 版の商品構成へ戻す）:
    //   Light ¥4,980/30日 の新規と Premium 月払い ¥18,000/30日 を、7/31 版と同じくログイン不要で受け付ける。
    //   判定は discontinuedBankProducts に一本化（止める商品が出たらそこで止める・メール送信・書き込みより前）。
    {
      const d = derivePlanFromProductName(orderProductName);
      const availability = decideBankProductAvailability({ planName: d.planName, planType: d.planType, fields: null });
      if (!availability.ok) {
        console.log(JSON.stringify({ event: 'bank_application_rejected', code: availability.code }));
        return {
          statusCode: 409,
          headers,
          body: JSON.stringify({ success: false, error: availability.message, code: availability.code, sideEffects: 'none' }),
        };
      }
    }

    // ── ログイン中の申込: 有効な上位プラン・Premium 買い切りを下げる申込を、メール送信・書き込みより前に止める（2026-12-07）──
    //   Premium 買い切りの会員の Premium 年払いは、入金確認で PlanType が Annual・期限が 1 年後になり、買い切りの権利が消える。
    //   有効な Premium 会員の Light も入金確認で Light に下がる。三連複の 2 回目も同じくお金が動く前に止める。
    //   判定は resolveDuplicatePurchase（下の書き込み時・確定リンクと同じ単一源）。入金確認でも isLowerThanActivePlan で下げない。
    // ⚠️ 未ログインの申込はここで判定しない（そのアドレスが何を持っているかを他人に明かさない）。
    //    既存のお客様の未ログイン申込は確定リンク（handleOwnerAction）で同じ判定をする。
    // ⚠️ 会員レコードを読めないときは止めない（fail open）。入金確認でも下げない。
    if (authenticated && !isPremiumPlusOrder
        && process.env.AIRTABLE_API_KEY && process.env.AIRTABLE_BASE_ID) {
      let early = null;
      try {
        const d = derivePlanFromProductName(orderProductName);
        const q = new URLSearchParams({
          filterByFormula: `LOWER(TRIM({Email})) = '${String(email).toLowerCase().replace(/'/g, "\\'")}'`,
          maxRecords: '1',
        });
        const res = await fetch(
          `https://api.airtable.com/v0/${process.env.AIRTABLE_BASE_ID}/Customers?${q}`,
          { headers: { Authorization: `Bearer ${process.env.AIRTABLE_API_KEY}` } },
        );
        if (res.ok) {
          const rec0 = ((await res.json()).records || [])[0] || null;
          if (rec0) {
            early = resolveDuplicatePurchase({
              planName: d.planName,
              planType: d.planType,
              entitlements: resolveEntitlements(fromAirtableFields(rec0.fields || {}), Date.now()),
              currentPlanType: (rec0.fields || {}).PlanType || null,
              currentExpiration: (rec0.fields || {})['有効期限'] || (rec0.fields || {}).ExpiryDate || null,
            });
          }
        }
      } catch (e) {
        early = null;
      }
      if (early && early.blocked) {
        console.warn('🚫 [bank-transfer] ログイン中の申込を停止（すでにお持ちの商品・上位プラン）:', { reason: early.reason });
        return {
          statusCode: 409,
          headers,
          body: JSON.stringify({ success: false, error: early.message, code: early.reason, sideEffects: 'none' }),
        };
      }
    }

    // SendGrid API設定
    const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY;
    // FROM_EMAIL, ADMIN_EMAIL は email-config.js からインポート済み

    if (!SENDGRID_API_KEY) {
      throw new Error('SendGrid API key not configured');
    }

    // 利用者の入力は HTML メールへ**エスケープして**差し込む（確定リンクの偽装・表示崩れを防ぐ）
    const h = {
      fullName: escapeHtml(fullName),
      email: escapeHtml(email),
      orderProductName: escapeHtml(orderProductName),
      // お客様向けメールは料金ページと同じ日本語のプラン名（表示だけ・2026-12-07 例外 9）
      customerProductName: escapeHtml(customerProductName(orderProductName)),
      transferDate: escapeHtml(transferDate),
      transferName: escapeHtml(transferName),
      remarks: escapeHtml(remarks),
    };
    // 未ログインの申込は、既存のお客様なら本人が確定するまで Airtable に反映しない
    const guestNotice = authenticated ? '' : `
    <div class="alert" style="background:#e0f2fe;border-left-color:#0284c7;">
      <h4 style="margin: 0 0 10px 0; color: #075985;">🔐 未ログインでの報告です</h4>
      <div style="color:#0c4a6e;">このアドレスが既存のお客様の場合、お客様がメールのリンクから確定するまで Airtable の申込内容（Requested*）には反映されません。確定すると「本人確認済み」のメールが届きます。それまで PaymentConfirmed を押さないでください。</div>
    </div>`;
    // 管理者向けメール内容
    const adminPersonalization = {
      to: [{ email: ADMIN_EMAIL }],
      subject: `【入金完了報告】${email} - ${orderProductName}`
    };
    // Make Mailhook転送（環境変数があるときだけ bcc を付ける。空配列は SendGrid が 400 を返す）
    if (process.env.MAKE_MAILHOOK_EMAIL) {
      adminPersonalization.bcc = [{ email: process.env.MAKE_MAILHOOK_EMAIL }];
    }
    const adminEmailData = {
      personalizations: [adminPersonalization],
      from: { email: FROM_EMAIL, name: 'KEIBA Analytics' },
      content: [{
        type: 'text/html',
        value: `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    body { font-family: 'Hiragino Sans', 'Yu Gothic', sans-serif; line-height: 1.8; color: #333; }
    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
    .header { background-color: #3b82f6; background: linear-gradient(135deg, #3b82f6, #2563eb); color: white; padding: 20px; border-radius: 8px; margin-bottom: 20px; }
    .section { background: #f8fafc; padding: 20px; border-radius: 8px; margin-bottom: 15px; border-left: 4px solid #3b82f6; }
    .info-row { padding: 10px 0; border-bottom: 1px solid #e2e8f0; }
    .label { font-weight: bold; color: #475569; display: inline-block; width: 150px; }
    .value { color: #1e293b; }
    .alert { background: #fef3c7; border-left: 4px solid #f59e0b; padding: 15px; border-radius: 8px; margin: 20px 0; }
    .footer { text-align: center; color: #64748b; font-size: 0.9rem; margin-top: 30px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h2 style="margin: 0;">🏦 入金完了報告</h2>
      <p style="margin: 10px 0 0 0; font-size: 0.95rem;">${h.orderProductName} の入金完了報告が届きました</p>
    </div>

    <div class="section">
      <h3 style="margin-top: 0; color: #1e293b;">📋 報告情報</h3>
      <div class="info-row">
        <span class="label">報告日時:</span>
        <span class="value">${japanTime}</span>
      </div>
      <div class="info-row">
        <span class="label">お名前:</span>
        <span class="value">${h.fullName}</span>
      </div>
      <div class="info-row">
        <span class="label">メールアドレス:</span>
        <span class="value">${h.email}</span>
      </div>
      <div class="info-row">
        <span class="label">商品:</span>
        <span class="value">${h.orderProductName}</span>
      </div>
    </div>

    <div class="section">
      <h3 style="margin-top: 0; color: #1e293b;">💰 振込情報</h3>
      <div class="info-row">
        <span class="label">振込完了日:</span>
        <span class="value">${h.transferDate}</span>
      </div>
      <div class="info-row">
        <span class="label">振込金額:</span>
        <span class="value">¥${Number(transferAmount).toLocaleString()}</span>
      </div>
      <div class="info-row">
        <span class="label">振込名義人:</span>
        <span class="value">${h.transferName}</span>
      </div>
      ${remarks ? `
      <div class="info-row" style="border-bottom: none;">
        <span class="label">備考:</span>
        <div class="value" style="margin-top: 10px; white-space: pre-wrap;">${h.remarks}</div>
      </div>
      ` : ''}
    </div>

    ${guestNotice}

    ${memberPricingWarning ? `
    <div class="alert" style="background:#fee2e2;border-left-color:#ef4444;">
      <h4 style="margin: 0 0 10px 0; color: #991b1b;">🔒 会員限定価格の確認が必要です</h4>
      <div style="color:#7f1d1d;">${memberPricingWarning}</div>
    </div>
    ` : ''}

    <div class="alert">
      <h4 style="margin: 0 0 10px 0; color: #92400e;">⚠️ 対応必要事項</h4>
      <ol style="margin: 0; padding-left: 20px; color: #78350f;">
        <li>振込確認（PayPay銀行 本店営業部 普通 8307337）</li>
        <li>入金確認後、${h.email} へアクセス情報を送信</li>
        <li>Airtableに顧客情報を登録（${h.orderProductName}）</li>
      </ol>
    </div>

    <div class="footer">
      <p>KEIBA Analytics 管理システム</p>
    </div>
  </div>
</body>
</html>
        `
      }],
      tracking_settings: {
        click_tracking: { enable: false },
        open_tracking: { enable: false }
      }
    };

    // 報告者向けメール内容
    const userEmailData = {
      mail_settings: TRANSACTIONAL_MAIL_SETTINGS,
      personalizations: [{
        to: [{ email: email }],
        subject: `【入金完了報告受付】KEIBA Analytics ${customerProductName(orderProductName)}`
      }],
      from: { email: FROM_EMAIL, name: 'KEIBA Analytics' },
      content: [{
        type: 'text/html',
        value: `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    body { font-family: 'Hiragino Sans', 'Yu Gothic', sans-serif; line-height: 1.8; color: #333; }
    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
    .header { background-color: #3b82f6; background: linear-gradient(135deg, #3b82f6, #2563eb); color: white; padding: 20px; border-radius: 8px; margin-bottom: 20px; text-align: center; }
    .section { background: #f8fafc; padding: 20px; border-radius: 8px; margin-bottom: 15px; border-left: 4px solid #10b981; }
    .info-row { padding: 10px 0; border-bottom: 1px solid #e2e8f0; }
    .label { font-weight: bold; color: #475569; display: inline-block; width: 150px; }
    .value { color: #1e293b; }
    .highlight { background: #dbeafe; padding: 15px; border-radius: 8px; border-left: 4px solid #3b82f6; margin: 20px 0; }
    .footer { text-align: center; color: #64748b; font-size: 0.9rem; margin-top: 30px; padding-top: 20px; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h2 style="margin: 0;">✅ 入金完了のご報告ありがとうございます</h2>
      <p style="margin: 10px 0 0 0; font-size: 0.95rem;">入金完了のご報告を受け付けました</p>
    </div>

    <div class="section">
      <h3 style="margin-top: 0; color: #1e293b;">📋 ご報告内容</h3>
      <div class="info-row">
        <span class="label">報告日時:</span>
        <span class="value">${japanTime}</span>
      </div>
      <div class="info-row">
        <span class="label">お名前:</span>
        <span class="value">${h.fullName}</span>
      </div>
      <div class="info-row">
        <span class="label">メールアドレス:</span>
        <span class="value">${h.email}</span>
      </div>
      <div class="info-row">
        <span class="label">商品:</span>
        <span class="value">${h.customerProductName}</span>
      </div>
      <div class="info-row">
        <span class="label">振込完了日:</span>
        <span class="value">${h.transferDate}</span>
      </div>
      <div class="info-row">
        <span class="label">振込金額:</span>
        <span class="value">¥${Number(transferAmount).toLocaleString()}</span>
      </div>
      <div class="info-row">
        <span class="label">振込名義人:</span>
        <span class="value">${h.transferName}</span>
      </div>
    </div>

    <div class="highlight">
      <h4 style="margin: 0 0 15px 0; color: #1e40af;">📌 今後の流れ</h4>
      <ol style="margin: 0; padding-left: 20px; color: #1e293b;">
        <li style="margin-bottom: 10px;">
          <strong>振込先口座</strong><br>
          PayPay銀行 本店営業部<br>
          普通 8307337<br>
          ｳｴﾌﾞｹｲﾊﾞ
        </li>
        <li style="margin-bottom: 10px;">
          <strong>入金確認</strong><br>
          入金確認取れ次第、即時にログイン情報をメールでお送りいたします
        </li>
        <li style="margin-bottom: 10px;">
          <strong>アクセス情報送付</strong><br>
          ${h.customerProductName} のアクセス方法をメールでお送りいたします
        </li>
      </ol>
    </div>

    <div class="section">
      <p style="margin: 0; color: #475569;">
        <strong>ご不明な点がございましたら、お気軽にお問い合わせください。</strong><br>
        📧 <a href="mailto:${SUPPORT_EMAIL}" style="color: #3b82f6;">${SUPPORT_EMAIL}</a>
      </p>
    </div>

    <div class="footer">
      <p><strong>KEIBA Analytics</strong></p>
      <p>AI・機械学習で勝つ。南関競馬の次世代予想プラットフォーム</p>
      <p><a href="https://analytics.keiba.link" style="color: #3b82f6; text-decoration: none;">https://analytics.keiba.link</a></p>
    </div>
  </div>
</body>
</html>
        `
      }],
      tracking_settings: {
        click_tracking: { enable: false },
        open_tracking: { enable: false }
      }
    };

    // SendGrid APIでメール送信（管理者向け）
    const adminResponse = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${SENDGRID_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(adminEmailData)
    });

    if (!adminResponse.ok) {
      const errorText = await adminResponse.text();
      console.error('SendGrid admin email error:', errorText);
      throw new Error(`Failed to send admin email: ${adminResponse.status}`);
    }

    // SendGrid APIでメール送信（報告者向け）
    const userResponse = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${SENDGRID_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(userEmailData)
    });

    if (!userResponse.ok) {
      const errorText = await userResponse.text();
      console.error('SendGrid user email error:', errorText);
      throw new Error(`Failed to send user email: ${userResponse.status}`);
    }

    // ========================================
    // 決済開始の計測（Premium Plus のみ・サーバー側）
    // ========================================
    // ⚠️ **この直後の Airtable 登録ブロックは Premium Plus を除外する**（単品購入のため
    //    顧客レコードを作り替えない）。計測をそのブロックの中に置くと
    //    `Premium Plus 以外` と `Premium Plus だけ` の条件が重なって**永久に発火しない**。
    //    2026-08-14〜2026-08-17 の本番はこの状態で、決済開始が 1 件も記録されていなかった。
    //    → 計測は必ず**このブロックの外**（Plus を除外しない場所）で行う。
    //
    // 記録は recordId が確定してからだけ行う（Redis の識別子は recordId のみ）。
    // 計測は申込の成否に一切関与しない: 失敗しても握りつぶし、rollback もしない。
    if (isPremiumPlusOrder) {
      try {
        // recordId は上の販売状態チェックで既に確定している（Airtable の GET を増やさない）
        if (plusCustomerRecordId) {
          // 冪等性は store 側の DEDUPE_MS（同一 recordId・同一種別は 30 分に 1 回）が持つ。
          // 再送・二重送信で水増しされない。
          const m = await recordPlusCheckoutStart({
            recordId: plusCustomerRecordId,
            env: process.env,
            nowMs: Date.now(),
            // 導線はフォームが載せた値。**採否はサーバーの allow-list**が決める
            source: funnelSource,
          });
          console.log('📊 [bank-transfer] 決済開始の計測:', { counted: m.counted, reason: m.reason });
        } else {
          // 会員レコードが引けない申込（Plus は既存会員にしか売らないので通常起きない）。
          // **推測の recordId を作らない**。計測しないだけで申込は通す。
          console.warn('⚠️ [bank-transfer] 決済開始を計測できません（会員レコード未特定）');
        }
      } catch (metricError) {
        console.warn('⚠️ [bank-transfer] 決済開始の計測に失敗:', metricError.message);
      }
    }

    // ========================================
    // Airtable登録（Premium Plus以外の月額プラン）
    // ========================================
    /**
     * 適用されたキャンペーン割引。
     * ⚠️ **この if ブロックの外**で宣言する。中で宣言すると最後のログから見えない
     *    （実際に ReferenceError で申込が 500 になった）。
     */
    let campaignApplied = null;
    /** Airtable に保存した申込金額（着金との照合用の控え） */
    let bankPayerAmount = null;
    /**
     * 決済ファネル（全プラン）の計測用。**Airtable への保存が成功した分岐でだけ**埋める。
     * 識別子は recordId だけ（メール・氏名は載せない）。if ブロックの外で宣言する理由は campaignApplied と同じ。
     */
    let paymentFunnelRecord = isPremiumPlusOrder && plusCustomerRecordId
      ? { recordId: plusCustomerRecordId, planName: 'Premium Plus', planType: null }
      : null;
    if (!isPremiumPlusProductName(productName)) {
      // ⚠️ 商品名の読み替えは**共有の単一源**を使う（`payments/productName.js`）。
      //    ここに自前で書くと、画面（/api/campaign.json）と食い違い、
      //    「見せた金額と請求する金額が違う」事故になる（2026-08-25 に発生）。
      const derived = derivePlanFromProductName(productName);
      const fullPlanName = derived.fullPlanName;
      const planType = derived.planType;
      let planName = derived.planName;

      // ─────────────────────────────────────────────
      // 🛡️ 2026-07-10: 申込時点では有効期限を計算しない・書かない
      //
      // 旧実装は申込時に「申込日 + 1年」を書いていたため、
      //   (a) 有効期限の基準日が入金確認日ではなく申込日になる
      //   (b) 既存 active 会員は プラン も同時に上書きされ、入金前に Premium 化する
      // という 2 つの問題があった。
      //
      // 新実装では申込内容を RequestedPlan / RequestedPlanType / RequestedAmount に退避し、
      // 昇格（プラン / PlanType / Status=active / 有効期限）は
      // confirm-bank-payment.js が PaymentConfirmed を起点に行う。
      // 有効期限は入金確認日（JST）基準で自動計算されるため手入力は不要。
      // ─────────────────────────────────────────────
      // ── 申込価格はサーバーが決める ─────────────────────────────
      // ⚠️ 画面の `transferAmount` は**参考値**。Premium Plus の申込では
      //    「本人が本当にそのクーポンを持っているか」を Airtable の実データから
      //    再検証し、**正本の通常価格から 1 回だけ引いた確定値**を採用する。
      //    クライアントが割引額・最終価格を送ってきても読まない（二重適用・改ざん防止）。
      //    検証に落ちたら割引なし（通常価格）へ倒す＝ fail closed。
      const clientAmount = Number.parseInt(transferAmount, 10);
      let requestedAmount = clientAmount;
      let appliedCoupon = null;
      /** 適用されたキャンペーン割引（下の Airtable ブロックで確定する）*/
      if (isPremiumPlusOrder) {
        // 上で検証済みの結果をそのまま使う（ここで再計算すると判定が割れる）。
        // クーポン未選択のときは通常価格を採用する。
        const pricing = serverPricing || resolveOrderPricing({
          fields: plusCustomerFields, couponId: null, nowMs: Date.now(),
          def: plusCouponDef || undefined,
        });
        if (Number.isFinite(pricing.finalPrice)) {
          requestedAmount = pricing.finalPrice;
          appliedCoupon = pricing.couponApplied;
        }
        if (clientAmount !== requestedAmount) {
          console.warn('⚠️ [bank-transfer] 申込金額をサーバー確定値へ置き換え:', {
            client: Number.isFinite(clientAmount) ? clientAmount : null,
            server: requestedAmount,
            couponApplied: appliedCoupon ? appliedCoupon.couponId : null,
          });
        }
      }

      console.log('📝 申込内容を Requested* に退避:', {
        productName: orderProductName,
        fullPlanName,
        planName,
        planType,
        requestedAmount: Number.isFinite(requestedAmount) ? requestedAmount : null,
        // どのクーポンを適用したか（後から追跡できるように残す）
        couponApplied: appliedCoupon ? appliedCoupon.couponId : null
      });

      // Airtable登録処理
      try {
        const AIRTABLE_API_KEY = process.env.AIRTABLE_API_KEY;
        const AIRTABLE_BASE_ID = process.env.AIRTABLE_BASE_ID;

        if (!AIRTABLE_API_KEY || !AIRTABLE_BASE_ID) {
          console.error('❌ Airtable credentials not configured - CRITICAL ERROR');
          throw new Error('Airtable credentials missing');
        }

        // ─────────────────────────────────────────────
        // 既存顧客チェック（Email 完全一致のみ・LOWER(TRIM()) で大小・空白差を吸収）
        // 旧コードは大小違い等で別レコードを見逃すリスクがあったため正規化比較に変更。
        // ─────────────────────────────────────────────
        const escapedEmail = email.replace(/'/g, "\\'");
        const searchFormula = `LOWER(TRIM({Email})) = '${escapedEmail}'`;
        const searchUrl = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/Customers?filterByFormula=${encodeURIComponent(searchFormula)}&maxRecords=5`;

        const searchResponse = await fetch(searchUrl, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${AIRTABLE_API_KEY}`,
            'Content-Type': 'application/json'
          }
        });

        if (!searchResponse.ok) {
          throw new Error(`Airtable search failed: ${searchResponse.status}`);
        }

        const searchData = await searchResponse.json();
        const existingRecords = searchData.records || [];
        console.log(`🔍 [bank-transfer] Email 検索結果: ${existingRecords.length}件 ヒット（email=${email}）`);
        if (existingRecords.length > 1) {
          console.warn(`⚠️ [bank-transfer] 同一 Email で複数レコード検出: ${email} / recordIds=${existingRecords.map(r => r.id).join(',')}`);
        }

        // ── すでにお持ちの商品は受け付けない（2026-08-25）──────────────
        //
        // ⚠️ 三連複は買い切りの**追加権**で、`プラン` ではなく `LifetimeSanrenpuku`
        //    が持つ。購入後も `プラン` は 'Premium' のままなので、
        //    プラン名だけを見る画面は案内を出し続ける（実在の会員で発生）。
        //    案内は直したが、古い端末情報・古いタブから申込が飛ぶ経路は残る。
        //    **お金が動く側で止める**のが最後の砦。
        // ⚠️ 権利を確認できないときは止めない（fail open）。買えない方が気づけない。
        // ⚠️ 未ログインの申込では、ここで断ると「そのアドレスが何を持っているか」を他人に明かす。
        //    既存のお客様の未ログイン申込は本人の確定時（handleOwnerAction）に同じ判定をする。
        const writePath = decideApplicationWrite({ authenticated, existingRecord: existingRecords.length > 0 });
        /**
         * 未ログインの申込で既存のお客様のレコードが見つかったとき: **レコードに触れない**。
         * 申込内容を一時保存し、そのアドレス宛てに確定リンクを送る。申込者への応答は新規と同じ。
         */
        const deferToOwner = async (record) => {
          const redisCmd = makeRedisCmd(process.env);
          let outcome = 'store_unavailable';
          if (redisCmd) {
            const token = generateApplicationToken();
            const saved = await savePendingApplication({
              redisCmd,
              token,
              payload: buildPendingApplication({
                recordId: record.id, email, fullName, planName, planType,
                amount: Number.isFinite(requestedAmount) ? requestedAmount : null,
                productName: orderProductName, transferDate, transferAmount, transferName,
                nowMs: Date.now(),
              }),
            });
            if (saved) {
              await sendMail(buildOwnerConfirmationMail({
                email,
                confirmUrl: buildConfirmUrl(process.env.URL, token),
                productName: orderProductName, transferDate, transferAmount,
              }));
              outcome = 'owner_confirmation_sent';
            } else {
              outcome = 'store_failed';
            }
          }
          // 確定リンクを送れていない申込は反映されない → 下の catch で運営へ知らせる
          if (outcome !== 'owner_confirmation_sent') throw new Error(`owner_confirmation_${outcome}`);
          // ⚠️ 識別子（メール・recordId）を載せない
          console.log('🔐 [bank-transfer] 未ログインの申込（既存のお客様）: レコードは更新せず本人の確定待ち', { outcome });
        };
        if (writePath !== APPLICATION_WRITE.OWNER_CONFIRMATION) {
          const ownedFields = existingRecords.length > 0 ? (existingRecords[0].fields || {}) : null;
          const ownedEnt = ownedFields
            ? resolveEntitlements(fromAirtableFields(ownedFields), Date.now())
            : {};
          const dup = resolveDuplicatePurchase({
            planName, planType, entitlements: ownedEnt,
            currentPlanType: ownedFields ? ownedFields.PlanType || null : null,
            currentExpiration: ownedFields ? ownedFields['有効期限'] || ownedFields.ExpiryDate || null : null,
          });
          if (dup.blocked) {
            console.warn('🚫 [bank-transfer] すでにお持ちの商品のため申込を停止:', {
              recordId: existingRecords[0] ? existingRecords[0].id : null, reason: dup.reason,
            });
            return {
              statusCode: 409,
              headers,
              body: JSON.stringify({ error: dup.message, code: dup.reason, sideEffects: 'none' }),
            };
          }
        }

        // ── キャンペーン割引をサーバーが決める（2026-08-24）──────────────
        // ⚠️ 判定材料は**申込プランと会員の実データだけ**。
        //    画面が送ってきた金額は読まない（DevTools で書き換えられる）。
        // ⚠️ 期間外・対象外なら通常価格のまま（fail closed）。
        // ⚠️ すでに持っている商品には乗らない（`resolveCampaignOfferIdsFor` が除外する）。
        try {
          // ⚠️ **すでに特別価格が付いている商品には触らない。**
          //    `/pricing/` には Light 限定の乗り換え特典（`Premium Annual - Campaign` ¥44,820）
          //    のように、別の条件で値付けされた商品がある。そこへキャンペーン価格を
          //    上書きすると、画面に出ていた金額と請求額が食い違う。
          //    （2026-08-24 の点検で発見。片方が安ければ得だが、逆なら
          //      「見た額より高い請求」という最悪の事故になる）
          if (hasOwnSpecialPrice(fullPlanName)) {
            throw { skipCampaign: true };
          }
          const currentFields = existingRecords.length > 0 ? (existingRecords[0].fields || {}) : null;
          const ent = currentFields
            ? resolveEntitlements(fromAirtableFields(currentFields), Date.now())
            // レコードが無い＝新規＝無料の方と同じ扱い
            : {};
          // ⚠️ 運営が止めていないか・この会員が対象外でないかを**申込のたびに**見る。
          //    案内を見てから申し込むまでに止めたなら、割引は乗らないのが正しい。
          //    読めないときは割り引かない（fail closed）。
          const controlRecordId = existingRecords.length > 0 ? existingRecords[0].id : null;
          const store = campaignControlStore(process.env);
          const [ctrl, isExcluded] = await Promise.all([
            store.readControl(),
            controlRecordId ? store.isExcluded(controlRecordId) : Promise.resolve(false),
          ]);
          const c = resolveCampaignPricing({
            planName, planType, entitlements: ent, nowMs: Date.now(),
            // ⚠️ **無料登録特典**。Customers にレコードがある方だけに割り引く
            //    （2026-08-25 MK 確定）。新規の方はまず無料登録していただく。
            registered: existingRecords.length > 0,
            allowed: resolveCampaignAllowed({
              withinWindow: isCampaignActive(Date.now()),
              control: ctrl,
              excluded: isExcluded,
            }),
          });
          if (c.applied && Number.isFinite(c.finalPrice)) {
            campaignApplied = c;
            requestedAmount = c.finalPrice;
            console.log('🎫 [bank-transfer] キャンペーン割引を適用:', {
              offerId: c.offerId, regularPrice: c.regularPrice, finalPrice: c.finalPrice,
            });
            if (clientAmount !== requestedAmount) {
              console.warn('⚠️ [bank-transfer] キャンペーン割引でサーバー確定値へ置き換え:', {
                client: Number.isFinite(clientAmount) ? clientAmount : null,
                server: requestedAmount, offerId: c.offerId,
              });
            }
          } else {
            console.log('ℹ️ [bank-transfer] キャンペーン割引の対象外:', { reason: c.reason });
          }
        } catch (campaignError) {
          // 割引の判定で申込を止めない（画面に出ていた金額のまま進む）
          if (campaignError && campaignError.skipCampaign) {
            console.log('ℹ️ [bank-transfer] 既に特別価格の商品のためキャンペーンを適用しない');
          } else {
            console.warn('⚠️ [bank-transfer] キャンペーン割引を判定できませんでした');
          }
        }

        if (writePath === APPLICATION_WRITE.OWNER_CONFIRMATION) {
          await deferToOwner(existingRecords[0]);
        } else if (existingRecords.length > 0) {
          // 既存顧客 - Update（ログイン中の本人だけがここへ来る）
          const existingRecord = existingRecords[0];
          const recordId = existingRecord.id;
          // ⚠️ ここに決済開始の計測を置かないこと。
          //    このブロックは `Premium Plus 以外` のときしか実行されないため、
          //    Plus 限定の計測を置くと条件が重なって**永久に発火しない**（実際に発生した）。
          //    計測はこのブロックの外（上部の「決済開始の計測」）で行う。
          const currentStatus = existingRecord.fields?.Status || null;
          const updateUrl = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/Customers/${recordId}`;

          // ─────────────────────────────────────────────
          // 🛡️ 2026-05-12 修正: active 顧客の pending 降格を防止（現在も維持）
          // 🛡️ 2026-07-10 修正: プラン / PlanType / 有効期限 も申込時には書かない。
          //   既存 active 会員（例: Light）は Light active のまま維持され、
          //   PaymentConfirmed が押されるまで Premium にならない。
          //   判定の単一源は src/lib/payments/bankPaymentFlow.js。
          // ─────────────────────────────────────────────
          const updateFields = buildApplicationFields({
            currentStatus,
            currentPaymentMethod: existingRecord.fields?.PaymentMethod || null,
            fullName,
            planName,
            planType,
            amount: requestedAmount,
            // 対象日を**構造化項目**として保存（schema 未準備なら書かない）
            saleTargetDate: saleOrder ? saleOrder.date : null,
            saleDateFieldReady: isSaleDateFieldEnabled(process.env)
          });

          if (updateFields['Status'] === 'pending') {
            console.log(`📝 [bank-transfer] Status を pending に設定: ${email} / recordId=${recordId} / 旧 currentStatus=${currentStatus}`);
          } else {
            console.log(`🛡️ [bank-transfer] 既存 active 顧客のため Status / プラン / 有効期限は据え置き: ${email} / recordId=${recordId} / currentStatus=${currentStatus}`);
          }

          const updatePayload = {
            fields: updateFields,
            // Single select に未登録の値が来た場合は自動でオプションを追加（'Light' リネーム前後どちらでも通す）
            typecast: true
          };

          const updateResponse = await fetch(updateUrl, {
            method: 'PATCH',
            headers: {
              'Authorization': `Bearer ${AIRTABLE_API_KEY}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(updatePayload)
          });

          if (!updateResponse.ok) {
            const errorText = await updateResponse.text();
            console.error('❌ Airtable update error details:', errorText);
            throw new Error(`Airtable update failed: ${updateResponse.status} - ${errorText}`);
          }

          console.log('✅ Airtable updated (existing customer):', email);
          paymentFunnelRecord = { recordId, planName, planType };
          bankPayerAmount = requestedAmount;
        } else {
          // ─────────────────────────────────────────────
          // 🔁 2026-05-12 修正: 同時リクエストでの重複作成防止（race-safe re-check）
          // 1回目の検索からこの create までの間に、別リクエストが先に作っていないか
          // もう一度確認してから作成する。
          // ─────────────────────────────────────────────
          console.log(`🔁 [bank-transfer] 新規作成前の再検索: ${email}`);
          const reCheckResponse = await fetch(searchUrl, {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${AIRTABLE_API_KEY}`,
              'Content-Type': 'application/json'
            }
          });
          const reCheckData = reCheckResponse.ok ? await reCheckResponse.json() : { records: [] };
          const reCheckRecords = reCheckData.records || [];

          if (reCheckRecords.length > 0 && !authenticated) {
            // 直前に作られたレコードも、未ログインの申込では書き換えない
            await deferToOwner(reCheckRecords[0]);
          } else if (reCheckRecords.length > 0) {
            // 直前に他リクエストが作成 → 新規作成せず、既存レコードを update する
            const raceRecord = reCheckRecords[0];
            const recordId = raceRecord.id;
            const raceCurrentStatus = raceRecord.fields?.Status || null;
            console.log(`✅ [bank-transfer] 再検索で既存レコード検出 → create スキップして update: ${email} / recordId=${recordId} / currentStatus=${raceCurrentStatus}`);
            const updateUrl = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/Customers/${recordId}`;

            // 🛡️ active 顧客の pending 降格を防止（メインパスと同じ単一源を使う）
            const raceUpdateFields = buildApplicationFields({
              currentStatus: raceCurrentStatus,
              currentPaymentMethod: raceRecord.fields?.PaymentMethod || null,
              fullName,
              planName,
              planType,
              amount: requestedAmount,
            // 対象日を**構造化項目**として保存（schema 未準備なら書かない）
            saleTargetDate: saleOrder ? saleOrder.date : null,
            saleDateFieldReady: isSaleDateFieldEnabled(process.env)
            });
            if (raceUpdateFields['Status'] !== 'pending') {
              console.log(`🛡️ [bank-transfer race] 既存 active 顧客のため Status / プラン / 有効期限は据え置き: ${email}`);
            }
            const updatePayload = {
              fields: raceUpdateFields,
              typecast: true
            };
            const updateResponse = await fetch(updateUrl, {
              method: 'PATCH',
              headers: {
                'Authorization': `Bearer ${AIRTABLE_API_KEY}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(updatePayload)
            });
            if (!updateResponse.ok) {
              const errorText = await updateResponse.text();
              console.error('❌ Airtable update (race fallback) error details:', errorText);
              throw new Error(`Airtable update failed (race fallback): ${updateResponse.status} - ${errorText}`);
            }
            paymentFunnelRecord = { recordId, planName, planType };
            bankPayerAmount = requestedAmount;
          } else {
            // 新規顧客 - Create
            const createUrl = `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/Customers`;

            // 新規も Status='pending' のみ。プラン / 有効期限は入金確認まで書かない
            const createPayload = {
              fields: buildApplicationFields({
                currentStatus: null,
                fullName,
                planName,
                planType,
                amount: requestedAmount,
            // 対象日を**構造化項目**として保存（schema 未準備なら書かない）
            saleTargetDate: saleOrder ? saleOrder.date : null,
            saleDateFieldReady: isSaleDateFieldEnabled(process.env),
                isNewRecord: true,
                email
              }),
              // Single select に未登録の値が来た場合は自動でオプションを追加（'Light' リネーム前後どちらでも通す）
              typecast: true
            };

            console.log('📤 Airtable create payload:', JSON.stringify(createPayload, null, 2));

            const createResponse = await fetch(createUrl, {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${AIRTABLE_API_KEY}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(createPayload)
            });

            if (!createResponse.ok) {
              const errorText = await createResponse.text();
              console.error('❌ Airtable create error details:', errorText);
              throw new Error(`Airtable create failed: ${createResponse.status} - ${errorText}`);
            }

            bankPayerAmount = requestedAmount;
            console.log('✅ Airtable created (new customer):', email);
            // 新規作成の recordId はレスポンスからしか取れない。読めなくても申込は通す
            try {
              const created = await createResponse.json();
              if (created && typeof created.id === 'string') {
                paymentFunnelRecord = { recordId: created.id, planName, planType };
              }
            } catch { /* 計測しないだけ */ }
          }
        }
      } catch (airtableError) {
        console.error('❌ Airtable registration error:', airtableError);
        // お客様の報告メールは届いているので受付は続ける。ただし反映できていないことを運営へ必ず知らせる。
        // 知らせも届かなければ「受け付けました」と返さない（500 → お客様がもう一度送れる）
        const told = await sendWithRetry(sendMail, simpleMail({
          to: ADMIN_EMAIL,
          subject: '【要手動対応】入金完了報告を Airtable に登録できませんでした',
          html: `<p>直前に届いている「入金完了報告」のお申し込みが、Airtable の申込内容（Requested*）に反映されていません。入金を確認し、手動で登録してください。</p>
<ul><li>メール: ${escapeHtml(email)}</li><li>商品: ${escapeHtml(orderProductName)}</li><li>理由: ${escapeHtml(String(airtableError && airtableError.message).slice(0, 120))}</li></ul>`,
        }), 'bank-transfer', 'registration_failed');
        if (!told) throw new Error('registration_failed_and_not_notified');
      }
    } else {
      console.log('ℹ️ Premium Plus - Airtable registration skipped');
    }

    // ── クーポンの利用予約（Premium Plus・クーポン適用時のみ）─────────────
    // ⚠️ **ここが無かったため、申込しても入金確認してもクーポンが「所持中」のまま残り、
    //    同じクーポンで何度でも 58,000円 の申込ができる状態だった**（2026-08-23 修正）。
    //
    // 置き場所: 振込完了報告が**正常受理された後**（メール送信済み・この直後に 200 を返す）。
    //   - 予約を作れなくても報告は受理する（決済を巻き戻さない＝ best effort）
    //   - 台帳を読めなければ**作らない**（重複を検出できないまま行を増やさない）
    //   - 既に予約済み / 使用済みなら作らない（`resolveReservationDecision` が判定）
    //   - 使用済みにするのは入金確認（`confirm-bank-payment.js`）
    if (isPremiumPlusOrder && serverPricing && serverPricing.couponApplied && plusCustomerRecordId) {
      let reservationOutcome = null;
      try {
        const ledger = await listReservationsFor({
          env: process.env, customerRecordId: plusCustomerRecordId,
        });
        if (!ledger.available) {
          // 「読めなかった」を「予約 0 件」に丸めない
          reservationOutcome = `ledger_unavailable:${ledger.reason}`;
        } else {
          const decision = resolveReservationDecision({
            fields: plusCustomerFields,
            offerRows: ledger.records,
            customerRecordId: plusCustomerRecordId,
            nowMs: Date.now(),
            env: process.env,
            def: plusCouponDef || undefined,
          });
          if (!decision.ok) {
            // 既に予約済み・使用済みは**正常**（冪等）。それ以外は理由をそのまま残す
            reservationOutcome = decision.reason === RESERVATION_REJECT.ALREADY_RESERVED
              || decision.reason === RESERVATION_REJECT.ALREADY_REDEEMED
              ? `skipped:${decision.reason}` : `rejected:${decision.reason}`;
          } else {
            const built = buildReservationFields({
              customerRecordId: plusCustomerRecordId,
              email,
              // 同じ報告を再送しても 1 行のままにする冪等キーの材料
              applicationId: `${transferDate || ''}|${transferTime || ''}|${transferAmount || ''}`,
              nowMs: Date.now(),
              def: plusCouponDef || undefined,
            });
            const created = await createReservation({ env: process.env, built });
            reservationOutcome = created.outcome;
          }
        }
      } catch (reservationError) {
        reservationOutcome = 'failed_error';
      }
      // ⚠️ 識別子（メール / recordId）を載せない。何が起きたかだけを残す
      console.log('🎟 [bank-transfer] クーポン利用予約:', { outcome: reservationOutcome });
    }

    // ========================================
    // Premium Plus 注文台帳（入金確認は Plus 管理画面で行う / 2026-09-29 MK 決定 B）
    // ========================================
    // Plus は Customers の申込列を使わない（他商品の申込と衝突させない）。代わりに
    // Plus 専用の注文（`recordId:対象日`）を Redis に作り、管理画面の「入金確認」で確定させる。
    // ⚠️ 会員を特定できない申込は注文を作らない（推測の recordId を作らない＝管理画面で確定できない）。
    // ⚠️ 失敗しても申込は受理する（メールは送信済み）。結果はログに残す。
    if (isPremiumPlusOrder) {
      let orderOutcome = 'skipped:no_record_id';
      if (plusCustomerRecordId && saleOrder && saleOrder.date) {
        const cmd = makeRedisCmd(process.env);
        if (!cmd) {
          orderOutcome = 'store_unavailable';
        } else {
          let price = serverPricing && Number.isFinite(serverPricing.finalPrice) ? serverPricing.finalPrice : null;
          if (price === null) {
            try {
              const p0 = resolveOrderPricing({
                fields: plusCustomerFields, couponId: null, nowMs: Date.now(), def: plusCouponDef || undefined,
              });
              price = Number.isFinite(p0.finalPrice) ? p0.finalPrice : null;
            } catch { price = null; }
          }
          const r = await recordOrderOnApplication({
            store: createOrderStore({ redisCmd: cmd }),
            input: {
              recordId: plusCustomerRecordId,
              saleDate: saleOrder.date,
              saleLabel: saleOrder.label || null,
              amount: price,
              couponId: serverPricing && serverPricing.couponApplied ? serverPricing.couponApplied.couponId : null,
              nowMs: Date.now(),
            },
          });
          orderOutcome = r.outcome;
        }
      }
      // ⚠️ 識別子を載せない
      console.log('🧾 [bank-transfer] Premium Plus 注文:', { outcome: orderOutcome });
    }

    // ========================================
    // 決済ファネルの計測（全プラン・サーバー側）
    // ========================================
    // 「振込完了の報告を受理した」件数。GA4 の application_submitted は広告ブロック等で欠けるため
    // サーバー側の確定値として Redis に件数だけを残す（正本 src/lib/payments/paymentFunnel.js）。
    // ⚠️ 計測の失敗・遅延で申込を止めない（recordPaymentApplication は例外を投げない・700ms で諦める）。
    if (paymentFunnelRecord) {
      const fm = await recordPaymentApplication({ ...paymentFunnelRecord, env: process.env, nowMs: Date.now() });
      console.log('📊 [bank-transfer] 決済ファネル（申込受理）:', { counted: fm.counted, reason: fm.reason });
      // 着金との照合用の控え（Premium Plus は専用の注文台帳があるため対象外）
      if (bankPayerAmount !== null) {
        const kept = await saveBankPayer({
          ...paymentFunnelRecord, transferName, transferDate, amount: bankPayerAmount, event,
        });
        console.log('🏦 [bank-transfer] 着金照合の控え:', { kept });
      }
    } else {
      console.log('📊 [bank-transfer] 決済ファネル（申込受理）: 記録なし（recordId 未確定）');
    }

    console.log('✅ Bank transfer completion report submitted:', {
      // ⚠️ 管理者宛メールは Airtable 登録より**前**に送るため、割引の適用結果は
      //    メールに載らない（既存の offer 経路と同じ）。請求すべき金額は
      //    Airtable の `RequestedAmount`（サーバー確定値）が正本。
      campaignOffer: campaignApplied ? campaignApplied.offerId : null,
      campaignFinalPrice: campaignApplied ? campaignApplied.finalPrice : null,
      email,
      fullName,
      transferDate,
      transferTime,
      transferAmount,
      timestamp: japanTime
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        message: '入金完了のご報告を受け付けました。確認メールをお送りしましたのでご確認ください。'
      })
    };

  } catch (error) {
    console.error('Bank transfer completion report error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: 'サーバーエラーが発生しました。時間をおいて再度お試しください。',
        details: error.message
      })
    };
  }
};

// ── 以下は handler から呼ぶ補助（関数宣言なので巻き上げられる）。
// ⚠️ 申込の副作用（メール・Airtable 書込）は handler 内の販売可否判定より後にしか起きない。
/** SendGrid で 1 通送る。失敗は例外 */
async function sendMail(data) {
  const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.SENDGRID_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(data)
  });
  if (!res.ok) throw new Error(`sendgrid_${res.status}`);
}

function simpleMail({ to, subject, html }) {
  return {
    mail_settings: TRANSACTIONAL_MAIL_SETTINGS,
    personalizations: [{ to: [{ email: to }], subject }],
    from: { email: FROM_EMAIL, name: 'KEIBA Analytics' },
    content: [{ type: 'text/html', value: html }],
    tracking_settings: { click_tracking: { enable: false }, open_tracking: { enable: false } },
  };
}

/**
 * 未ログインの申込（既存のお客様）を、そのアドレスの持ち主に確定してもらうメール。
 * ⚠️ リンクを開くだけでは確定しない（確定画面のボタンで POST する）。
 */
function buildOwnerConfirmationMail({ email, confirmUrl, productName, transferDate, transferAmount }) {
  const amount = Number.parseInt(transferAmount, 10);
  return simpleMail({
    to: email,
    subject: '【ご確認のお願い】お申し込み内容の確定 - KEIBA Analytics',
    html: `<!DOCTYPE html><html><head><meta charset="UTF-8"></head>
<body style="font-family:'Hiragino Sans','Yu Gothic',sans-serif;line-height:1.8;color:#333;">
<div style="max-width:600px;margin:0 auto;padding:20px;">
  <h2 style="margin:0 0 16px;">お申し込み内容の確定のお願い</h2>
  <p>このメールアドレスで、銀行振込のお申し込み（入金完了のご報告）を受け付けました。</p>
  <p>このメールアドレスはすでにご登録があるため、<strong>ご本人の確認がとれるまでご登録内容には反映していません</strong>。
  下のボタンから内容をご確認のうえ「確定する」を押してください。</p>
  <ul>
    <li>商品: ${escapeHtml(customerProductName(productName))}</li>
    <li>振込完了日: ${escapeHtml(transferDate)}</li>
    <li>振込金額: ${Number.isFinite(amount) ? `¥${amount.toLocaleString()}` : '-'}</li>
  </ul>
  <p style="margin:24px 0;"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;padding:12px 24px;background:#3b82f6;color:#fff;border-radius:8px;text-decoration:none;">お申し込み内容を確認して確定する</a></p>
  <p style="font-size:0.9rem;color:#475569;">このリンクの有効期限は 7 日間です。お心当たりがない場合は、このメールを破棄してください（ご登録内容は変更されません）。<br>
  ログイン中にお申し込みいただくと、この確認は不要です。</p>
  <p style="font-size:0.9rem;color:#475569;">ご不明な点は <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> までお問い合わせください。</p>
</div></body></html>`,
  });
}

/**
 * 確定画面（/bank-transfer/confirm/）からの操作。トークンを持つ人＝そのアドレスの受信者だけが行える。
 * 応答に顧客のメールアドレス・recordId を含めない。
 */
async function handleOwnerAction({ action, token, headers, event }) {
  const respond = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
  const EXPIRED = {
    success: false, code: 'expired',
    error: 'このリンクは有効期限が切れたか、すでに確定済みです。お手数ですがお問い合わせください。',
  };
  const UNAVAILABLE = {
    success: false, code: 'unavailable',
    error: 'ただいま確定できませんでした。時間をおいてもう一度お試しください。',
  };
  if (!isWellFormedToken(token)) return respond(404, EXPIRED);
  const redisCmd = makeRedisCmd(process.env);
  const KEY = process.env.AIRTABLE_API_KEY;
  const BASE = process.env.AIRTABLE_BASE_ID;
  if (!redisCmd || !KEY || !BASE) return respond(503, UNAVAILABLE);

  try {
    if (action === OWNER_ACTION.PREVIEW) {
      const p = await readPendingApplication({ redisCmd, token });
      if (!p) return respond(404, EXPIRED);
      return respond(200, { success: true, application: describePendingForOwner(p) });
    }
    if (action === OWNER_ACTION.CANCEL) {
      await deletePendingApplication({ redisCmd, token });
      return respond(200, { success: true, cancelled: true });
    }

    // ── 確定 ── 1 回限り（GETDEL）。反映に失敗したときだけ戻す
    const p = await takePendingApplication({ redisCmd, token });
    if (!p) return respond(404, EXPIRED);
    const restore = async () => {
      try { await restorePendingApplication({ redisCmd, token, payload: p }); } catch { /* 戻せないだけ */ }
    };

    const recUrl = `https://api.airtable.com/v0/${BASE}/Customers/${encodeURIComponent(p.recordId)}`;
    const recRes = await fetch(recUrl, { headers: { Authorization: `Bearer ${KEY}` } });
    if (!recRes.ok) { await restore(); return respond(503, UNAVAILABLE); }
    const rec = await recRes.json();
    const fields = rec?.fields || {};
    // 申込後にレコードのアドレスが変わっていたら反映しない（別の方のレコードになっている）
    if (String(fields.Email || '').trim().toLowerCase() !== p.email) {
      console.warn('🚫 [bank-transfer confirm] レコードのアドレスが申込時と異なるため反映しません');
      return respond(409, EXPIRED);
    }
    // すでにお持ちの商品は確定時点の権利で判定する（申込時には申込者へ明かさない）
    const dup = resolveDuplicatePurchase({
      planName: p.planName, planType: p.planType,
      entitlements: resolveEntitlements(fromAirtableFields(fields), Date.now()),
      currentPlanType: fields.PlanType || null,
      currentExpiration: fields['有効期限'] || fields.ExpiryDate || null,
    });
    if (dup.blocked) {
      return respond(409, { success: false, code: dup.reason, error: dup.message });
    }

    const updateFields = buildApplicationFields({
      currentStatus: fields.Status || null,
      currentPaymentMethod: fields.PaymentMethod || null,
      fullName: p.fullName,
      planName: p.planName,
      planType: p.planType,
      amount: p.amount,
    });
    const patchRes = await fetch(recUrl, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: updateFields, typecast: true }),
    });
    if (!patchRes.ok) {
      console.error('❌ [bank-transfer confirm] Airtable update failed:', patchRes.status);
      await restore();
      return respond(503, UNAVAILABLE);
    }
    console.log('✅ [bank-transfer confirm] 本人の確定により申込内容を反映');

    const fm = await recordPaymentApplication({
      recordId: p.recordId, planName: p.planName, planType: p.planType, env: process.env, nowMs: Date.now(),
    });
    console.log('📊 [bank-transfer confirm] 決済ファネル（申込受理）:', { counted: fm.counted, reason: fm.reason });
    await saveBankPayer({
      recordId: p.recordId, planName: p.planName, planType: p.planType,
      transferName: p.transferName, transferDate: p.transferDate, amount: p.amount, event,
    });

    // 管理者へ「本人確認済み・入金確認できる状態」を知らせる（失敗しても確定は戻さない）
    if (process.env.SENDGRID_API_KEY) {
      await sendWithRetry(sendMail, simpleMail({
        to: ADMIN_EMAIL,
        subject: `【本人確認済み】入金完了報告 ${p.email} - ${p.productName}`,
        html: `<p>未ログインで届いた入金完了報告を、お客様がメールのリンクから確定しました。Airtable の申込内容（Requested*）へ反映済みです。入金を確認のうえ PaymentConfirmed を押してください。</p>
<ul><li>メール: ${escapeHtml(p.email)}</li><li>お名前: ${escapeHtml(p.fullName)}</li><li>商品: ${escapeHtml(p.productName)}</li>
<li>振込完了日: ${escapeHtml(p.transferDate)}</li><li>振込金額: ${escapeHtml(p.transferAmount)}</li><li>振込名義人: ${escapeHtml(p.transferName)}</li>
<li>申込金額（サーバー確定）: ${Number.isFinite(p.amount) ? p.amount : '-'}</li></ul>`,
      }), 'bank-transfer', 'owner_confirmed');
    }
    return respond(200, {
      success: true,
      message: 'お申し込み内容を確定しました。入金を確認でき次第、ご案内のメールをお送りします。',
    });
  } catch (e) {
    console.error('❌ [bank-transfer confirm] error:', String(e && e.message).slice(0, 120));
    return respond(503, UNAVAILABLE);
  }
}
