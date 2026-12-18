/**
 * funnelAnalytics.test.mjs — 有料化ファネル計測の**振る舞い**を固定する
 *
 * `public/js/funnel-analytics.js` を実際に動かして確かめる
 * （`submissionHistoryOwner.test.mjs` と同じやり方）。読むだけの検査では
 * 「書いてあるが動かない」を見逃す。
 *
 * ここで守るのは 4 つ:
 *   1. 申込開始と申込成功を**混同しない**
 *   2. お問い合わせ・退会を申込成功に**数えない**
 *   3. 事故の二重送信を落とす（本物の再訪は落とさない）
 *   4. **個人情報を GA4 へ送らない**（閉じた語彙しか出ない）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { derivePlanFromProductName } from '../payments/productName.js';

const SRC = readFileSync(
  fileURLToPath(new URL('../../../public/js/funnel-analytics.js', import.meta.url)), 'utf8');

/**
 * 公開 JS を偽の window で動かす。
 * `setInterval` は**何もしない**もので渡す（待ちループでテストが終わらなくなる）。
 */
function load({ openBankModal, SubmissionResult, withGtag = true, host = 'analytics.keiba.link' } = {}) {
  const sent = [];
  const win = { location: { hostname: host } };
  if (openBankModal) win.openBankModal = openBankModal;
  if (SubmissionResult) win.SubmissionResult = SubmissionResult;
  if (withGtag) {
    win.gtag = (kind, name, params) => { sent.push({ kind, name, params }); };
  }
  win.document = { addEventListener: () => {} };
  new Function('window', 'setInterval', 'clearInterval', SRC)(
    win, () => 0, () => {});
  return { win, AkFunnel: win.AkFunnel, sent };
}

/** 実際に `openBankModal(...)` へ渡されている商品名（src/pages から採取した実物）*/
const REAL_PLAN_NAMES = [
  ['Light - Campaign', 'monthly', 'Light', 'Monthly'],
  ['Light', 'monthly', 'Light', 'Monthly'],
  ['Premium 30日', 'monthly', 'Premium', 'Monthly'],
  ['Premium 30日 (Light会員アップグレード)', 'monthly', 'Premium', 'Monthly'],
  ['Premium Annual - Campaign', 'annual', 'Premium', 'Annual'],
  ['Premium Annual', 'annual', 'Premium', 'Annual'],
  ['Premium Lifetime - Spring Campaign', 'lifetime', 'Premium', 'Lifetime'],
  ['Premium Lifetime', 'lifetime', 'Premium', 'Lifetime'],
  ['Premium Monthly', 'monthly', 'Premium', 'Monthly'],
  ['Premium Plus', 'lifetime', 'Premium Plus', 'Lifetime'],
  ['Premium Sanrenpuku Lifetime', 'lifetime', 'Premium Sanrenpuku', 'Lifetime'],
  ['Premium 年払い', 'annual', 'Premium', 'Annual'],
  ['Premium 年払い (Light会員アップグレード)', 'annual', 'Premium', 'Annual'],
  ['Premium 買い切り', 'lifetime', 'Premium', 'Lifetime'],
  ['Premium 買い切り (Light会員アップグレード)', 'lifetime', 'Premium', 'Lifetime'],
];

test('実際に使われている商品名が、すべて閉じた語彙へ収まる', () => {
  const { AkFunnel } = load();
  for (const [name, type, plan, planType] of REAL_PLAN_NAMES) {
    assert.equal(AkFunnel.planLabel(name), plan, name);
    assert.equal(AkFunnel.planTypeLabel(type, name), planType, name);
    assert.ok(AkFunnel.PLAN_LABELS.includes(AkFunnel.planLabel(name)));
    assert.ok(AkFunnel.PLAN_TYPE_LABELS.includes(AkFunnel.planTypeLabel(type, name)));
  }
});

test('GA4 のプラン名は Airtable の RequestedPlan と同じ語彙になる', () => {
  // ⚠️ 片方だけ語彙が変わると、GA4 の申込数と Airtable の申込が突き合わせられない。
  //    `derivePlanFromProductName` が素直に読める商品名については必ず一致させる。
  const { AkFunnel } = load();
  for (const [name] of REAL_PLAN_NAMES) {
    const { planName } = derivePlanFromProductName(name);
    if (['Premium', 'Light', 'Premium Sanrenpuku', 'Premium Plus'].includes(planName)) {
      assert.equal(AkFunnel.planLabel(name), planName, name);
    }
  }
});

test('planType を渡さない呼び出し（2 引数）でも商品名から読む', () => {
  const { AkFunnel } = load();
  // archive-sanrenpuku-all / sanrenpuku-demo / withdrawal-upsell は 2 引数で呼ぶ
  assert.equal(AkFunnel.planTypeLabel(undefined, 'Premium Sanrenpuku Lifetime'), 'Lifetime');
  assert.equal(AkFunnel.planTypeLabel(undefined, 'Premium Plus'), 'Monthly');
  // 申込成功側が持っている形（金額つきの商品名）
  assert.equal(AkFunnel.planTypeLabel(null, 'Premium Annual - Campaign (¥44,820/年)'), 'Annual');
  assert.equal(AkFunnel.planTypeLabel(null, 'Premium 買い切り (¥78,000（永久アクセス）)'), 'Lifetime');
  assert.equal(AkFunnel.planTypeLabel(null, 'Light (¥4,980/30日)'), 'Monthly');
});

test('申込開始と申込成功は別のイベント名で出る', () => {
  const { AkFunnel, sent } = load();
  AkFunnel.applicationStart('Premium Annual', 'annual');
  AkFunnel.applicationSubmitted('Premium Annual', 'annual');
  assert.deepEqual(sent.map((s) => s.name), ['application_start', 'application_submitted']);
  assert.deepEqual(sent[0].params, { plan: 'Premium', plan_type: 'Annual' });
});

test('モーダルを開くと申込開始が出る（ページ側のコードは触らない）', () => {
  const calls = [];
  const openBankModal = function (...args) { calls.push(args); return 'original-return'; };
  const { win, sent } = load({ openBankModal });
  const out = win.openBankModal('Premium Sanrenpuku Lifetime', 78000, 'lifetime');
  // 元の関数はそのまま呼ばれ、戻り値も壊さない
  assert.equal(out, 'original-return');
  assert.deepEqual(calls, [['Premium Sanrenpuku Lifetime', 78000, 'lifetime']]);
  assert.deepEqual(sent, [{
    kind: 'event',
    name: 'application_start',
    params: { plan: 'Premium Sanrenpuku', plan_type: 'Lifetime' },
  }]);
});

test('モーダルを開いただけでは申込成功にならない', () => {
  const { win, sent } = load({ openBankModal: () => {} });
  win.openBankModal('Premium Lifetime', 78000, 'lifetime');
  assert.equal(sent.filter((s) => s.name === 'application_submitted').length, 0);
});

/** 成功画面の共通処理（12 ページが通る道）の最小スタブ */
function makeSubmissionResult(log) {
  return { showSuccessScreen: (opts) => { log.push(opts); return 'sr-return'; } };
}

test('サーバー受理後の成功画面で申込成功が出る', () => {
  const log = [];
  const { win, sent } = load({ SubmissionResult: makeSubmissionResult(log) });
  const out = win.SubmissionResult.showSuccessScreen({
    history: {
      type: 'bank-transfer',
      label: '銀行振込お申し込み: Premium Annual - Campaign (¥44,820/年)',
      details: {
        email: 'customer@example.com',
        productName: 'Premium Annual - Campaign (¥44,820/年)',
        transferAmount: '44820',
        transferDate: '2026-09-18',
      },
    },
  });
  assert.equal(out, 'sr-return');
  assert.equal(log.length, 1, '元の成功画面は必ず出る');
  assert.deepEqual(sent, [{
    kind: 'event',
    name: 'application_submitted',
    params: { plan: 'Premium', plan_type: 'Annual' },
  }]);
});

test('お問い合わせ・退会・Premium Plus の問い合わせは申込成功に数えない', () => {
  for (const type of ['contact', 'premium-plus-contact', 'withdrawal', 'submission', '']) {
    const { win, sent } = load({ SubmissionResult: makeSubmissionResult([]) });
    win.SubmissionResult.showSuccessScreen({
      history: { type, label: 'お問い合わせ', details: { email: 'a@example.com' } },
    });
    assert.deepEqual(sent, [], `type=${type} は申込ではない`);
  }
});

test('GA4 へ送る値に個人情報が混ざらない', () => {
  const { win, sent } = load({ SubmissionResult: makeSubmissionResult([]) });
  // 商品名に個人情報が紛れ込んだ最悪ケースでも、閉じた語彙に落ちる
  win.SubmissionResult.showSuccessScreen({
    history: {
      type: 'bank-transfer',
      details: {
        email: 'leak@example.com',
        fullName: '山田太郎',
        productName: 'leak@example.com 山田太郎 rec123456 (¥78,000)',
      },
    },
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(sent[0].params).sort(), ['plan', 'plan_type']);
  assert.equal(sent[0].params.plan, 'other', '知らない文字列はそのまま送らない');
  const blob = JSON.stringify(sent);
  for (const pii of ['leak@example.com', '山田太郎', 'rec123456', '78,000', '78000']) {
    assert.ok(!blob.includes(pii), `${pii} が GA4 へ出ている`);
  }
});

test('金額・振込日・メールは引数に取らない（送りようがない）', () => {
  const { AkFunnel, sent } = load();
  // openBankModal の第 2 引数（金額）は包み込みで捨てている
  AkFunnel.applicationStart('Premium Lifetime', 'lifetime');
  assert.deepEqual(Object.keys(sent[0].params).sort(), ['plan', 'plan_type']);
});

test('事故の二重送信は落ちるが、時間をおいた再訪は落ちない', () => {
  const { AkFunnel, sent } = load();
  AkFunnel.applicationSubmitted('Premium Lifetime', 'lifetime');
  AkFunnel.applicationSubmitted('Premium Lifetime', 'lifetime'); // 同じハンドラが二重登録された想定
  assert.equal(sent.length, 1, '2 秒以内の同一イベントは 1 回だけ');

  // 別プランは別物として通す
  AkFunnel.applicationSubmitted('Light', 'monthly');
  assert.equal(sent.length, 2);

  // 時間が経てば本物の再訪として通す
  AkFunnel._reset();
  AkFunnel.applicationSubmitted('Premium Lifetime', 'lifetime');
  assert.equal(sent.length, 3);
});

test('包み込みは 2 度かからない（イベントが倍にならない）', () => {
  const { win, AkFunnel, sent } = load({
    openBankModal: () => {}, SubmissionResult: makeSubmissionResult([]),
  });
  AkFunnel._install();
  AkFunnel._install();
  win.openBankModal('Premium Lifetime', 78000, 'lifetime');
  assert.equal(sent.length, 1);
});

test('gtag が無くても申込を壊さない', () => {
  const calls = [];
  const { win } = load({
    withGtag: false,
    openBankModal: () => { calls.push(1); },
    SubmissionResult: makeSubmissionResult([]),
  });
  assert.doesNotThrow(() => win.openBankModal('Premium Lifetime', 78000, 'lifetime'));
  assert.doesNotThrow(() => win.SubmissionResult.showSuccessScreen({
    history: { type: 'bank-transfer', details: { productName: 'Premium Lifetime' } },
  }));
  assert.equal(calls.length, 1, 'gtag が無くてもモーダルは開く');
});

test('gtag が投げても申込を止めない', () => {
  const { win } = load({ openBankModal: () => {} });
  win.gtag = () => { throw new Error('blocked'); };
  assert.doesNotThrow(() => win.openBankModal('Premium Lifetime', 78000, 'lifetime'));
});

// ── 無料会員登録の完了（sign_up・2026-09-29 追加）────────────────────
test('sign_up は method=email だけを送る（メール・会員 ID を送らない）', () => {
  const { AkFunnel, sent } = load();
  const out = AkFunnel.signUpCompleted();
  assert.deepEqual(out, { event: 'sign_up', params: { method: 'email' } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].name, 'sign_up');
  assert.deepEqual(Object.keys(sent[0].params), ['method']);
});

test('sign_up の事故の二重送信は落とす・gtag が無くても例外を投げない', () => {
  const { AkFunnel, sent } = load();
  AkFunnel.signUpCompleted();
  AkFunnel.signUpCompleted();
  assert.equal(sent.length, 1);
  const noGtag = load({ withGtag: false });
  assert.doesNotThrow(() => noGtag.AkFunnel.signUpCompleted());
});

test('配線: /free-signup/ はサーバーが新規登録を返したときだけ sign_up を送る', () => {
  const page = readFileSync(fileURLToPath(new URL('../../pages/free-signup.astro', import.meta.url)), 'utf8');
  const at = page.indexOf('window.AkFunnel.signUpCompleted()');
  assert.ok(at > 0, '呼び出しが無い');
  assert.equal(page.split('signUpCompleted(').length - 1, 1, '呼び出しは 1 か所だけ');
  const before = page.slice(Math.max(0, at - 300), at);
  assert.match(before, /if \(data\.isNewUser === true\) \{/);
  // 成功分岐（data.success）の中にある
  assert.ok(page.lastIndexOf('if (data.success) {', at) > 0);
  assert.ok(page.lastIndexOf('} else {', at) < page.lastIndexOf('if (data.success) {', at));
});

// ── 無料会員登録ページの途中の段（2026-10-27 追加）────────────────────
test('free_signup の段は段ごとのイベント名で、パラメータを持たない（メールを送りようがない）', () => {
  const { AkFunnel, sent } = load();
  const steps = ['form_start', 'input_error', 'mismatch', 'submit', 'existing_free', 'paid_member', 'denied', 'error'];
  for (const s of steps) AkFunnel.freeSignupStep(s);
  assert.deepEqual(sent.map((x) => x.name), [
    'free_signup_form_start', 'free_signup_input_error', 'free_signup_email_mismatch', 'free_signup_submit',
    'free_signup_existing_free', 'free_signup_paid_member', 'free_signup_denied', 'free_signup_error',
  ]);
  for (const x of sent) assert.deepEqual(x.params, {});
  // どの段も sign_up ではない
  assert.equal(sent.some((x) => x.name === 'sign_up'), false);
});

test('free_signup: 語彙外の段（メールアドレス等）は送らない・二重送信は落とす・gtag 無しでも投げない', () => {
  const { AkFunnel, sent } = load();
  assert.equal(AkFunnel.freeSignupStep('someone@example.com'), null);
  assert.equal(AkFunnel.freeSignupStep('toString'), null);
  assert.equal(sent.length, 0);
  AkFunnel.freeSignupStep('submit');
  AkFunnel.freeSignupStep('submit');
  assert.equal(sent.length, 1);
  const noGtag = load({ withGtag: false });
  assert.doesNotThrow(() => noGtag.AkFunnel.freeSignupStep('submit'));
  const throwing = load();
  throwing.win.gtag = () => { throw new Error('blocked'); };
  assert.doesNotThrow(() => throwing.AkFunnel.freeSignupStep('error'));
});

test('配線: /free-signup/ の段は検査・送信・応答の正しい位置にあり、メールを渡さない', () => {
  const page = readFileSync(fileURLToPath(new URL('../../pages/free-signup.astro', import.meta.url)), 'utf8');
  // 呼び出しは段名の文字列リテラルか、応答から決めた閉じた三択だけ
  assert.equal(/freeSignupStep\(\s*email/.test(page), false);
  assert.equal(/trackSignupStep\(\s*email/.test(page), false);
  const calls = [...page.matchAll(/trackSignupStep\('([a-z_]+)'/g)].map((m) => m[1]);
  for (const c of calls) assert.ok(['form_start', 'input_error', 'mismatch', 'submit', 'existing_free', 'paid_member', 'denied', 'error'].includes(c), c);
  // submit はサーバー呼び出しより前、existing_free は成功分岐の非新規側
  assert.ok(page.indexOf("trackSignupStep('submit')") < page.indexOf("fetch('/.netlify/functions/auth-user'"));
  const signUpAt = page.indexOf('window.AkFunnel.signUpCompleted()');
  const existingAt = page.indexOf("trackSignupStep('existing_free')");
  assert.ok(existingAt > signUpAt && existingAt - signUpAt < 200, 'existing_free は sign_up の else 側');
  // 失敗分岐: 有料会員 / 拒否 / それ以外を分け、catch では未分類のときだけ error
  assert.match(page, /data\.requiresMagicLink === true \? 'paid_member'/);
  assert.match(page, /data\.denied === true \? 'denied' : 'error'/);
  assert.match(page, /if \(!resultTracked\) trackSignupStep\('error'\)/);
  // 確認欄の不一致は input_error と分けて数える
  const mismatchAt = page.indexOf("trackSignupStep('mismatch')");
  assert.ok(mismatchAt > 0 && page.indexOf('if (email !== emailConfirm) {') < mismatchAt);
});

// ---- PayPal 定期課金の purchase（2026-10-21）: 閉じた語彙・年額は Annual・同じ購読で 2 回送らない
function loadWithStorage() {
  const x = load();
  const store = {};
  x.win.sessionStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  return x;
}

test('PayPal annual purchase is Annual with its price and payment_method paypal', () => {
  const { AkFunnel, sent } = loadWithStorage();
  AkFunnel.purchaseCompleted('premium-annual', 'I-ABCDEFGHIJ12', 'paypal');
  const ev = sent.find((e) => e.name === 'purchase');
  assert.deepEqual(ev.params, { plan: 'Premium Annual', plan_type: 'Annual', payment_method: 'paypal', currency: 'JPY', value: 49800, transaction_id: 'I-ABCDEFGHIJ12' });
});

test('PayPal monthly purchase keeps the monthly vocabulary', () => {
  const { AkFunnel, sent } = loadWithStorage();
  AkFunnel.purchaseCompleted('premium-jra', 'I-ABCDEFGHIJ13', 'paypal');
  const ev = sent.find((e) => e.name === 'purchase');
  assert.equal(ev.params.plan, 'Premium JRA');
  assert.equal(ev.params.plan_type, 'Monthly');
  assert.equal(ev.params.payment_method, 'paypal');
  assert.equal(ev.params.value, 2980);
});

test('the same subscription is counted once', () => {
  const { AkFunnel, sent } = loadWithStorage();
  AkFunnel.purchaseCompleted('premium', 'I-ABCDEFGHIJ14', 'paypal');
  AkFunnel.purchaseCompleted('premium', 'I-ABCDEFGHIJ14', 'paypal');
  assert.equal(sent.filter((e) => e.name === 'purchase').length, 1);
});

test('an unknown payment method falls back to stripe, an unknown plan to other', () => {
  const { AkFunnel, sent } = loadWithStorage();
  AkFunnel.purchaseCompleted('premium-annual', 'cs_test_1', 'cash');
  const ev = sent.find((e) => e.name === 'purchase');
  assert.equal(ev.params.payment_method, 'stripe');
  assert.equal(ev.params.plan, 'other');
});

// ---- 料金ページのカード決済の途中の段（2026-10-22・docs/measurements/PRICING_CONV_2026_10.md）
test('card checkout steps: one event name per step, closed plan vocabulary only', () => {
  const { AkFunnel, sent } = load();
  AkFunnel.cardCheckoutStep('premium', 'click');
  AkFunnel.cardCheckoutStep('premium-jra', 'email_form');
  AkFunnel.cardCheckoutStep('premium-annual', 'blocked');
  AkFunnel.cardCheckoutStep('premium-nankan', 'error');
  assert.deepEqual(sent.map((e) => [e.name, e.params]), [
    ['card_checkout_click', { plan: 'Premium', plan_type: 'Monthly' }],
    ['card_checkout_email_form', { plan: 'Premium JRA', plan_type: 'Monthly' }],
    ['card_checkout_blocked', { plan: 'Premium Annual', plan_type: 'Annual' }],
    ['card_checkout_error', { plan: 'Premium NANKAN', plan_type: 'Monthly' }],
  ]);
});

test('card checkout steps never send amount, email or unknown plan names', () => {
  const { AkFunnel, sent } = load();
  AkFunnel.cardCheckoutStep('someone@example.com', 'click');
  AkFunnel.cardCheckoutStep('', 'section_link');
  for (const e of sent) {
    assert.deepEqual(Object.keys(e.params).filter((k) => !['plan', 'plan_type'].includes(k)), []);
    assert.equal(JSON.stringify(e.params).includes('@'), false);
  }
  assert.deepEqual(sent[0].params, { plan: 'other', plan_type: 'Monthly' });
  assert.equal(sent[1].name, 'pricing_card_link_click');
  assert.deepEqual(sent[1].params, {});
});

test('card checkout steps: unknown step is dropped, accidental double fire is dropped, no gtag is safe', () => {
  const { AkFunnel, sent } = load();
  assert.equal(AkFunnel.cardCheckoutStep('premium', 'purchase'), null);
  assert.equal(AkFunnel.cardCheckoutStep('premium', 'toString'), null);
  AkFunnel.cardCheckoutStep('premium', 'click');
  AkFunnel.cardCheckoutStep('premium', 'click');
  assert.equal(sent.length, 1);
  const bare = load({ withGtag: false });
  assert.doesNotThrow(() => bare.AkFunnel.cardCheckoutStep('premium', 'click'));
});

// ── お問い合わせ（2026-11-09 リニューアル）────────────────────────────────
test('contact: 段は閉じた語彙・種類は正本の key だけ・申込成功にも sign_up にも数えない', async () => {
  const { CONTACT_TOPICS } = await import('../contact/contactForm.js');
  const { AkFunnel, sent } = load();
  assert.deepEqual([...AkFunnel.CONTACT_TOPIC_KEYS].sort(), Object.keys(CONTACT_TOPICS).sort());
  AkFunnel.contactStep('form_start', 'payment');
  AkFunnel.contactStep('help_click', 'login');
  AkFunnel.contactStep('submit', 'usage');
  AkFunnel.contactStep('error', 'nope');
  assert.deepEqual(sent.map((x) => [x.name, x.params]), [
    ['contact_form_start', { contact_topic: 'payment' }],
    ['contact_help_click', { contact_topic: 'login' }],
    ['contact_submit', { contact_topic: 'usage' }],
    ['contact_error', {}],
  ]);
  assert.equal(sent.some((x) => ['application_submitted', 'sign_up', 'purchase'].includes(x.name)), false);
});

test('contact: 語彙外（メールアドレス等）は送らない・二重送信は落とす・gtag 無しでも投げない', () => {
  const { AkFunnel, sent } = load();
  assert.equal(AkFunnel.contactStep('someone@example.com', 'usage'), null);
  assert.deepEqual(AkFunnel.contactStep('submit', 'someone@example.com').params, {});
  AkFunnel.contactStep('submit', 'someone@example.com');
  assert.equal(sent.length, 1);
  const noGtag = load({ withGtag: false });
  assert.doesNotThrow(() => noGtag.AkFunnel.contactStep('submit', 'usage'));
});

test('配線: /contact/ は受理後だけ contact_submit を送り、本文・メールを渡さない', () => {
  const page = readFileSync(fileURLToPath(new URL('../../pages/contact.astro', import.meta.url)), 'utf8');
  const calls = [...page.matchAll(/trackContact\('([a-z_]+)'/g)].map((m) => m[1]);
  for (const c of calls) assert.ok(['form_start', 'help_click', 'submit', 'error'].includes(c), c);
  assert.ok(calls.includes('submit') && calls.includes('error') && calls.includes('form_start'));
  assert.equal(/trackContact\([^)]*(email|message|name)/.test(page), false);
  const okAt = page.indexOf('if (response.ok)');
  const submitAt = page.indexOf("trackContact('submit'");
  assert.ok(okAt > 0 && submitAt > okAt, 'contact_submit は response.ok の後');
});


// ---- 特別価格（2026-11-11）: 金額はサーバーが返した初回の請求額・試験購入は本番 GA4 へ送らない
test('purchase / begin_checkout carry the server-returned first charge (special price) and the discount', () => {
  const { AkFunnel, sent } = load();
  AkFunnel.checkoutStart('premium-jra', 'paddle', 2480);
  AkFunnel.purchaseCompleted('premium-jra', 'txn_campaign00000001', 'paddle', 2480);
  const begin = sent.find((e) => e.name === 'begin_checkout').params;
  const buy = sent.find((e) => e.name === 'purchase').params;
  for (const p of [begin, buy]) {
    assert.equal(p.value, 2480);
    assert.equal(p.discount, 500);
    assert.equal(p.plan, 'Premium JRA');
    assert.equal(p.payment_method, 'paddle');
  }
  // 通常価格（値なし・不正値・通常価格超え）は表の値のまま
  const r = load();
  r.AkFunnel.purchaseCompleted('premium', 'txn_regular000000001', 'paddle');
  r.AkFunnel.purchaseCompleted('premium-annual', 'txn_regular000000002', 'paddle', 999999);
  r.AkFunnel.purchaseCompleted('premium-nankan', 'txn_regular000000003', 'paddle', 'x');
  assert.deepEqual(r.sent.filter((e) => e.name === 'purchase').map((e) => [e.params.value, e.params.discount]), [[4980, undefined], [49800, undefined], [2980, undefined]]);
});

test('test purchases on Deploy Preview / localhost are not sent to production GA4', () => {
  for (const host of ['deploy-preview-9--analytics-keiba.netlify.app', 'localhost', '127.0.0.1', '']) {
    const { AkFunnel, sent } = load({ host });
    AkFunnel.checkoutStart('premium', 'paddle', 3980);
    AkFunnel.purchaseCompleted('premium', 'txn_e2e0000000000001', 'paddle', 3980);
    assert.deepEqual(sent.filter((e) => e.name === 'purchase' || e.name === 'begin_checkout'), [], host);
  }
});

// ---- 無料予想 → Premium の段（2026-11-11）
test('premiumStep: closed vocabulary, per-step event names, no PII, campaign group', () => {
  const { AkFunnel, sent } = load();
  assert.equal(AkFunnel.premiumStep('free_row_click', 'nankan').event, 'free_premium_row_click');
  assert.deepEqual(AkFunnel.premiumStep('campaign_impression', 'jra', 'premium-jra', 'show').params,
    { category: 'jra', plan: 'Premium JRA', plan_type: 'Monthly', campaign_group: 'show' });
  assert.deepEqual(AkFunnel.premiumStep('campaign_click', 'all', 'premium-annual', 'show').params,
    { category: 'all', plan: 'Premium Annual', plan_type: 'Annual', campaign_group: 'show' });
  assert.equal(AkFunnel.premiumStep('unknown_step', 'jra'), null);
  assert.deepEqual(AkFunnel.premiumStep('sample_view', 'a@b.example', 'me@x.example', 'x').params, { category: 'all' }, '語彙外は捨てる');
  for (const e of sent) assert.doesNotMatch(JSON.stringify(e.params), /@/);
  assert.equal(AkFunnel.setCampaignGroup('holdout'), true);
  assert.equal(AkFunnel.setCampaignGroup('evil'), false);
  assert.deepEqual(sent.filter((e) => e.kind === 'set').map((e) => e.params), [{ ak_cmp_group: 'holdout' }]);
});

/** document のイベントを拾える window（load() の document は何もしない）*/
function loadWithDocument() {
  const sent = [];
  const handlers = {};
  const win = {
    location: { hostname: 'analytics.keiba.link' },
    openBankModal: () => {},
    gtag: (kind, name, params) => { sent.push({ kind, name, params }); },
    document: { addEventListener: (type, fn) => { (handlers[type] ||= []).push(fn); } },
  };
  new Function('window', 'setInterval', 'clearInterval', SRC)(win, () => 0, () => {});
  const fire = (type, target) => (handlers[type] || []).forEach((fn) => fn({ target }));
  const copyButton = (inModal = true) => ({
    textContent: '8307337',
    closest: (sel) => (sel === '.copy-button' || (sel === '#bankModal' && inModal) ? {} : null),
  });
  return { win, sent, fire, copyButton };
}

test('振込モーダル: コピーは開くたびに 1 回だけ・プランの閉じた語彙だけを送る', () => {
  const { win, sent, fire, copyButton } = loadWithDocument();
  win.openBankModal('Light', 4980, 'monthly');
  fire('click', copyButton());
  fire('click', copyButton());
  const copies = sent.filter((e) => e.name === 'bank_info_copy');
  assert.deepEqual(copies, [{ kind: 'event', name: 'bank_info_copy', params: { plan: 'Light', plan_type: 'Monthly' } }]);
  win.openBankModal('Premium Annual', 49800, 'annual');
  fire('click', copyButton());
  assert.deepEqual(sent.filter((e) => e.name === 'bank_info_copy')[1].params, { plan: 'Premium', plan_type: 'Annual' });
});

test('振込モーダル: モーダルの外のコピー・モーダルを開く前・別のフォームの送信は数えない', () => {
  const { win, sent, fire, copyButton } = loadWithDocument();
  fire('click', copyButton());
  fire('submit', { id: 'bankTransferForm' });
  assert.equal(sent.length, 0);
  win.openBankModal('Light', 4980, 'monthly');
  fire('click', copyButton(false));
  fire('submit', { id: 'contactForm' });
  assert.deepEqual(sent.map((e) => e.name), ['application_start']);
});

test('振込モーダル: 報告の送信は申込成功に数えない（受理は application_submitted だけ）', () => {
  const { win, sent, fire } = loadWithDocument();
  win.openBankModal('Light', 4980, 'monthly');
  fire('submit', { id: 'bankTransferForm' });
  assert.deepEqual(sent.map((e) => e.name), ['application_start', 'bank_report_submit']);
  assert.deepEqual(Object.keys(sent[1].params).sort(), ['plan', 'plan_type']);
  assert.equal(win.AkFunnel.bankTransferStep('someone@example.com'), null);
});

test('配線: 申込フォームを持つ全ページが #bankModal・.copy-button・#bankTransferForm を使う', async () => {
  const { readdirSync } = await import('node:fs');
  const root = fileURLToPath(new URL('../../pages/', import.meta.url));
  const pages = readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith('.astro'))
    .map((f) => [f, readFileSync(root + f, 'utf8')]).filter(([, s]) => s.includes('id="bankTransferForm"'));
  assert.ok(pages.length >= 13, `申込フォームのページ数: ${pages.length}`);
  for (const [f, s] of pages) {
    assert.match(s, /id="bankModal"/, f);
    assert.match(s, /class="copy-button"/, f);
  }
});
