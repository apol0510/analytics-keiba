/**
 * /api/upsell-session.json — `/api/upsell.json` の中身そのもの（Cookie のある要求の書き換え先・2026-12-03）
 *
 * `public/_redirects` は `ak_session` の無い `/api/upsell.json` を静的 404 にして SSR を起動しない。
 * Cookie のある要求はこのパスへ書き換えて、同じ handler に届ける。
 * （同じパスへの書き換えは Netlify が無視し、`/.netlify/functions/ssr` への書き換えは handler に届かなかった。
 *  どちらも deploy preview 962 の実測）
 *
 * ⚠️ 判定・文言・認可は `upsell.json.js` だけが持つ。ここに処理を書かない（`functionBudget.test.mjs` が検査）。
 */
export { GET, prerender } from './upsell.json.js';
