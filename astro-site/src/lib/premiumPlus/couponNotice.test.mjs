/**
 * couponNotice.test.mjs — 渡したクーポンに気づいてもらえることを固定する
 *
 * MK 指摘（2026-08-23）「クーポンを再発行したら顧客に通知は？」→ **無かった**。
 * 渡したのに気づかれないのは、渡していないのと同じ。
 *
 * MK 2026-12-07: 7/31 版へ回帰。ナビの通知ベル（🔔・件数・赤い点）は 7/31 版に無いので、
 * 「ナビに置かない・ナビで通信しない・お知らせはマイページで出す」を確かめる形に書き換えた（判定ロジックの検査はそのまま）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { describeCouponNotice, describeAllNotices, isCouponNoticeUnseen, COUPON_NOTICE_KIND } from './couponNotice.js';

const known = (over = {}) => ({ used: false, reserved: false, known: true, ...over });

test('受け取れるクーポンがあれば知らせる', () => {
  const n = describeCouponNotice({ claimed: false, canClaim: true, expiryText: '9月5日まで' });
  assert.equal(n.show, true);
  assert.equal(n.kind, COUPON_NOTICE_KIND.CLAIMABLE);
  assert.equal(n.count, 1);
  assert.ok(n.label.length > 0);
});

test('取得済みでまだ使っていなければ知らせる', () => {
  const n = describeCouponNotice({ claimed: true, claimedAt: '2026-08-22T23:10:37.041Z', usage: known() });
  assert.equal(n.show, true);
  assert.equal(n.kind, COUPON_NOTICE_KIND.USABLE);
});

test('使い終わった / 申込に適用済みなら知らせない（行動は終わっている）', () => {
  for (const usage of [known({ used: true }), known({ reserved: true })]) {
    const n = describeCouponNotice({ claimed: true, claimedAt: '2026-08-22T00:00:00.000Z', usage });
    assert.equal(n.show, false);
  }
});

test('**期限切れなら「お使いいただけます」と言わない**（2026-09-08 MK 報告）', () => {
  // 通知は「使えます」と出すのに、開くと「期限切れで使えない」と出ていた
  const n = describeCouponNotice({
    claimed: true,
    claimedAt: '2026-08-22T23:10:37.041Z',
    usage: known({ expired: true }),
  });
  assert.equal(n.show, false, '期限切れのクーポンを「お使いいただけます」と通知している');
});

test('期限切れでも保有・使用状況の記録は通知の判定に影響されない（記録は別レイヤー）', () => {
  // ここが返すのは「いま通知を出すか」だけ。使用済み判定は usage 側の責務で、
  // 期限切れの使用済みクーポンも同じく通知しない（二重に通知しない）。
  const expiredUsed = describeCouponNotice({
    claimed: true, claimedAt: '2026-08-22T23:10:37.041Z',
    usage: known({ expired: true, used: true }),
  });
  assert.equal(expiredUsed.show, false);
});

test('状態を確認できないときは「使えます」と言わない', () => {
  const n = describeCouponNotice({
    claimed: true, claimedAt: '2026-08-22T00:00:00.000Z', usage: { known: false },
  });
  assert.equal(n.show, false);
});

test('対象外（クーポンが無い）なら何も出さない', () => {
  for (const c of [null, {}, { claimed: false, canClaim: false }]) {
    assert.equal(describeCouponNotice(c).show, false);
  }
});

test('いつ渡したか分からないものは知らせない', () => {
  assert.equal(describeCouponNotice({ claimed: true, usage: known() }).show, false);
});

// ── 既読の見分け ────────────────────────────────────────────
test('一度見たら出続けない', () => {
  const n = describeCouponNotice({ claimed: true, claimedAt: '2026-08-22T23:10:37.041Z', usage: known() });
  assert.equal(isCouponNoticeUnseen(n, ''), true);
  assert.equal(isCouponNoticeUnseen(n, n.signature), false);
});

test('**もう一度渡し直したら、また知らせる**（本件の要件）', () => {
  const first = describeCouponNotice({ claimed: true, claimedAt: '2026-08-22T23:10:37.041Z', usage: known() });
  // 管理画面で「もう一度渡せるようにする」→「再発行」した後は取得日時が変わる
  const again = describeCouponNotice({ claimed: true, claimedAt: '2026-08-24T01:00:00.000Z', usage: known() });
  assert.notEqual(again.signature, first.signature);
  assert.equal(isCouponNoticeUnseen(again, first.signature), true, '渡し直しに気づけない');
});

test('知らせるものが無ければ未読にならない', () => {
  assert.equal(isCouponNoticeUnseen(describeCouponNotice({}), ''), false);
});

test('既読の値を読めないときは知らせる側へ倒す（見落としを作らない）', () => {
  const n = describeCouponNotice({ claimed: false, canClaim: true, expiryText: '9月5日まで' });
  for (const bad of [null, undefined, '']) {
    assert.equal(isCouponNoticeUnseen(n, bad), true);
  }
});

// ── 画面への配線 ────────────────────────────────────────────
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

test('7/31 版: お知らせはマイページ（/dashboard/#notifications）に出し、ナビに通知ベルを置かない', () => {
  // MK 2026-12-07: 7/31 版へ回帰。7/31 版のナビにはお知らせ（🔔・件数）が無く、お知らせはマイページの最上部で出す。
  const layout = read('../../layouts/BaseLayout.astro');
  for (const id of ['id="nav-notice"', 'id="mobile-nav-notice"', 'id="mobile-notice-bell"', 'data-notice-dot']) {
    assert.ok(!layout.includes(id), `7/31 版に無いお知らせのナビ（${id}）がある`);
  }
  assert.doesNotMatch(layout, /🔔/, 'ナビに通知アイコンがある');
  // マイページへの入口はナビに残す（お知らせの行き先が辿れる）
  assert.match(layout, /<li id="nav-dashboard"[^>]*><a href="\/dashboard\/"/);
  assert.match(layout, /<li id="mobile-nav-dashboard"[^>]*><a href="\/dashboard\/"/);
  // お知らせの行き先はマイページに残っている
  const dash = read('../../pages/dashboard.astro');
  assert.match(dash, /id="notifications"/, 'マイページのお知らせ欄が無い');
  assert.match(dash, /const noticeAtLoad = await getCouponNotice\(\)/, 'マイページでお知らせを読んでいない');
});

test('7/31 版: スマホのヘッダはハンバーガーだけ（お知らせの鈴を外に出さない）', () => {
  // MK 2026-12-07: 7/31 版へ回帰。7/31 版はハンバーガーの外にお知らせを置かない。
  const layout = read('../../layouts/BaseLayout.astro');
  const i = layout.indexOf('<button class="mobile-menu-toggle"');
  assert.ok(i > 0, 'ハンバーガーが無い');
  const before = layout.slice(Math.max(0, i - 600), i);
  assert.ok(!/bell|notice/i.test(before), 'ハンバーガーの前にお知らせがある');
  assert.doesNotMatch(layout, /bell\.style\.display = 'inline-flex'/);
});

test('7/31 版: ナビにお知らせのバッジの CSS を持たない（使わない部品を残さない）', () => {
  // MK 2026-12-07: 7/31 版へ回帰。バッジが無いので、その CSS も無い。
  const layout = read('../../layouts/BaseLayout.astro');
  assert.ok(!layout.includes('.nav-notice-dot'), '使わないバッジの CSS が残っている');
});

test('マイページのお知らせは最上部・読める配色にする', () => {
  const page = read('../../pages/dashboard.astro');
  // ⚠️ 最上部（穴馬リンク・会員ステータスより前）に置く
  const notice = page.indexOf('id="notifications"');
  assert.ok(notice > 0);
  assert.ok(notice < page.indexOf('穴馬ページリンク'), 'お知らせが下にある');
  assert.ok(notice < page.indexOf('<!-- 会員ステータス -->'), 'お知らせが会員ステータスより下にある');

  // ⚠️ 配色は 2026-08-24 に見直した（明るい黄色の地は暗いサイトから浮く）。
  //    暗いカード + 左の色帯 + 明るい文字にする。
  //    ⚠️ JS で作る要素に効かせるため **is:global 側**に置くこと。
  const css = page.slice(page.indexOf('<style is:global>'), page.indexOf('</style>'));
  // ⚠️ 見るのは**お知らせ／ご優待のカードの指定だけ**。
  //    同じ is:global には申請・送信履歴（赤＝退会申請・送信失敗）も入っており、
  //    ブロック全体から赤を探すと無関係な指定で落ちる（2026-08-25）。
  const cardCss = css.split('\n')
    .filter((l) => /#notifications|#campaign-section|\.notice-|\.campaign-/.test(l))
    .join('\n');
  assert.doesNotMatch(cardCss, /background:\s*rgba\(239, 68, 68/, '暗い赤のままで読みにくい');
  assert.doesNotMatch(css, /linear-gradient\(135deg, #fde68a/, '明るい黄色の地のままで浮いている');
  // ⚠️ 2026-08-25 MK 指示で**左の色帯を削除**。戻さないこと。
  //    カード本体の枠線・角丸・背景・余白・文字は変更していない。
  assert.doesNotMatch(css, /\.notice-card \{ border-left/, 'お知らせの左の色帯が戻っている');
  assert.doesNotMatch(css, /\.campaign-card \{ border-left/, 'ご優待の左の色帯が戻っている');
  // 左側の疑似要素で同じ見た目を作らない
  assert.doesNotMatch(css, /\.notice-card::(before|after)/, '疑似要素で色帯を作っている');
  assert.doesNotMatch(css, /\.campaign-card::(before|after)/, '疑似要素で色帯を作っている');
  // カード本体の見た目は維持する
  assert.match(css, /border-radius: 14px/, 'カードの角丸が消えている');
  assert.match(css, /border: 1px solid rgba\(148, 163, 184, \.22\)/, 'カードの枠線が消えている');
  assert.match(css, /background: #101a2f/, 'カードの背景が消えている');
  assert.match(css, /padding: 1\.15rem 1\.25rem/, 'カードの余白が変わっている');

  // ⚠️ 見出しの**文字だけ**をバッジ状に囲む（2026-08-25 MK 指示）。
  //    カード全体を囲み直したり、左の色帯へ戻したりしないこと。
  for (const [label, sel] of [['お知らせ', '.notice-title'], ['ご優待', '.campaign-title']]) {
    const rule = css.slice(css.indexOf(`${sel} {`));
    const body = rule.slice(0, rule.indexOf('}'));
    assert.match(body, /border-radius: 999px/, `${label}: 見出しが囲まれていない`);
    assert.match(body, /border: 1px solid/, `${label}: 見出しの枠が無い`);
    assert.match(body, /display: inline-block/, `${label}: 文字幅に収まっていない`);
  }
  assert.match(css, /color: #fbbf24/, 'リンクが暗い地に沈む色のまま');
});

test('ベルの行き先にお知らせの中身がある（飛んだ先が空にならない）', () => {
  const page = read('../../pages/dashboard.astro');
  assert.match(page, /id="notifications"/, 'ベルの行き先が無い');
  assert.match(page, /function renderNotifications/, 'お知らせを描画していない');
  const fn = page.slice(page.indexOf('function renderNotifications'));
  const body = fn.slice(0, fn.indexOf('\n      }\n'));
  // ⚠️ **既読でも消さない**（2026-08-25 MK 指示。ナビのお知らせを常設するため）。
  //    出さないのは「お知らせが 1 件も無いとき」だけ。
  assert.match(body, /notice\.all/, '既読を含む全件を見ていない');
  assert.match(body, /if \(!items\.length\)[^\n]*display = 'none'/, '0 件のときに隠していない');
  assert.doesNotMatch(body, /notice\.unseen !== true[^\n]*display = 'none'/,
    '未読が無いだけでお知らせを隠している');
  // 文言はサーバー由来（画面で作らない）
  assert.match(body, /it\.label|notice\.label/);
  // ⚠️ コメントは除いて検査する（説明のための語まで禁止すると、
  //    正しい実装なのに落ちる。見るべきは**画面に出す文字列**だけ）
  const code = body.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(code, /textContent = '[^']*クーポン/, '画面で文言を組み立てている');
});

test('ナビに商品名・中身を書かない（未ログイン者も見るため・7/31 版のナビ）', () => {
  // MK 2026-12-07: 7/31 版へ回帰。7/31 版のナビ（マイページ・ログイン）にもクーポン等の語を出さない性質は維持。
  const layout = read('../../layouts/BaseLayout.astro');
  const i = layout.indexOf('id="nav-dashboard"');
  assert.ok(i > 0, 'ナビにマイページの入口が無い');
  const block = layout.slice(i - 400, layout.indexOf('認証機能は一時的に無効化'));
  for (const w of ['クーポン', 'Premium Plus', '優待', '割引']) {
    assert.ok(!block.includes(w), `未ログイン者に見えるナビへ「${w}」が出ている`);
  }
});

test('お知らせは追加の通信をしない（判定は既存の 1 回に相乗り）', () => {
  const client = read('../../lib/upsell/upsellClient.js');
  const fn = client.slice(client.indexOf('export async function getCouponNotice'));
  assert.match(fn.slice(0, 400), /await getUpsellDecision\(\)/);
  assert.doesNotMatch(fn.slice(0, 400), /fetch\(/, 'お知らせのために通信を増やしている');
});

test('マイページを開いただけでは既読にしない（開いた／押したときだけ）', () => {
  // ⚠️ 2026-08-23 MK 報告「変わらない」。カードが画面に入った時点で既読にしていたため、
  //    別の用事でマイページを開いただけで通知が消え、届いたことに気づけなかった。
  const page = read('../../pages/dashboard.astro');
  assert.ok(!page.includes('markCouponCardSeenWhenVisible'), '見えただけで既読にしている');
  assert.ok(!page.includes('IntersectionObserver'), '可視判定で既読にしている');

  assert.match(page, /function markNoticeRead/, '既読にする経路が無い');
  const fn = page.slice(page.indexOf('function markNoticeRead'));
  const body = fn.slice(0, fn.indexOf('\n      }\n'));
  assert.match(body, /markCouponNoticeSeen\(notice\.signature\)/);
  assert.match(body, /notice\.unseen !== true/);

  // 既読になるのは「ベルから来た」か「お知らせを押した」ときだけ
  assert.match(page, /location\.hash === '#notifications'\) markNoticeRead/, 'ベル経由で既読にしていない');
  // ⚠️ 検索は**お知らせの描画関数の中**に限る。ページ全体から探すと
  //    別の関数の `cta.addEventListener('click'` にも当たってしまう。
  const render = page.slice(page.indexOf('function renderNotifications'));
  const renderBody = render.slice(0, render.indexOf('\n      }\n'));
  const click = renderBody.slice(renderBody.indexOf("addEventListener('click'"));
  assert.match(click.slice(0, 400), /markNoticeRead\(notice\)/, '押しても既読にならない');
});

test('マイページでも「届いた」ことが見える（本番で赤い点が出なかった原因）', () => {
  // ⚠️ 2026-08-23 MK 報告「マイページで赤い 1 出ないぞ」。
  //    ナビの赤い点はカードを見た時点で消えるため、**マイページ上では常に消えた後**だった。
  //    カード側にも新着を出し、その訪問のあいだは消さない。
  const page = read('../../pages/dashboard.astro');
  assert.match(page, /id="reopen-coupon-new"/, 'カードに新着の目印が無い');
  assert.match(page, /function showCouponNewBadge/, '新着をカードへ反映していない');

  // ⚠️ 既読にする**前**に未読を確定させること（先に既読化すると常に新着なしになる）
  const load = page.slice(page.indexOf('const noticeAtLoad'), page.indexOf('markCouponCardSeenWhenVisible(noticeAtLoad)'));
  assert.ok(load.includes('showCouponNewBadge(noticeAtLoad)'), '既読化の後に判定している');
  assert.ok(load.indexOf('getCouponNotice()') < load.indexOf('showCouponNewBadge'),
    '未読の確定より先に表示を決めている');

  // カードの NEW は既読化で消さない（消えるところを見せないと届いたことが伝わらない）
  const seenFn = page.slice(page.indexOf('const seen = () =>'));
  const seenBody = seenFn.slice(0, seenFn.indexOf('};'));
  assert.doesNotMatch(seenBody, /reopen-coupon-new/, '既読化でカードの新着まで消している');
});

test('既読は端末の保存だけ（本番 schema を増やさない）', () => {
  const client = read('../../lib/upsell/upsellClient.js');
  assert.match(client, /localStorage/);
  // 保存できない環境でも落ちない
  // 種類ごとに既読を持つので JSON で保存する（1 つ見て両方消えない）
  assert.match(client, /localStorage\.setItem\(SEEN_KEY, JSON\.stringify\(seen\)\)/);
  // 保存できない環境でも落ちない
  assert.match(client, /catch \{ return \{\}; \}/);
});

// ── 読んだあともナビに残す（2026-08-25 MK 指示）──────────────
//
// > ナビのお知らせボタンは常にナビに固定したい。既読しても。残したい
//
// 以前は未読が 0 になった瞬間にナビから「お知らせ」ごと消えていた。
// 一度開くと二度と見返せない＝渡したものを確認する入口が無い状態だった。

test('既読にしても件数は残る（未読だけが 0 になる）', () => {
  const coupon = { claimed: true, claimedAt: '2026-08-18T22:07:54.000Z', usage: { known: true } };
  const unread = describeAllNotices({ coupon, seen: {} });
  assert.equal(unread.count, 1, '未読として数えていない');
  assert.equal(unread.total, 1);
  assert.equal(unread.all[0].unseen, true);

  // 読んだあと
  const seen = { [unread.all[0].kind]: unread.all[0].signature };
  const after = describeAllNotices({ coupon, seen });
  assert.equal(after.count, 0, '赤い点は消えるべき');
  assert.equal(after.total, 1, '**お知らせ自体が消えている**（ナビから無くなる）');
  assert.equal(after.all[0].unseen, false);
  assert.equal(after.all[0].label, unread.all[0].label, '文言まで失われている');
});

test('お知らせが 1 件も無いときだけ 0 件（存在しないものは出さない）', () => {
  const empty = describeAllNotices({ coupon: { claimed: false, canClaim: false } });
  assert.equal(empty.total, 0);
  assert.equal(empty.count, 0);
  assert.deepEqual(empty.all, []);
});

test('7/31 版: ナビはお知らせを取りに行かない（件数の通信をしない）', () => {
  // MK 2026-12-07: 7/31 版へ回帰。全ページ共通のナビでお知らせ API を呼ばない（Function を増やさない）。
  const layout = read('../../layouts/BaseLayout.astro');
  assert.ok(!layout.includes('getCouponNotice'), 'ナビでお知らせを取得している');
  assert.ok(!layout.includes('upsellClient'), 'ナビで upsell の通信をしている');
});

test('お知らせを読んでもナビから消さない（消すのは赤い点だけ）', () => {
  const page = read('../../pages/dashboard.astro');
  const fn = page.slice(page.indexOf('function markNoticeRead'));
  const body = fn.slice(0, fn.indexOf('\n      }\n'));
  assert.match(body, /dot\.hidden = true/, '赤い点を消していない');
  assert.doesNotMatch(body, /nav-notice[^\n]*\n?[^\n]*display = 'none'/,
    'ナビの「お知らせ」ごと消している');
  assert.ok(!body.includes("'mobile-nav-notice'"), 'ナビの「お知らせ」ごと消している');
});
