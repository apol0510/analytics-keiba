/**
 * premiumRenewalEmail.js — Premium 期限前・失効後リマインドの本文（純粋）
 *
 * 2026-12-24: 今の料金ページ（2026-07-31 版・MK 2026-12-07 決定）に合わせた。
 *   - 案内は **Premium 年払い ¥49,800（銀行振込）**だけ（ボタンもこれだけ）。
 *     料金ページに無くなった「Premium 月額 ¥4,980・中央版／南関版 ¥2,980（カード）」は案内しない
 *   - 契約の種類（月払い・年払い）は書かない。銀行振込の年払いの方が PlanType=Monthly で記録されていることがあり、
 *     「月払い」と書くと契約と違う案内になる
 * ボタンは `/login/?next=/pricing/`（ログイン後に料金ページ）。配信停止リンクは共通シェルのフッター。
 */
import { renderMarketingHtml, renderMarketingText, renderCta, escapeHtml, withEmailUtm } from '../marketingEmailShell.js';
import { STAGE, PREMIUM_RENEWAL_CAMPAIGN_ID } from './premiumRenewalPolicy.js';
import { REGULAR_PREMIUM_ANNUAL_YEN } from '../lightRenewal/lightRenewalPolicy.js';
import { jpDate } from '../lightRenewal/lightRenewalEmail.js';

/** 月額換算（/pricing/ の「月額換算 ¥4,150/30日」と同じ計算） */
const MONTHLY_EQUIVALENT_YEN = REGULAR_PREMIUM_ANNUAL_YEN / 12;

export const PREMIUM_RENEWAL_CTA_URL = 'https://analytics.keiba.link/login/?next=/pricing/';

const yen = (n) => `¥${Number(n).toLocaleString('ja-JP')}`;
const md = (ymd) => { const [, m, d] = String(ymd).split('-').map(Number); return `${m}月${d}日`; };

export function subjectFor({ stage, cycle }) {
  if (stage === STAGE.PRE) return `Premium の期限は${md(cycle)}まで｜中央・南関の全レースの買い目を、この先 1 年も`;
  return '中央・南関の全レースの買い目をもう一度｜Premium 再開のご案内';
}

export function contentFor({ stage, cycle, name }) {
  const pre = stage === STAGE.PRE;
  const salutation = name ? `${String(name).trim()} 様` : 'Premium プランをご利用のお客様へ';
  const body = [
    pre
      ? 'いつも KEIBA Analytics の Premium プランをご利用いただき、ありがとうございます。'
      : 'KEIBA Analytics の Premium プランをご利用いただき、ありがとうございました。',
    pre
      ? `ご利用中の Premium プランの有効期限は ${jpDate(cycle)} です。`
      : `Premium プランの有効期限は ${jpDate(cycle)} で終了しました。`,
    'Premium 年払いなら、1R から最終レースまで、中央・南関の全レースの馬単の買い目を 1 年間ご覧いただけます。',
    'メインの前のレースでも、最終レースでも、的中を狙えます。',
  ].join('\n');
  return {
    salutation,
    headline: pre ? '全レースの買い目を、この先 1 年も' : '全レースの買い目を、もう一度',
    preheader: `1R から最終レースまで、中央・南関の全レース。Premium 年払い ${yen(REGULAR_PREMIUM_ANNUAL_YEN)}/年（月額換算 ${yen(MONTHLY_EQUIVALENT_YEN)}）。`,
    body,
    premium: {
      title: `Premium 年払い ${yen(REGULAR_PREMIUM_ANNUAL_YEN)}／年（月額換算 ${yen(MONTHLY_EQUIVALENT_YEN)}）`,
      detail: '中央・南関の全レース（1R〜12R）の買い目を 1 年間。お支払いは銀行振込です。',
    },
    steps: 'お手続き: ①お振込み → ②料金ページの報告フォームをご送信 → ③入金確認後、ご利用開始',
    cta: { label: pre ? '年払いで Premium を続ける' : '年払いで Premium を再開する', url: PREMIUM_RENEWAL_CTA_URL },
    ctaNote: 'ログインすると、料金ページが開きます。',
    footerNote: 'このメールは Premium プランをご契約いただいた方へお送りしています。',
  };
}

const heading = (text) => `<p style="margin:18px 0 6px;font-size:15px;line-height:1.7;font-weight:bold;color:#1f2937;">${escapeHtml(text)}</p>`;
const detail = (text) => `<p style="margin:0 0 6px;font-size:14px;line-height:1.8;color:#4b5563;">${escapeHtml(text)}</p>`;

export function renderPremiumRenewalEmail({ stage, cycle, name }) {
  const c = contentFor({ stage, cycle, name });
  const baseHtml = renderMarketingHtml({
    salutation: c.salutation, headline: c.headline, preheader: c.preheader, body: c.body,
    cta: c.cta, ctaNote: c.ctaNote, footerNote: c.footerNote, utmCampaign: PREMIUM_RENEWAL_CAMPAIGN_ID,
  });
  // 共通シェルのボタンの前後に、料金と手続きの流れを差し込む（ボタンは 1 つのまま）
  const button = renderCta(c.cta, PREMIUM_RENEWAL_CAMPAIGN_ID);
  const block = [heading(c.premium.title), detail(c.premium.detail), button, detail(c.steps)].join('\n');
  const html = baseHtml.replace(button, () => block);
  const text = renderMarketingText({
    salutation: c.salutation, headline: c.headline,
    body: [
      c.body, '', c.premium.title, c.premium.detail,
      `${c.cta.label}:`, withEmailUtm(c.cta.url, PREMIUM_RENEWAL_CAMPAIGN_ID), '', c.steps,
    ].join('\n'),
    ctaNote: c.ctaNote, footerNote: c.footerNote,
  });
  return { subject: subjectFor({ stage, cycle }), html, text };
}
