/**
 * bankPayerRecord.js — 銀行振込の申込と着金を照合するための控え（MK 決定 2026-12-23・MKD-0197）
 *
 * お客様が書いた「お振込みの名義（カタカナ）」・金額・振込日を、申込が Airtable に反映された時点で Netlify Blobs に残す
 * （照合する側の Mac は Netlify の権限で読む。Redis の鍵は秘密の値で外から読めない）。
 * 運用側の照合（~/ops/bank-match）がこの控えと銀行の入金明細を突き合わせ、1 件だけに一致したときに
 * `PaymentConfirmed` を立てる。昇格そのものは従来どおり `confirm-bank-payment.js` だけが行う。
 *
 * - 有料の権限はここでは一切変えない。控えを残せなくても申込は受理する。
 * - 1 会員 1 件（新しい申込で置き換わる）。鍵は recordId だけ・メールアドレスは入れない。
 */
/** Netlify Blobs の store（key = Airtable recordId）。本登録が終わった控えは照合側が消す */
export const BANK_PAYER_STORE = 'ak-bank-payer';

/** 控えの内容。照合に使えない申込（金額・名義・日付が無い）は null */
export function buildBankPayerRecord({ transferName, transferDate, amount, planName, planType, nowMs }) {
  const name = String(transferName || '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name || !Number.isInteger(amount) || amount <= 0 || !planName || !planType) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(transferDate || ''))) return null;
  return { v: 1, name, date: transferDate, amount, plan: planName, planType, at: new Date(nowMs).toISOString() };
}

async function openStore(event) {
  const { getStore, connectLambda } = await import('@netlify/blobs');
  connectLambda(event);
  return getStore(BANK_PAYER_STORE);
}

/** 控えを残す。例外は投げない（申込を止めない）。成功で true */
export async function saveBankPayer({ recordId, event, store, nowMs = Date.now(), ...application }) {
  try {
    const record = buildBankPayerRecord({ ...application, nowMs });
    if (!recordId || !record) return false;
    await (store || await openStore(event)).setJSON(String(recordId), record);
    return true;
  } catch {
    return false;
  }
}
