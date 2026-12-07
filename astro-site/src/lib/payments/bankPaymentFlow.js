/**
 * bankPaymentFlow.js — 銀行振込の「申込」と「入金確認」で Airtable に書く値の単一源。
 * ランタイム非依存・純粋関数（Airtable / fetch / Date.now に依存しない）。
 *
 * 設計の要点:
 * - 申込時点では有料権限に関わるフィールド（プラン / PlanType / 有効期限 / Status=active）を
 *   一切書かない。申込内容は Requested* に退避する。
 * - 昇格は PaymentConfirmed を起点にした confirm-bank-payment.js だけが行う。
 * - 有効期限は「入金確認日（JST）」基準で計算する。手入力させない。
 *
 * 対応する Airtable Customers フィールド（2026-07-10 追加、Meta API で存在確認済み）:
 *   RequestedPlan (singleLineText) / RequestedPlanType (singleLineText)
 *   RequestedAmount (number, precision=0) / PaymentConfirmed (checkbox)
 */

import { normalizePlan } from '../auth/planNormalization.js';

/** Lifetime プランの有効期限（永久アクセス）。 */
export const LIFETIME_EXPIRATION = '2099-12-31';

/** 正規 PlanType。bank-transfer-application.js の判定結果と揃える。 */
export const PLAN_TYPES = Object.freeze(['Monthly', 'Annual', 'Lifetime']);

/**
 * Date を JST の暦日 {y, m, d} に分解する。
 * 既存実装の `toISOString().split('T')[0]` は UTC 基準のため、JST 00:00〜09:00 に
 * 実行すると前日の日付になる。ここでは必ず JST の暦日を使う。
 * @param {Date} date
 */
function toJstParts(date) {
  // UTC+9 へずらしてから UTC ゲッタで読むと JST の暦日が得られる
  const shifted = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth(), // 0-indexed
    d: shifted.getUTCDate(),
  };
}

/** {y, m(0-indexed), d} を YYYY-MM-DD へ。日が月末を超える場合は呼び出し側で正規化済みであること。 */
function formatYmd({ y, m, d }) {
  const mm = String(m + 1).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${y}-${mm}-${dd}`;
}

/**
 * JST の暦日を 'YYYY-MM-DD' で返す。
 *
 * ⚠️ `toISOString().slice(0,10)` は **UTC 基準**なので、JST 00:00〜09:00 に実行すると
 *    前日になる。「今日」を扱う判定（入金日が未来でないか 等）は必ずこれを使う。
 *
 * @param {Date} date
 * @returns {string} 'YYYY-MM-DD'（JST）
 */
export function jstDateString(date) {
  return formatYmd(toJstParts(date));
}

/**
 * JST の暦日で「n ヶ月後」を返す（YYYY-MM-DD）。
 * 月末の繰り上がり（1/31 + 1ヶ月）は月末日に丸める（3/3 ではなく 2/28 or 2/29）。
 * @param {Date} baseDate 基準日時（入金確認日時）
 * @param {number} months 加算する月数（12 で 1 年）
 */
export function addMonthsJst(baseDate, months) {
  const { y, m, d } = toJstParts(baseDate);
  const targetY = y + Math.floor((m + months) / 12);
  const targetM = ((m + months) % 12 + 12) % 12;
  // 対象月の日数（翌月0日 = 当月末日）。UTC で計算しても暦日数は同じ
  const daysInTargetMonth = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate();
  return formatYmd({ y: targetY, m: targetM, d: Math.min(d, daysInTargetMonth) });
}

/**
 * JST の暦日で「1年後」を返す（YYYY-MM-DD）。
 * 2/29 + 1年 は 2/28 に丸める（setFullYear の 3/1 繰り上がりを踏襲しない）。
 * @param {Date} baseDate 入金確認日時
 */
export function addOneYearJst(baseDate) {
  return addMonthsJst(baseDate, 12);
}

/**
 * PlanType から有効期限（YYYY-MM-DD）を求める。判定不能なら null（=呼び出し側で fail closed）。
 * @param {string} planType 'Monthly' | 'Annual' | 'Lifetime'
 * @param {Date} confirmedAt 入金確認日時
 * @returns {string|null}
 */
export function computeExpiration(planType, confirmedAt) {
  const t = String(planType || '').trim().toLowerCase();
  if (t === 'lifetime') return LIFETIME_EXPIRATION;
  if (t === 'annual') return addOneYearJst(confirmedAt);
  if (t === 'monthly') return addMonthsJst(confirmedAt, 1);
  return null;
}

/**
 * 有効期限の起点（更新時の残日数の繰り越し）。
 *
 * /pricing・更新案内メールの約束「再度お振込みいただくことで延長できます」に合わせ、
 * **同じプランを継続中の会員**が期限前に振り込んだ場合は、入金確認日ではなく
 * 現在の有効期限から延長する（期限 7 日前の更新で 7 日を失わない）。
 *
 * 繰り越す条件（すべて満たすときだけ。どれかが欠ければ入金確認日起点＝従来どおり）:
 *   - 現在の Status が active
 *   - 現在のプランと申込プランの正規値が同じ（Light→Premium 等の切替は繰り越さない）
 *   - 現在の有効期限が YYYY-MM-DD で、永久（2099-12-31）ではなく、入金確認日（JST）より後
 *
 * @param {object} p
 * @param {Date} p.confirmedAt 入金確認日時
 * @param {string|null} [p.requestedPlan]
 * @param {string|null} [p.currentStatus]
 * @param {string|null} [p.currentPlan]
 * @param {string|null} [p.currentExpiration] 現在の 有効期限（'YYYY-MM-DD'）
 * @returns {{ base: Date, carriedFrom: string|null }}
 */
export function renewalBaseDate({ confirmedAt, requestedPlan, currentStatus, currentPlan, currentExpiration }) {
  const fallback = { base: confirmedAt, carriedFrom: null };
  if (!isActiveStatus(currentStatus)) return fallback;
  const requested = normalizePlan(String(requestedPlan || '').trim());
  if (!requested || requested !== normalizePlan(String(currentPlan || '').trim())) return fallback;
  const exp = String(currentExpiration || '').trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(exp);
  if (!m || exp === LIFETIME_EXPIRATION) return fallback;
  if (exp <= jstDateString(confirmedAt)) return fallback;
  // 有効期限日の JST 00:00（toJstParts で読み戻すと同じ暦日になる）
  const base = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 9 * 60 * 60 * 1000);
  if (Number.isNaN(base.getTime()) || jstDateString(base) !== exp) return fallback;
  return { base, carriedFrom: exp };
}

/** Airtable の Status が「有料稼働中」か。 */
export function isActiveStatus(status) {
  return String(status || '').trim().toLowerCase() === 'active';
}

/**
 * 申込フォーム送信時に Airtable へ書くフィールドを組み立てる。
 *
 * **有料権限に関わるフィールドは一切含めない。**
 * - 既存 active 会員: Status を触らない → Light active のまま維持
 * - 新規 / 非 active: Status='pending' → auth-user.js の pending ガードで Free 扱い
 *
 * 退会フラグのリセットは承認時（buildConfirmationFields）へ移した。
 * 未入金の申込だけで退会申請が取り消されるのを防ぐため。
 *
 * @param {object} input
 * @param {string|null} input.currentStatus 既存レコードの Status（新規なら null）
 * @param {string} input.fullName
 * @param {string} input.planName 正規化済みプラン名（例 'Premium'）
 * @param {string} input.planType 'Monthly' | 'Annual' | 'Lifetime'
 * @param {number|null} input.amount 振込金額（円）
 * @param {boolean} [input.isNewRecord] create パスかどうか
 * @param {string} [input.email] create パスで必須
 * @returns {Record<string, unknown>}
 */
/**
 * Premium Plus の対象日を書き込む Airtable フィールド名。
 * ⚠️ **本番に未作成のうちは書かない**（422 になる）。`SaleTargetDate` を作成後、
 *    env `PREMIUM_PLUS_SALE_DATE_FIELD_READY=1` を立てて初めて書き込む。
 */
export const SALE_TARGET_DATE_FIELD = 'SaleTargetDate';

/** schema が用意できているか（未設定なら書かない = 既存挙動のまま） */
export function isSaleDateFieldEnabled(env = {}) {
  return String(env.PREMIUM_PLUS_SALE_DATE_FIELD_READY || '') === '1';
}

/** 外部の定期課金を持つ支払い方法（申込で上書きしない） */
export const SUBSCRIPTION_PAYMENT_METHODS = new Set(['paypal', 'paddle', 'stripe']);

export function buildApplicationFields({
  currentStatus,
  fullName,
  planName,
  planType,
  amount,
  isNewRecord = false,
  email,
  /** Premium Plus の対象日（'YYYY-MM-DD'）。**構造化項目として保存する** */
  saleTargetDate = null,
  /** schema 準備済みか。未準備なら書かない */
  saleDateFieldReady = false,
  /** 今の支払い方法（Customers.PaymentMethod）。定期課金中なら書き換えない */
  currentPaymentMethod = null,
}) {
  const fields = {
    '氏名': fullName,
    'PaymentMethod': 'Bank Transfer',
    'RequestedPlan': planName,
    'RequestedPlanType': planType,
    // 前回の承認済みフラグを落とす。これで MK は今回の申込に対して 1 回チェックするだけでよい
    'PaymentConfirmed': false,
  };

  // PayPal・Paddle・Stripe の定期課金をお持ちの会員は、支払い方法を上書きしない。
  // 上書きするとマイページの契約管理（解約ボタン）が消え、外部の定期課金だけが続いて二重課金になる。
  if (SUBSCRIPTION_PAYMENT_METHODS.has(String(currentPaymentMethod || '').trim().toLowerCase())) {
    delete fields['PaymentMethod'];
  }

  if (Number.isFinite(amount)) fields['RequestedAmount'] = amount;
  // 対象日は**構造化項目**として保存する（商品名の文字列だけに頼らない）。
  // 未作成の本番で 422 を出さないよう env で gate する。
  if (saleDateFieldReady && typeof saleTargetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(saleTargetDate)) {
    fields[SALE_TARGET_DATE_FIELD] = saleTargetDate;
  }

  if (isNewRecord) {
    fields['Email'] = email;
    fields['Source'] = 'nankan-analytics';
    fields['Status'] = 'pending';
    return fields;
  }

  // 既存 active 会員は Status を据え置く（Light active のまま）。
  // それ以外（free / expired / cancelled 等）は pending にして入金確認待ちにする。
  if (!isActiveStatus(currentStatus)) fields['Status'] = 'pending';

  return fields;
}

/** これ以降の有効期限は永久（買い切り）とみなす */
const PERMANENT_EXPIRATION_FROM = '2099-01-01';

/**
 * 買い切り（永久）の会員か。`PlanType=Lifetime`、または有効期限が永久（2099 年以降）。
 *
 * ⚠️ 本番の Customers では、買い切りの会員も `PlanType` が `Monthly` のまま、有効期限 `2099-12-31` だけで
 *    買い切りを表しているレコードがある（2026-12-07 の読み取り確認）。PlanType だけで判定しない。
 *
 * @param {{ planType?: string|null, expiration?: string|null }} p
 */
export function isPermanentMembership({ planType = null, expiration = null } = {}) {
  if (String(planType || '').trim().toLowerCase() === 'lifetime') return true;
  const exp = String(expiration || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp >= PERMANENT_EXPIRATION_FROM;
}

/** Light より上位の有料プラン（canonical）。三連複は買い切りの追加権で、ここでは Premium 本体の扱い。 */
const HIGHER_THAN_LIGHT = new Set([
  'premium', 'premium-predictions', 'premium-sanrenpuku', 'premium-combo', 'premium-plus',
]);

/**
 * 有効な上位プラン・買い切りを、申込の内容で下げようとしているか（入金確認の最後の砦）。
 *
 * 2026-12-07: Premium 買い切り（PlanType=Lifetime・有効期限 2099-12-31）の会員が Premium 年払いを申し込むと、
 * 入金確認で PlanType が Annual になり、有効期限が 1 年後へ縮んだ（買い切りの権利が消える）。
 * 有効な Premium 会員の Light 申込も、入金確認で Light に下がる。
 * 申込側（resolveDuplicatePurchase）で止めるが、ここでも下げない。
 *
 * 下げると扱うもの:
 *   - 有効な上位プラン（Premium 等）の会員の Light 申込
 *   - 有効な Premium 買い切り（PlanType=Lifetime または有効期限が永久）の会員の、期間のある Premium 申込（月払い・年払い）
 * 「有効」= Status が active かつ 有効期限が入金確認日（JST）以降、または期限が空・永久。
 *
 * @param {{ requestedPlan?: string|null, requestedPlanType?: string|null, confirmedAt: Date,
 *   current?: {status?: string|null, plan?: string|null, planType?: string|null, expiration?: string|null}|null }} p
 * @returns {boolean}
 */
export function isLowerThanActivePlan({ requestedPlan, requestedPlanType = null, confirmedAt, current = null }) {
  const requested = normalizePlan(String(requestedPlan || '').trim());
  if (!current || !isActiveStatus(current.status)) return false;
  if (!HIGHER_THAN_LIGHT.has(normalizePlan(String(current.plan || '').trim()))) return false;
  const currentLifetime = isPermanentMembership({ planType: current.planType, expiration: current.expiration });
  const requestedLifetime = String(requestedPlanType || '').trim().toLowerCase() === 'lifetime';
  const lowers = requested === 'light'
    || (currentLifetime && !requestedLifetime && (requested === 'premium' || requested === 'premium-predictions'));
  if (!lowers) return false;
  const exp = String(current.expiration || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) return true; // 期限が空 = 期限なし（有効）
  return exp >= jstDateString(confirmedAt);
}

/** 入金確認メールに出す三連複 買い切りの商品名 */
export const SANRENPUKU_LIFETIME_EMAIL_PLAN = '三連複 買い切り';

/**
 * 入金確認メールに出す プラン / お支払い区分 / ご利用期間 の値。
 *
 * 三連複の買い切りは `プラン` / `PlanType` / `有効期限` を書かない（Premium 本体を変えない）ため、
 * 書いたフィールドをそのまま出すと「プラン undefined／お支払い区分 undefined／null まで」になる（2026-12-07）。
 * 三連複は商品名と買い切り（永久アクセス）を出す。
 *
 * @param {{fields?: Record<string, unknown>, expiration?: string|null, sanrenpuku?: boolean}|null} confirmation
 * @returns {{ plan: string, planType: string, expiration: string|null }}
 */
export function confirmationEmailView(confirmation) {
  const f = confirmation?.fields || {};
  const sanrenpuku = confirmation?.sanrenpuku === true
    || (f['LifetimeSanrenpuku'] === true && !f['プラン']);
  if (sanrenpuku) {
    return { plan: SANRENPUKU_LIFETIME_EMAIL_PLAN, planType: 'Lifetime', expiration: null };
  }
  return { plan: f['プラン'], planType: f['PlanType'], expiration: confirmation?.expiration ?? null };
}

/**
 * 入金確認（PaymentConfirmed チェック）時に Airtable へ書くフィールドを組み立てる。
 *
 * 冪等性: RequestedPlan が空なら null を返す。呼び出し側は「何もせず管理者へ通知」する。
 * これにより (a) フォーム未経由の申込を推測で昇格させない (b) PaymentConfirmed の
 * 再チェックで有効期限が二重に延長されない（承認時に Requested* をクリアするため）。
 *
 * 二重メール防止: PaymentEmailSent=true をここで立てる。Status pending→active で発火する
 * 既存 Automation (send-payment-confirmation-auto.js) は PaymentEmailSent=true を見て
 * 再送信をスキップするため、メールは常に 1 通になる。
 *
 * @param {object} input
 * @param {string|null} input.requestedPlan
 * @param {string|null} input.requestedPlanType
 * @param {Date} input.confirmedAt 入金確認日時（有効期限の基準）
 * @param {{status?: string|null, plan?: string|null, planType?: string|null, expiration?: string|null}|null} [input.current]
 *   承認前のレコードの Status / プラン / PlanType / 有効期限。同じプランの継続なら残日数を繰り越す。
 *   有効な上位プラン・買い切りを下げる申込なら null（isLowerThanActivePlan）
 * @returns {{fields: Record<string, unknown>, expiration: string, carriedFrom?: string|null}|null}
 */
export function buildConfirmationFields({ requestedPlan, requestedPlanType, confirmedAt, current = null }) {
  const plan = String(requestedPlan || '').trim();
  if (!plan) return null; // plan は必須（fail closed）

  const canonical = normalizePlan(plan); // 大小/別名/全角を正規化。不明は null。

  // ── 三連複（買い切り永久権）の追加付与 ──────────────────────────
  // 新規三連複申込 = RequestedPlan 'Premium Sanrenpuku'（canonical premium-sanrenpuku）。
  // 旧 Premium Combo（canonical premium-combo）も互換で同扱い。**exact な canonical 一致のみ**許可し、
  // 広い部分一致（/sanrenpuku|combo/ 等）では判定しない。planType は不要（Premium 本体の PlanType を
  // 変えないため、三連複判定を planType 必須ガードより前に置く）。
  //
  // 🚫 メール関連フィールドは一切書かない。権限付与成功 ≠ メール送信成功。
  //    メール未送信で PaymentEmailSent=true を書く欠陥（過去に緊急 revert 済み）を再導入しない。
  if (canonical === 'premium-sanrenpuku' || canonical === 'premium-combo') {
    return {
      expiration: null, // 有効期限は変更しない
      sanrenpuku: true,
      fields: {
        'LifetimeSanrenpuku': true,
        // 冪等性: 申込内容をクリア（PaymentConfirmed は true のまま）
        'RequestedPlan': '',
        'RequestedPlanType': '',
        'RequestedAmount': null,
        // ※ プラン / PlanType / 有効期限 / PaidAt / Status / WithdrawalRequested /
        //    PaymentEmailSent 等のメール状態は意図的に一切書かない。
      },
    };
  }

  // ── 通常の Light / Premium 購入（会員ランク付与）──────────────
  const planType = String(requestedPlanType || '').trim();
  if (!planType) return null;  // 通常購入は PlanType 必須
  if (!canonical) return null; // 不明プランは fail closed（旧: verbatim 書込のリスクを排除）
  // 有効な上位プラン・買い切りを下げない（呼び出し側は昇格せず管理者へ通知する）
  if (isLowerThanActivePlan({ requestedPlan: plan, requestedPlanType: planType, confirmedAt, current })) return null;

  // 同じプランの継続なら現在の有効期限から延長する（残日数の繰り越し・renewalBaseDate）。
  // PaidAt は実際の入金確認日時のまま。
  const { base: expirationBase, carriedFrom } = renewalBaseDate({
    confirmedAt,
    requestedPlan: plan,
    currentStatus: current?.status,
    currentPlan: current?.plan,
    currentExpiration: current?.expiration,
  });
  const expiration = computeExpiration(planType, expirationBase);
  if (!expiration) return null; // PlanType が判定不能 → 昇格しない

  return {
    expiration,
    carriedFrom,
    fields: {
      'プラン': plan,
      'PlanType': planType,
      'Status': 'active',
      '有効期限': expiration,
      'PaidAt': confirmedAt.toISOString(),
      // 銀行振込の Light / Premium は常に**両会場**。Stripe の中央版・南関版（VenueAccess=jra|nankan）
      // から年払い等へ移った会員が会場限定のまま残らないよう、空（=両会場）へ戻す（2026-10-02〜）。
      'VenueAccess': '',
      // 既存 Automation の二重送信ガードを踏ませる（メールは confirm 側で送る）
      'PaymentEmailSent': true,
      // 新規プラン購入時に退会フラグをリセット（申込時ではなく入金確認時に行う）
      'WithdrawalRequested': false,
      'WithdrawalDate': null,
      'WithdrawalReason': null,
      // 再チェックによる二重延長を防ぐため申込内容をクリア。
      // PaymentConfirmed は true のまま残す（承認済みの痕跡 / Automation の再発火も起きない）。
      // 次回の申込時に buildApplicationFields が false へ戻す。
      'RequestedPlan': '',
      'RequestedPlanType': '',
      'RequestedAmount': null,
    },
  };
}
