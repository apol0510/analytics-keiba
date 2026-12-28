/**
 * blockedSenders.js — お問い合わせの受信を拒否する差出人（MK 2026-12-19・MKD-0116・KI と同じ一覧）
 *
 * 営業メールを繰り返し送ってくる差出人。受け付けたように 200 を返すだけで、
 * 自動返信・運営への通知・ASE への控えを一切出さない（決して相手に連絡しない）。
 * アドレスは置かず、アドレスとドメインの sha256 だけを持つ（小文字・前後の空白を除く）。
 */
import { createHash } from 'node:crypto';

const BLOCKED = new Set([
  'eb682c8e70f97efcfc5821936e551fa643fb1da541f5d548b54ae81b7e15485b', // アドレス（12-19）
  '7bf3edf2ea1496f4e6cb2a249fb78c232ae6f28e178d58f5e91c8fe048943d3b', // そのドメイン
  '473303c10ae9cd7fc96d97fb7d9a5ebb839daba86be3bee41e92d54a85b0dba7', // アドレス（12-18）
  'b2f0c772ce62abe482110acf730cdb4596b8aae82c0cb67c30247ccf804101da', // そのドメイン
]);

const sha = (s) => createHash('sha256').update(s).digest('hex');

/** アドレスかそのドメインが受信拒否の対象か */
export function isBlockedSender(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e.includes('@')) return false;
  return BLOCKED.has(sha(e)) || BLOCKED.has(sha(e.slice(e.lastIndexOf('@') + 1)));
}
