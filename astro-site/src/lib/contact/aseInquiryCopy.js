/**
 * aseInquiryCopy.js — 問い合わせの控えを AI SALES ENGINE（ASE）の受け口へ 1 通送る（単一源）
 *
 * ASE-029（MK 2026-12-05・サポート連動型営業）:
 *   各フォームは運営への通知に加えて、機械で読める控えを ASE の受け口へ送る。
 *   受け口の契約（ai-sales-engine/src/support/intake.ts）:
 *     - 宛先  inquiry@reply.ai-membership-cloud.com
 *     - 件名  `[ASE-INQUIRY] analytics-keiba`
 *     - 本文  text/plain の JSON {v:1, business, email, name, topic, message, form, at}
 *     - 送信元ドメインの DKIM が keiba.link で pass すること（From は @keiba.link だけ）
 *
 * お客様の送信は決して止めない: 例外は投げず、約 3 秒で打ち切り、失敗はステータスだけを記録する
 * （メールアドレス・本文はログに出さない）。env は足さない（AK の Netlify env は 4KB 上限ぎりぎり）。
 */

export const ASE_INQUIRY_ADDRESS = 'inquiry@reply.ai-membership-cloud.com';
export const ASE_BUSINESS_ID = 'analytics-keiba';
export const ASE_INQUIRY_SUBJECT = `[ASE-INQUIRY] ${ASE_BUSINESS_ID}`;
export const ASE_COPY_TIMEOUT_MS = 3000;
const SENDGRID_SEND_URL = 'https://api.sendgrid.com/v3/mail/send';

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** 控えの本文（ASE が JSON.parse する）。 */
export function buildAseInquiryPayload({ email, name, topic, message, form, at }) {
  return {
    v: 1,
    business: ASE_BUSINESS_ID,
    email: str(email),
    name: str(name),
    topic: str(topic),
    message: str(message),
    form: str(form),
    at: at instanceof Date ? at.toISOString() : new Date().toISOString(),
  };
}

/** SendGrid v3 mail/send の body。From は keiba.link（DKIM）の送信元だけ。 */
export function buildAseInquiryMail({ from, ...fields }) {
  return {
    personalizations: [{ to: [{ email: ASE_INQUIRY_ADDRESS }], subject: ASE_INQUIRY_SUBJECT }],
    from: { email: from },
    content: [{ type: 'text/plain', value: JSON.stringify(buildAseInquiryPayload(fields)) }],
    tracking_settings: {
      click_tracking: { enable: false },
      open_tracking: { enable: false },
    },
  };
}

/**
 * 控えを送る。成功で true・それ以外は false（例外は投げない）。
 * @param {{ apiKey: string, from: string, email: string, name?: string,
 *   topic?: string, message: string, form: 'contact'|'premium', at?: Date,
 *   fetchImpl?: typeof fetch, timeoutMs?: number }} args
 */
export async function sendAseInquiryCopy({ apiKey, from, fetchImpl = globalThis.fetch, timeoutMs = ASE_COPY_TIMEOUT_MS, ...rest }) {
  try {
    if (!apiKey) { console.error('[ase-copy] skipped no-key'); return false; }
    if (!/@keiba\.link$/i.test(str(from))) { console.error('[ase-copy] skipped from-domain'); return false; }
    const post = () => fetchImpl(SENDGRID_SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildAseInquiryMail({ from, ...rest })),
      // 素の AbortSignal は esbuild 同梱で airtable SDK を壊す（airtableAbortSignalBundle.guard）→ globalThis 経由
      signal: globalThis.AbortSignal.timeout(timeoutMs),
    });
    let res = await post();
    // 受け付けられなかったと分かる応答（429・5xx）だけ 1 回やり直す。結果が不明な打ち切り・通信エラーではやり直さない
    if (res && (res.status === 429 || res.status >= 500)) res = await post();
    if (!res || !res.ok) { console.error('[ase-copy] failed', res ? res.status : 'no-response'); return false; }
    return true;
  } catch (error) {
    console.error('[ase-copy] failed', (error && error.name) || 'Error');
    return false;
  }
}

/**
 * 控えを送り、届けられなければ運営へ 1 通知らせる（ASE の受付に載らないお問い合わせを作らない）。
 * お客様の送信は止めない。知らせの本文に、お客様のアドレス・お問い合わせ本文は載せない。
 * @param {object} args sendAseInquiryCopy と同じ
 * @param {(msg: { subject: string, text: string }) => Promise<unknown>} alertAdmin
 */
export async function copyToAseOrAlert(args, alertAdmin) {
  if (await sendAseInquiryCopy(args)) return true;
  try {
    await alertAdmin({
      subject: '【要手動対応】お問い合わせの控えを ASE へ渡せませんでした',
      text: `お問い合わせ（種類: ${str(args.topic)}・フォーム: ${str(args.form)}）の控えが ASE に届いていません。直前に届いている「お問い合わせ」のメールを見て対応してください。`,
    });
  } catch (error) {
    console.error('[ase-copy] alert failed', (error && error.name) || 'Error');
  }
  return false;
}
