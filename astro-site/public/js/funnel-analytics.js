/**
 * funnel-analytics.js — 有料化ファネルの計測（GA4 へ送るのはこのファイルだけ）
 *
 * ## なぜ要るか（2026-09-18 MK 確定）
 *
 * GA4 は `BaseLayout.astro` で全ページに入っている（測定 ID を持つのは
 * **BaseLayout の 1 か所だけ**。ここには書かない）。しかし
 * **カスタムイベントが 1 つも無かった**。見えるのは page_view だけなので、
 *
 *   流入 → 無料予想 → /results-showcase/ → /pricing/ → 申込
 *
 * の **最後の 1 段だけが観測できない**。申込はモーダルの中で起きて URL が
 * 変わらないため、page_view では「申込を始めた」と「申込が通った」を区別できない。
 *
 * | 段 | 何で見るか |
 * |---|---|
 * | 無料予想 / results-showcase / pricing 到達 | **page_view**（URL で判別できるのでイベントを増やさない）|
 * | 申込開始 | `application_start`（申込モーダルが開いた）|
 * | 申込成功 | `application_submitted`（**サーバーが受理を返した後だけ**）|
 * | 申込開始と成功の間の段 | `bank_info_copy`（振込先をコピーした）/ `bank_report_submit`（報告を送信した・受理の前）（2026-12-16 追加・下の bankTransferStep）|
 * | 無料会員登録の完了 | `sign_up`（GA4 推奨イベント。**サーバーが新規登録を返したときだけ**・2026-09-29 追加）|
 * | カード決済の途中の段 | `card_checkout_click` / `card_checkout_email_form` / `card_checkout_blocked` / `card_checkout_error` / `pricing_card_link_click`（2026-10-22 追加・下の cardCheckoutStep）|
 * | 無料会員登録ページの途中の段 | `free_signup_form_start` / `free_signup_input_error` / `free_signup_email_mismatch` / `free_signup_submit` / `free_signup_existing_free` / `free_signup_paid_member` / `free_signup_denied` / `free_signup_error`（2026-10-27 追加・下の freeSignupStep）|
 *
 * ## なぜページごとに書かないのか
 *
 * `openBankModal` と申込フォームは **13 ページにコピペで散在**している
 * （過去に「15 ページだけ直し漏れて全部 400 で失敗」という事故が起きている）。
 * `campaign-price.js` と同じやり方で、**ここ 1 か所**で既存の関数を包む。
 * ページ側のコードは触らない（`dashboard.astro` だけは成功画面の共通処理を
 * 使っていないので、そこにだけ 1 行置く）。
 *
 * ## 絶対に守ること
 *
 * 1. **ボタンのクリックを「申込成功」にしない。**
 *    `application_submitted` は `bank-transfer-application` が受理を返した
 *    後の画面（成功画面の表示）からしか出ない。
 * 2. **入金確認（課金の確定）ではない。** 入金確認は Airtable の手作業で
 *    ブラウザには届かない。このイベントは「申込フォームの受理」まで。
 * 3. **個人を送らない。** 送る値は下の**閉じた語彙**だけ。氏名・メール・会員 ID・
 *    金額・振込日は受け取っても捨てる。構造的に混入しない形にしてある。
 *
 * ## GA4 管理画面側（コードではできないこと）
 *
 * カスタム ディメンション `plan` / `plan_type` の登録とキーイベント指定は
 * 管理画面の作業。未登録でもイベントは届く（探索でパラメータが使えないだけ）。
 * 手順は `astro-site/docs/GA4_CONVERSION_FUNNEL.md`。
 */
(function (global) {
  'use strict';

  /**
   * 送ってよいプラン名（**閉じた語彙**）。
   *
   * ⚠️ ここに無い文字列はすべて `'other'` に落とす。画面の商品名をそのまま
   *    送る作りにすると、将来だれかが商品名へ氏名やメールを混ぜた瞬間に
   *    GA4 へ流れる。「知っている名前だけ通す」ことで PII 混入を**設計で**塞ぐ。
   */
  var PLAN_LABELS = ['Premium Plus', 'Premium Sanrenpuku', 'Premium', 'Light', 'other'];
  var PLAN_TYPE_LABELS = ['Monthly', 'Annual', 'Lifetime'];

  /** 申込成功と見なす申請種別（`SubmissionResult` の history.type）。 */
  var APPLICATION_HISTORY_TYPE = 'bank-transfer';

  /**
   * 画面の商品名 → GA4 のプラン名。
   *
   * ⚠️ 判定順は変えないこと。`Premium Plus` と `Premium Sanrenpuku` は
   *    どちらも "Premium" を含むので、**細かい方から先に**見る。
   */
  function planLabel(planName) {
    var s = String(planName == null ? '' : planName);
    if (/premium\s*plus/i.test(s)) return 'Premium Plus';
    if (/sanrenpuku|三連複/i.test(s)) return 'Premium Sanrenpuku';
    if (/premium|プレミアム/i.test(s)) return 'Premium';
    if (/light|ライト|standard/i.test(s)) return 'Light';
    return 'other';
  }

  /**
   * 支払い期間 → GA4 の plan_type。
   *
   * `openBankModal(planName, amount)` のように **planType を渡さない呼び出し**が
   * 実在する（archive-sanrenpuku-all / sanrenpuku-demo / withdrawal-upsell）。
   * 申込成功側は商品名（`Premium Annual - Campaign (¥44,820/年)` の形）しか
   * 持っていない。どちらからも読めなければ Monthly
   * （`derivePlanFromProductName` の既定と揃える）。
   */
  function planTypeLabel(planType, planName) {
    var t = String(planType == null ? '' : planType).toLowerCase();
    if (t === 'lifetime') return 'Lifetime';
    if (t === 'annual') return 'Annual';
    if (t === 'monthly') return 'Monthly';
    var s = String(planName == null ? '' : planName);
    if (/lifetime|買い切り|永久/i.test(s)) return 'Lifetime';
    if (/annual|年払い|\/年/i.test(s)) return 'Annual';
    return 'Monthly';
  }

  // ── 二重送信よけ ────────────────────────────────────────────
  //
  // 申込まわりの処理は 13 ページへコピペで散っており、同じハンドラが二重に
  // 登録されていた事故が過去にある。同じイベント・同じプランが**ごく短時間に**
  // 続いたら 2 通目は捨てる。
  //
  // ⚠️ 「同じ人が 1 分後にもう一度モーダルを開いた」は**本物の再訪**なので
  //    捨てない。ここで潰すのは取りこぼしではなく**事故の重複**だけ。
  var DEDUPE_MS = 2000;

  /**
   * 本番のホストか（決済の begin_checkout / purchase だけに使う）。Deploy Preview（Sandbox 決済）・ローカルの試験購入を
   * 本番 GA4 の売上・購入率に入れない。テストは global.__AK_FUNNEL_HOST で差し替える。
   */
  var PRODUCTION_HOSTS = { 'analytics.keiba.link': 1 };
  function isProductionHost() {
    try {
      var h = global.__AK_FUNNEL_HOST || (global.location && global.location.hostname) || '';
      return PRODUCTION_HOSTS[String(h)] === 1;
    } catch (_) { return false; }
  }
  var lastSent = {};

  function shouldSend(key, now) {
    var prev = lastSent[key];
    if (prev != null && now - prev < DEDUPE_MS) return false;
    lastSent[key] = now;
    return true;
  }

  /** 実際に GA4 へ送る。gtag が無い（未読込・広告ブロック）なら黙って何もしない。 */
  function send(eventName, planName, planType) {
    var params = {
      plan: planLabel(planName),
      plan_type: planTypeLabel(planType, planName)
    };
    var key = eventName + '|' + params.plan + '|' + params.plan_type;
    if (!shouldSend(key, Date.now())) return null;
    try {
      if (typeof global.gtag === 'function') global.gtag('event', eventName, params);
    } catch (e) {
      // 計測の失敗で申込を止めない
    }
    return { event: eventName, params: params };
  }

  /** 申込モーダルが開いた（＝申込開始）。成功ではない。 */
  function applicationStart(planName, planType) {
    return send('application_start', planName, planType);
  }

  /**
   * 申込がサーバーに受理された（＝申込成功）。
   * ⚠️ **必ず** `bank-transfer-application` が受理を返した後から呼ぶこと。
   */
  function applicationSubmitted(planName, planType) {
    return send('application_submitted', planName, planType);
  }

  /**
   * 無料会員の新規登録が完了した（GA4 推奨イベント `sign_up`）。
   *
   * ⚠️ **必ず** `auth-user` が `isNewUser: true` を返した後からだけ呼ぶこと
   *    （既存会員のログイン・ボタンのクリック・送信失敗では呼ばない）。
   * ⚠️ 送るのは `method: 'email'` だけ（閉じた語彙）。メール・会員 ID は送らない。
   */
  function signUpCompleted() {
    if (!shouldSend('sign_up', Date.now())) return null;
    var params = { method: 'email' };
    try {
      if (typeof global.gtag === 'function') global.gtag('event', 'sign_up', params);
    } catch (e) {
      // 計測の失敗で登録を止めない
    }
    return { event: 'sign_up', params: params };
  }

  /**
   * 銀行振込モーダルの途中の段（2026-12-16・KAO 641d2551）。
   *
   * 12/8〜12/15 はモーダルを開いた 11 人のうち報告の受理は 1 人。間の段が無く、
   * 「振込先を見ただけ」「振込先を控えた（振込に進む意思がある）」「送信したが受理されなかった」を
   * 区別できなかった。入力の開始は GA4 の拡張計測 `form_start` で見えるので足さない。
   *
   * - `bank_info_copy`: モーダルの「コピー」を押した（どの欄を何回押しても、開くたびに 1 回）
   * - `bank_report_submit`: 入力検査を通って報告を送信した。`application_submitted` との差 = 受理されなかった数
   *
   * ⚠️ 送るのは開いているプランの閉じた語彙だけ。コピーした文字・入力値・エラー本文は読まない。
   * ⚠️ どちらも**申込成功ではない**（成功は `application_submitted` だけ）。
   */
  var BANK_STEP_EVENTS = { copy: 'bank_info_copy', submit: 'bank_report_submit' };
  var openedPlan = null;
  var copiedPlan = null;

  function bankTransferStep(step) {
    var name = Object.prototype.hasOwnProperty.call(BANK_STEP_EVENTS, step) ? BANK_STEP_EVENTS[step] : null;
    if (!name || !openedPlan) return null;
    if (step === 'copy') {
      if (copiedPlan === openedPlan) return null;
      copiedPlan = openedPlan;
    }
    var params = { plan: openedPlan.plan, plan_type: openedPlan.plan_type };
    if (!shouldSend(name + '|' + params.plan + '|' + params.plan_type, Date.now())) return null;
    try {
      if (typeof global.gtag === 'function') global.gtag('event', name, params);
    } catch (_) {}
    return { event: name, params: params };
  }

  /** 13 ページ共通の部品（`.copy-button`・`#bankTransferForm`）を document で拾う。ページ側は触らない。 */
  function watchBankModal() {
    var d = global.document;
    if (!d || typeof d.addEventListener !== 'function') return;
    d.addEventListener('click', function (e) {
      try {
        var t = e && e.target;
        if (t && t.closest && t.closest('.copy-button') && t.closest('#bankModal')) bankTransferStep('copy');
      } catch (_) {}
    }, true);
    // submit はブラウザの入力検査（必須・チェック）を通ったときだけ発火する
    d.addEventListener('submit', function (e) {
      try {
        if (e && e.target && e.target.id === 'bankTransferForm') bankTransferStep('submit');
      } catch (_) {}
    }, true);
  }

  // ── ページ側のコードを触らずに拾う ──────────────────────────

  /**
   * 既存の `openBankModal` を包む（`campaign-price.js` と同じやり方）。
   * 引数は `(planName, amount, planType)`。**amount は使わない**（送らない）。
   */
  function wrapOpenBankModal() {
    if (typeof global.openBankModal !== 'function' || global.__akFunnelModalWrapped) return false;
    var original = global.openBankModal;
    global.openBankModal = function (planName, amount, planType) {
      var out = original.apply(this, arguments);
      try {
        openedPlan = { plan: planLabel(planName), plan_type: planTypeLabel(planType, planName) };
        applicationStart(planName, planType);
      } catch (e) {}
      return out;
    };
    global.__akFunnelModalWrapped = true;
    return true;
  }

  /**
   * 既存の `SubmissionResult.showSuccessScreen` を包む。
   *
   * この関数は**サーバーが受理を返した分岐からしか呼ばれない**（13 ページ中
   * 12 ページ）。お問い合わせ・退会にも使われているので、
   * `history.type === 'bank-transfer'` のときだけ申込成功として数える。
   *
   * ⚠️ `history.details` には**メールアドレスが入っている**。ここで読むのは
   *    `productName` だけで、しかも閉じた語彙へ畳んでから送る。
   */
  function wrapSuccessScreen() {
    var SR = global.SubmissionResult;
    if (!SR || typeof SR.showSuccessScreen !== 'function' || global.__akFunnelSuccessWrapped) return false;
    var original = SR.showSuccessScreen;
    SR.showSuccessScreen = function (opts) {
      var out = original.apply(this, arguments);
      try {
        var h = (opts && opts.history) || {};
        if (String(h.type || '') === APPLICATION_HISTORY_TYPE) {
          var product = (h.details && h.details.productName) || h.label || '';
          applicationSubmitted(product, null);
        }
      } catch (e) {}
      return out;
    };
    global.__akFunnelSuccessWrapped = true;
    return true;
  }

  /**
   * 包む対象はこのファイルより後に定義されることがある
   * （`openBankModal` はページ末尾の is:inline スクリプト）。少しの間だけ待つ。
   */
  function install() {
    var doneModal = wrapOpenBankModal();
    var doneSuccess = wrapSuccessScreen();
    return doneModal && doneSuccess;
  }

  watchBankModal();

  if (!install()) {
    var tries = 0;
    var timer = setInterval(function () {
      if (install() || ++tries > 40) clearInterval(timer);
    }, 100);
    if (global.document && global.document.addEventListener) {
      global.document.addEventListener('DOMContentLoaded', install);
    }
  }

  /** テスト用（本番コードからは使わない）。 */
  function _reset() { lastSent = {}; }

  /**
   * Stripe 月額（2026-10-02〜）。プラン ID は**閉じた語彙**（stripePlans.js の id）だけを通す。
   * - `begin_checkout`: Stripe の決済画面へ遷移する直前（サーバーが URL を返した後）
   * - `purchase`: 決済完了画面で**サーバーが反映済みを返した後**だけ。同じ決済で 2 回送らない
   */
  var STRIPE_PLAN_LABELS = { 'premium': 'Premium', 'premium-jra': 'Premium JRA', 'premium-nankan': 'Premium NANKAN' };
  var STRIPE_PLAN_YEN = { 'premium': 4980, 'premium-jra': 2980, 'premium-nankan': 2980 };
  /** PayPal（2026-10-15〜）・Paddle（2026-11-02〜）の定期課金: 月額 3 本は Stripe と同じ商品・年額 2 本（paypalSubscriptionCore.SUBSCRIPTION_PLANS）。 */
  var ANNUAL_PLAN_LABELS = { 'premium-annual': 'Premium Annual', 'premium-annual-light': 'Premium Annual Light' };
  var ANNUAL_PLAN_YEN = { 'premium-annual': 49800, 'premium-annual-light': 44820 };
  var PAYMENT_METHODS = { stripe: 'stripe', paypal: 'paypal', paddle: 'paddle' };

  /** サーバーが返した実際の請求額（特別価格・2026-11-11）。整数の円で、表の通常価格を超えない値だけ使う（それ以外は表の値）*/
  function withValue(params, valueYen) {
    var v = Number(valueYen);
    if (Number.isInteger(v) && v > 0 && (!params.value || v <= params.value)) {
      if (v < params.value) params.discount = params.value - v;
      params.value = v;
    }
    return params;
  }

  function stripeParams(planId, method) {
    var m = PAYMENT_METHODS[method] || 'stripe';
    if (m !== 'stripe' && ANNUAL_PLAN_LABELS[planId]) {
      return { plan: ANNUAL_PLAN_LABELS[planId], plan_type: 'Annual', payment_method: m, currency: 'JPY', value: ANNUAL_PLAN_YEN[planId] };
    }
    var label = STRIPE_PLAN_LABELS[planId] || 'other';
    return { plan: label, plan_type: 'Monthly', payment_method: m, currency: 'JPY', value: STRIPE_PLAN_YEN[planId] || 0 };
  }

  function checkoutStart(planId, method, valueYen) {
    try {
      if (!isProductionHost()) return;
      if (typeof global.gtag === 'function') global.gtag('event', 'begin_checkout', withValue(stripeParams(planId, method), valueYen));
    } catch (_) {}
  }

  function purchaseCompleted(planId, sessionId, method, valueYen) {
    try {
      // 試験購入（Deploy Preview の Sandbox・ローカル E2E）を本番の売上・購入率に混ぜない（2026-11-11: 10/22 の E2E 53 件が混入していた）
      if (!isProductionHost()) return;
      var key = 'ak_purchase_sent:' + String(sessionId || '').slice(0, 80);
      try { if (global.sessionStorage && global.sessionStorage.getItem(key)) return; } catch (_) {}
      var params = withValue(stripeParams(planId, method), valueYen);
      // transaction_id は Stripe の決済セッション ID / PayPal の購読 ID（個人情報ではない・重複計上の防止）
      params.transaction_id = String(sessionId || '').slice(0, 80);
      if (typeof global.gtag === 'function') global.gtag('event', 'purchase', params);
      try { if (global.sessionStorage) global.sessionStorage.setItem(key, '1'); } catch (_) {}
    } catch (_) {}
  }

  /**
   * 料金ページのクレジットカード決済の途中の段（2026-10-22・PRICING_CONV_2026_10）。
   *
   * `begin_checkout` はサーバーが決済画面の URL を返した**後**にしか出ない。そのため
   * 「カードのボタンを押した」「未ログインでメールアドレス入力を求められた」
   * 「サーバーに断られた」「通信に失敗した」の各段で何人が止まったかが見えなかった。
   *
   * ⚠️ イベント名を段ごとに分ける（パラメータ `step` にすると GA4 管理画面で
   *    カスタム ディメンションを登録するまで標準レポートで分けられない）。
   * ⚠️ 送るのは `plan` / `plan_type`（登録済みのカスタム ディメンション）だけ。
   *    メールアドレス・金額・エラー本文は受け取らない（送りようがない）。
   * ⚠️ どれも**申込成功・購入ではない**（購入は `purchase` だけ）。
   */
  var CARD_STEP_EVENTS = {
    click: 'card_checkout_click',
    email_form: 'card_checkout_email_form',
    blocked: 'card_checkout_blocked',
    error: 'card_checkout_error',
    section_link: 'pricing_card_link_click'
  };

  function cardCheckoutStep(planId, step) {
    var name = Object.prototype.hasOwnProperty.call(CARD_STEP_EVENTS, step) ? CARD_STEP_EVENTS[step] : null;
    if (!name) return null;
    var params = {};
    if (planId) {
      var p = stripeParams(planId, 'paypal');
      params.plan = p.plan;
      params.plan_type = p.plan_type;
    }
    if (!shouldSend(name + '|' + (params.plan || ''), Date.now())) return null;
    try {
      if (typeof global.gtag === 'function') global.gtag('event', name, params);
    } catch (_) {}
    return { event: name, params: params };
  }

  /**
   * 無料予想 → Premium の段（2026-11-11 MK 指示・GA4_CONVERSION_FUNNEL §3-4）。
   *
   * - 無料予想の各レースの「このレースの買い目は Premium で公開」・詳細の有料案内のクリック
   * - Premium 画面の見本（/free-prediction/sample/）の閲覧・見本からのプラン導線
   * - 特別価格の案内カード（1 日 1 回）の表示・クリック・閉じた・非表示群（比較用に「出すはずだった」時点）
   *
   * ⚠️ イベント名を段ごとに分ける（cardCheckoutStep と同じ理由）。
   * ⚠️ 送るのは閉じた語彙だけ: category（jra / nankan / all）・plan / plan_type（登録済みのカスタム ディメンション）・
   *    campaign_group（show / holdout）。個人情報・金額は受け取らない。
   * ⚠️ どれも申込・購入ではない（購入は `purchase` だけ）。
   */
  var PREMIUM_STEP_EVENTS = {
    free_row_click: 'free_premium_row_click',
    free_detail_click: 'free_premium_detail_click',
    sample_view: 'premium_sample_view',
    sample_cta_click: 'premium_sample_cta_click',
    campaign_impression: 'campaign_card_impression',
    campaign_click: 'campaign_card_click',
    campaign_other_click: 'campaign_card_other_click',
    campaign_dismiss: 'campaign_card_dismiss',
    campaign_holdout: 'campaign_card_holdout'
  };
  var PREMIUM_CATEGORIES = { jra: 1, nankan: 1, all: 1 };
  var CAMPAIGN_GROUPS = { show: 1, holdout: 1 };

  function premiumStep(step, category, planId, group) {
    var name = Object.prototype.hasOwnProperty.call(PREMIUM_STEP_EVENTS, step) ? PREMIUM_STEP_EVENTS[step] : null;
    if (!name) return null;
    var params = { category: PREMIUM_CATEGORIES[category] ? category : 'all' };
    if (planId && (STRIPE_PLAN_LABELS[planId] || ANNUAL_PLAN_LABELS[planId])) {
      var p = stripeParams(planId, 'paddle');
      params.plan = p.plan;
      params.plan_type = p.plan_type;
    }
    if (CAMPAIGN_GROUPS[group]) params.campaign_group = group;
    if (!shouldSend(name + '|' + params.category + '|' + (params.plan || ''), Date.now())) return null;
    try {
      if (typeof global.gtag === 'function') global.gtag('event', name, params);
    } catch (_) {}
    return { event: name, params: params };
  }

  /** 特別価格の案内の比較群（show / holdout）を GA4 のユーザー プロパティに付ける（購入率を群で比べる）*/
  function setCampaignGroup(group) {
    if (!CAMPAIGN_GROUPS[group]) return false;
    try {
      if (typeof global.gtag === 'function') global.gtag('set', 'user_properties', { ak_cmp_group: group });
    } catch (_) {}
    return true;
  }

  /**
   * 無料会員登録ページ（/free-signup/）の途中の段（2026-10-27・GA4_CONVERSION_FUNNEL §3）。
   *
   * 28 日で /free-signup/ 到達 115 人 → `sign_up` 6 人。間の段が 1 つも無く、
   * 「入力しなかった」「確認欄で弾かれた」「既存会員だった」「サーバーが失敗した」を区別できなかった。
   * GA4 の自動の form_start / form_submit は `<form>` が無いこのページでは出ない。
   *
   * ⚠️ イベント名を段ごとに分ける（cardCheckoutStep と同じ理由。パラメータは送らない）。
   * ⚠️ メールアドレス・エラー本文は受け取らない（引数は閉じた語彙の段名だけ）。
   * ⚠️ どれも登録完了ではない（新規登録の完了は `sign_up` だけ）。
   */
  var FREE_SIGNUP_STEP_EVENTS = {
    form_start: 'free_signup_form_start',       // メール欄に初めて入力した（1 ページ 1 回）
    input_error: 'free_signup_input_error',     // 未入力・形式不正で送信前に止まった
    mismatch: 'free_signup_email_mismatch',     // 確認用メールが一致せず送信前に止まった
    submit: 'free_signup_submit',               // 入力検査を通り、サーバーへ送った
    existing_free: 'free_signup_existing_free', // 既存の無料会員だった（ログイン扱い・sign_up ではない）
    paid_member: 'free_signup_paid_member',     // 有料会員だった（ログインリンクが必要と返った）
    denied: 'free_signup_denied',               // サーバーが拒否した（退会・停止・重複等）
    error: 'free_signup_error'                  // サーバー失敗・通信失敗・応答不明
  };

  function freeSignupStep(step) {
    var name = Object.prototype.hasOwnProperty.call(FREE_SIGNUP_STEP_EVENTS, step) ? FREE_SIGNUP_STEP_EVENTS[step] : null;
    if (!name) return null;
    if (!shouldSend(name, Date.now())) return null;
    try {
      if (typeof global.gtag === 'function') global.gtag('event', name, {});
    } catch (_) {}
    return { event: name, params: {} };
  }

  /**
   * お問い合わせ（/contact/）の段（2026-11-09 リニューアル・docs/CONTACT_RENEWAL.md）。
   *
   * 7〜8 月は月 20 件以上あった問い合わせが 9 月以降 月 10 件前後へ減った。
   * 送信成功はこれまで GA4 に 1 つも出ておらず（Function も成功時はログ無し）、
   * 「ページに来ない」のか「来ても送らない」のか「自己解決した」のかを区別できなかった。
   *
   * ⚠️ 申込成功（application_submitted）にも sign_up にも数えない。
   * ⚠️ 送るのは段名と閉じた語彙の種類（contact_topic）だけ。本文・メール・名前は受け取らない。
   */
  var CONTACT_STEP_EVENTS = {
    form_start: 'contact_form_start',   // 入力を始めた（1 ページ 1 回）
    help_click: 'contact_help_click',   // よくある質問のカードから案内先へ進んだ（自己解決の目安）
    submit: 'contact_submit',           // サーバーが受理した（送信成功）
    error: 'contact_error'              // サーバー失敗・通信失敗
  };
  var CONTACT_TOPIC_KEYS = ['usage', 'plan', 'payment', 'login', 'cancel', 'bug', 'request', 'other'];

  function contactStep(step, topic) {
    var name = Object.prototype.hasOwnProperty.call(CONTACT_STEP_EVENTS, step) ? CONTACT_STEP_EVENTS[step] : null;
    if (!name) return null;
    var params = {};
    if (CONTACT_TOPIC_KEYS.indexOf(String(topic)) !== -1) params.contact_topic = String(topic);
    if (!shouldSend(name + '|' + (params.contact_topic || ''), Date.now())) return null;
    try {
      if (typeof global.gtag === 'function') global.gtag('event', name, params);
    } catch (_) {}
    return { event: name, params: params };
  }

  global.AkFunnel = {
    bankTransferStep: bankTransferStep,
    BANK_STEP_EVENTS: BANK_STEP_EVENTS,
    contactStep: contactStep,
    CONTACT_STEP_EVENTS: CONTACT_STEP_EVENTS,
    CONTACT_TOPIC_KEYS: CONTACT_TOPIC_KEYS,
    freeSignupStep: freeSignupStep,
    FREE_SIGNUP_STEP_EVENTS: FREE_SIGNUP_STEP_EVENTS,
    cardCheckoutStep: cardCheckoutStep,
    CARD_STEP_EVENTS: CARD_STEP_EVENTS,
    premiumStep: premiumStep,
    PREMIUM_STEP_EVENTS: PREMIUM_STEP_EVENTS,
    setCampaignGroup: setCampaignGroup,
    checkoutStart: checkoutStart,
    purchaseCompleted: purchaseCompleted,
    PLAN_LABELS: PLAN_LABELS,
    PLAN_TYPE_LABELS: PLAN_TYPE_LABELS,
    APPLICATION_HISTORY_TYPE: APPLICATION_HISTORY_TYPE,
    DEDUPE_MS: DEDUPE_MS,
    planLabel: planLabel,
    planTypeLabel: planTypeLabel,
    applicationStart: applicationStart,
    applicationSubmitted: applicationSubmitted,
    signUpCompleted: signUpCompleted,
    _install: install,
    _reset: _reset
  };
})(typeof window !== 'undefined' ? window : this);
