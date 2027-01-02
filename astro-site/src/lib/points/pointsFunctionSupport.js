/**
 * pointsFunctionSupport.js — ポイントの Netlify Function が共通で使う器（env・Airtable・SendGrid・HTTP）。
 * 🔴 ログに会員の情報（メール・recordId）・鍵・トークンを出さない。
 */
import { TRANSACTIONAL_MAIL_SETTINGS } from '../mail/transactionalSettings.js';
import { upstashCmdFromEnv } from './pointsLedger.js';

export const SITE_BASE = 'https://analytics.keiba.link';
const ALLOWED_ORIGINS = ['https://analytics.keiba.link', 'https://analytics-keiba.netlify.app'];

export function originAllowed(origin) {
  if (!origin) return true; // 同一オリジンの fetch は Origin を付けないことがある（Cookie は SameSite=Lax）
  return ALLOWED_ORIGINS.includes(origin) || /^https:\/\/[a-z0-9-]+--analytics-keiba\.netlify\.app$/.test(origin);
}

export function jsonResult(status, body, headers = {}) {
  return {
    statusCode: status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', ...headers },
    body: JSON.stringify(body),
  };
}

export function redisCmdOrNull(env = process.env) {
  return upstashCmdFromEnv(env);
}

export async function airtableBase(env = process.env) {
  if (!env.AIRTABLE_API_KEY || !env.AIRTABLE_BASE_ID) return null;
  const { default: Airtable } = await import('airtable');
  return new Airtable({ apiKey: env.AIRTABLE_API_KEY }).base(env.AIRTABLE_BASE_ID);
}

export async function findCustomersByEmail(base, email) {
  const escaped = String(email).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const recs = await base('Customers').select({ filterByFormula: `LOWER(TRIM({Email})) = '${escaped}'`, maxRecords: 2 }).firstPage();
  return recs.map((r) => ({ id: r.id, fields: r.fields || {} }));
}

export async function findCustomerById(base, rid) {
  try {
    const r = await base('Customers').find(rid);
    return { id: r.id, fields: r.fields || {} };
  } catch (e) {
    if (e && (e.statusCode === 404 || e.error === 'NOT_FOUND' || e.error === 'MODEL_ID_NOT_FOUND')) return null;
    throw e;
  }
}

/** 有料の毎月の継続の候補（有効期限が今日以降・Free でない）。判定は resolveMembership が最終 */
export const PAID_CANDIDATE_FORMULA = "AND(NOT({有効期限}=''),NOT(IS_BEFORE({有効期限},TODAY())),NOT(LOWER({プラン}&'')='free'))";

export async function selectCustomers(base, filterByFormula) {
  const recs = await base('Customers').select({ pageSize: 100, filterByFormula }).all();
  return recs.map((r) => ({ id: r.id, fields: r.fields || {} }));
}

/** 休眠の候補（最終ログインが cutoff 以前か空）。cutoff は YYYY-MM-DD（検証済み） */
export function dormantCandidateFormula(cutoffDateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffDateKey)) throw new Error('invalid_cutoff');
  return `OR({最終ログイン}='',IS_BEFORE({最終ログイン},DATEADD('${cutoffDateKey}',1,'days')))`;
}

/** 取引のメール（クリック計測なし＝リンク検査で使えなくならない） */
export async function sendTransactional(env, { to, subject, text, html }) {
  if (!env.SENDGRID_API_KEY) throw new Error('sendgrid_not_configured');
  const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.SENDGRID_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mail_settings: TRANSACTIONAL_MAIL_SETTINGS,
      personalizations: [{ to: [{ email: to }] }],
      from: { email: env.SENDGRID_FROM_EMAIL || 'noreply@analytics.keiba.link', name: 'KEIBA Analytics' },
      subject,
      content: [{ type: 'text/plain', value: text }, { type: 'text/html', value: html }],
      tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: true } },
      categories: ['ak-points'],
    }),
  });
  if (res.status >= 300) throw new Error(`sendgrid_${res.status}`);
}
