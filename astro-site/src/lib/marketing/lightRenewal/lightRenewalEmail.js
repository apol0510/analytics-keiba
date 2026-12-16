/**
 * lightRenewalEmail.js — Light 月払い 期限前・失効後リマインドの本文（純粋）
 *
 * 2026-12-16: 今の料金ページ（2026-07-31 版・MK 2026-12-07 決定）に合わせた。
 *   - **主な案内は Premium 年払いの乗り換え特典 ¥44,820（Light 会員さま限定・通常 ¥49,800・銀行振込）**（ボタンはこれだけ）。
 *     料金ページに無くなった「Premium 月額 ¥4,980（カード）」は案内しない
 *   - Light の継続・再開は返信で受ける（ログイン中の Light 会員の料金ページは上位プランだけを表示し、Light のカードは出ない）
 * ボタンは `/login/?next=/pricing/`（ログイン後に乗り換え特典の価格が表示される料金ページへ）。
 *
 * 本文に書くのは spec にある事実だけ（価格・期限・手続き方法）。煽らない。
 * 配信停止リンクは本文に書かない（共通シェルのフッターが付ける）。
 */
import { renderMarketingHtml, renderMarketingText, renderCta, escapeHtml, withEmailUtm } from '../marketingEmailShell.js';
import {
  STAGE, SWITCH_PRICE_YEN, REGULAR_PREMIUM_ANNUAL_YEN, LIGHT_MONTHLY_YEN, switchDeadlineFor, addDays, LIGHT_RENEWAL_CAMPAIGN_ID,
} from './lightRenewalPolicy.js';

/** Light を 1 年（12 回）続けた場合の合計・乗り換え特典との差・月額換算（/pricing/ の FAQ と同じ計算） */
const LIGHT_YEAR_YEN = LIGHT_MONTHLY_YEN * 12;
const SAVING_YEN = LIGHT_YEAR_YEN - SWITCH_PRICE_YEN;
const MONTHLY_EQUIVALENT_YEN = SWITCH_PRICE_YEN / 12;

export const LIGHT_RENEWAL_CTA_URL = 'https://analytics.keiba.link/login/?next=/pricing/';

const yen = (n) => `¥${Number(n).toLocaleString('ja-JP')}`;
export function jpDate(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return `${y}年${m}月${d}日`;
}
const md = (ymd) => { const [, m, d] = String(ymd).split('-').map(Number); return `${m}月${d}日`; };

/** 件名 */
export function subjectFor({ stage, cycle }) {
  if (stage === STAGE.PRE) return `Light の期限は${md(cycle)}まで｜全レースの買い目が見られる Premium へ、会員さま限定 ${yen(SWITCH_PRICE_YEN)}/年`;
  return `${md(switchDeadlineFor(cycle))}まで｜全レースの買い目が見られる Premium を、会員さま限定 ${yen(SWITCH_PRICE_YEN)}/年で`;
}

/** 本文の材料（HTML / text で共通）*/
export function contentFor({ stage, cycle, name }) {
  const pre = stage === STAGE.PRE;
  const deadline = switchDeadlineFor(cycle);
  const salutation = name ? `${String(name).trim()} 様` : 'Light プランをご利用のお客様へ';
  const premium = {
    title: `Premium 年払い 会員さま限定 ${yen(SWITCH_PRICE_YEN)}／年（通常 ${yen(REGULAR_PREMIUM_ANNUAL_YEN)}）`,
    cta: '乗り換え特典価格で Premium にする',
    detail: `月額換算 ${yen(MONTHLY_EQUIVALENT_YEN)}。Light を 1 年続けた場合（${yen(LIGHT_YEAR_YEN)}）より ${yen(SAVING_YEN)} お得に、中央・南関の全レース（1R〜12R）の買い目をご覧いただけます。お支払いは銀行振込です。`,
  };
  const deadlineLine = pre ? '' : `乗り換え特典の価格でお申し込みいただけるのは ${jpDate(deadline)} までです。`;
  const lightLine = pre
    ? `Light（${yen(LIGHT_MONTHLY_YEN)}／30日・メインレースの買い目）の継続は、このメールへのご返信で承ります。`
    : `Light（${yen(LIGHT_MONTHLY_YEN)}／30日・メインレースの買い目）の再開は、このメールへのご返信で承ります。`;
  const body = [
    pre
      ? 'いつも KEIBA Analytics の Light プランをご利用いただき、ありがとうございます。'
      : 'KEIBA Analytics の Light プランをご利用いただき、ありがとうございました。',
    pre
      ? `ご利用中の Light プランの有効期限は ${jpDate(cycle)} です。`
      : `Light プランの有効期限は ${jpDate(cycle)} で終了しました。`,
    'Premium なら、メインレースに加えて、1R から最終レースまで、中央・南関の全レースの馬単の買い目をご覧いただけます。',
    'メインの前のレースでも、最終レースでも、的中を狙えます。',
  ].join('\n');
  return {
    salutation,
    headline: '全レースの買い目が見られる Premium へ',
    preheader: pre
      ? `1R から最終レースまで、中央・南関の全レース。Light 会員さま限定の乗り換え特典 ${yen(SWITCH_PRICE_YEN)}/年（月額換算 ${yen(MONTHLY_EQUIVALENT_YEN)}）。`
      : `乗り換え特典 ${yen(SWITCH_PRICE_YEN)}/年（月額換算 ${yen(MONTHLY_EQUIVALENT_YEN)}）は ${jpDate(deadline)} まで。`,
    body,
    premium,
    deadlineLine,
    lightLine,
    ctaNote: 'ログインすると、乗り換え特典の価格が表示された料金ページが開きます。',
    footerNote: 'このメールは Light プラン（月払い）をご契約いただいた方へお送りしています。',
    deadline,
  };
}

const optionHeading = (text) => `<p style="margin:18px 0 6px;font-size:15px;line-height:1.7;font-weight:bold;color:#1f2937;">${escapeHtml(text)}</p>`;
const optionDetail = (text) => `<p style="margin:0 0 6px;font-size:14px;line-height:1.8;color:#4b5563;">${escapeHtml(text)}</p>`;

/**
 * HTML と text を同時に作る。配信停止 URL は共通シェルの印（`{{unsubscribeUrl}}`）のまま返す。
 * @returns {{subject: string, html: string, text: string}}
 */
export function renderLightRenewalEmail({ stage, cycle, name }) {
  const c = contentFor({ stage, cycle, name });
  const premiumCta = { label: c.premium.cta, url: LIGHT_RENEWAL_CTA_URL };

  // 共通シェルの CTA は 1 つ。ボタンは Premium への乗り換えだけ（Light の継続は本文の補足）
  const baseHtml = renderMarketingHtml({
    salutation: c.salutation, headline: c.headline, preheader: c.preheader, body: c.body,
    cta: premiumCta, ctaNote: c.ctaNote, footerNote: c.footerNote, utmCampaign: LIGHT_RENEWAL_CAMPAIGN_ID,
  });
  const button = renderCta(premiumCta, LIGHT_RENEWAL_CAMPAIGN_ID);
  const block = [
    optionHeading(c.premium.title), optionDetail(c.premium.detail), button,
    c.deadlineLine && optionDetail(c.deadlineLine), optionDetail(c.lightLine),
  ].filter(Boolean).join('\n');
  const html = baseHtml.replace(button, block);

  const text = renderMarketingText({
    salutation: c.salutation, headline: c.headline,
    body: [
      c.body, '',
      c.premium.title, c.premium.detail, `${c.premium.cta}:`, withEmailUtm(LIGHT_RENEWAL_CTA_URL, LIGHT_RENEWAL_CAMPAIGN_ID), '',
      ...[c.deadlineLine, c.lightLine].filter(Boolean),
    ].join('\n'),
    ctaNote: c.ctaNote, footerNote: c.footerNote,
  });
  return { subject: subjectFor({ stage, cycle }), html, text };
}
