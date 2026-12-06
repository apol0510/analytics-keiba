/**
 * cdnCache.mjs — 公開 SSR ページを Netlify のエッジに短時間だけ載せる
 *
 * ── なぜページ側で設定するか（2026-08-31 に実測して判明）─────────
 * 最初は `netlify.toml` の `[[headers]]` に `Netlify-CDN-Cache-Control` を書いたが、
 * **SSR 応答には届かなかった**。deploy preview で実測すると毎回
 *   `cache-status: "Netlify Edge"; fwd=miss`
 *   `cache-status: "Netlify Durable"; fwd=bypass`
 * のままで、エッジを素通りしていた（応答自身の `Cache-Control: no-cache` が勝つ）。
 * そのため **SSR 応答そのものにヘッダを付ける**方式へ変更した。
 *
 * ── 何を変えて、何を変えないか ────────────────────────────────
 * - `Netlify-CDN-Cache-Control` … Netlify のエッジにだけ効く。**これだけを設定する**
 * - `Cache-Control` … ブラウザ向け。**触らない**ので利用者から見た鮮度は従来どおり
 * デプロイのたびにエッジは無効化されるため、データ更新（= deploy）は即座に反映される。
 *
 * ── 使ってよいページ ──────────────────────────────────────────
 * **Cookie・会員判定・個人情報を一切使わない公開ページだけ。**
 * 個人化されたページに付けると、ある利用者向けの HTML を別の利用者へ配信し得る。
 * `scripts/check-cdn-cache-safety.mjs` が、この関数を呼ぶページに
 * `Astro.cookies` / `gatePaidPage` / `verifyPlanAccess` / `requireAuth` /
 * `AccessControl` / `SessionKeepAlive` / `credentials: 'include'` が
 * 含まれていないことを CI で検査する。
 */

/**
 * 公開ページのエッジ保持（2026-12-02 改定）:
 *   `public, durable, s-maxage=3600, stale-while-revalidate=3600`（ただし次の JST 0 時で打ち切る）
 *
 * - `durable` は 2026-10-01 に追加。無いとキャッシュがエッジ拠点ごとに分かれ、
 *   拠点ごとの初回が毎回 SSR Function を起動していた（本番実測で
 *   `cache-status: "Netlify Durable"; fwd=bypass`）。AK は月 約16万回の起動で
 *   無料枠 125,000 を超え、2026-08・09（と 10・11 月）の請求に Functions $25 が乗っていた。
 *   `durable` があると全拠点で 1 つのキャッシュを共有する。
 *   keiba-data で 2026-06 に同じ対策を入れ効果を確認済み（keiba-data `docs/netlify-billing-incident-keiba-data.md`）。
 *   ⚠️ 削除しない（請求が $19 → $44 に戻る）。
 * - 保持 5 分 → 1 時間（2026-12-02）。5 分だと人の多いページは 5 分ごとに再生成が走り、
 *   1 ページ 1 日 150 回前後 SSR を起動していた（2026-12-01 の `[ssr-path]` 実測: /free/nankan 149 回 等）。
 *   **対象ページの中身はリポジトリのデータ（= deploy で入れ替わる）と JST の日付だけで決まる**。
 *   deploy のたびにエッジは無効化されるので、データの更新は従来どおり即時に反映される。
 *   時刻で動く部分（カウントダウン・次のレース・LIVE の ✅）はブラウザ側で毎秒／毎分描き直している。
 * - **保持と stale 配信の合計が次の JST 0 時を越えない**（cdnCacheWithinJstDay）。
 *   旧設定の stale-while-revalidate=86400 は、夜に閲覧が途切れると翌朝の最初の 1 回に前日の HTML を返し得た。
 * - 🛑 時・分で中身が変わるページ（発走時刻で公開範囲が変わる等）には使わない。
 */
export const PUBLIC_PAGE_CACHE = Object.freeze({ maxAge: 3600, swr: 3600 });

/**
 * 日中（JST 12:00）の値。説明・検査用（check-cdn-cache-safety.mjs が durable を確かめる）。
 * 実際の応答は cdnCacheWithinJstDay で 0 時に向けて切り詰める。
 */
export const PUBLIC_CDN_CACHE = 'public, durable, s-maxage=3600, stale-while-revalidate=3600';

const JST_OFFSET_MS = 9 * 3600 * 1000;

/** 次の JST 0 時までの秒数（切り捨て） */
export function secondsUntilJstMidnight(nowMs) {
  const dayMs = 86400 * 1000;
  const jst = nowMs + JST_OFFSET_MS;
  return Math.floor((dayMs - (((jst % dayMs) + dayMs) % dayMs)) / 1000);
}

/**
 * `public, durable, s-maxage=<maxAge>, stale-while-revalidate=<swr>` を、生成から stale 配信の終わりまでが
 * 次の JST 0 時を越えないように切り詰めて返す。載せられない（0 時まで 1 秒未満）ときは null。
 */
export function cdnCacheWithinJstDay(nowMs, { maxAge, swr }) {
  const rest = secondsUntilJstMidnight(nowMs);
  const s = Math.min(maxAge, rest);
  if (s < 1) return null;
  const w = Math.max(0, Math.min(swr, rest - s));
  return w > 0 ? `public, durable, s-maxage=${s}, stale-while-revalidate=${w}` : `public, durable, s-maxage=${s}`;
}

/**
 * キャッシュの区別に使うクエリだけを `Netlify-Vary: query=a|b` で指定する（2026-12-02）。
 * Function の応答は既定で**全クエリ**がキャッシュの鍵に入るため、メール・SNS の `utm_*`・`fbclid`・`gclid` 等が
 * 付いた URL は毎回キャッシュに外れて SSR Function を起動していた（2026-12-01 の起動の 2 割がクエリ付き）。
 * 列挙しないクエリは鍵に入らず、同じ応答を共有する（Netlify docs「Cache key variation」）。
 * ページがクエリを 1 つも読まないときは、どのリクエストにも付かない名前（NO_QUERY_KEY）だけを列挙する。
 * 🛑 ページが `Astro.url.searchParams.get('x')` で読む名前は必ず `query` に入れる（check-cdn-cache-safety.mjs が検査）。
 */
export const NO_QUERY_KEY = '_';

/** `Netlify-Vary` の値。読むクエリが無ければ NO_QUERY_KEY だけ */
export function netlifyVaryForQuery(query = []) {
  const names = [...new Set((query || []).filter((q) => /^[A-Za-z0-9_-]+$/.test(q)))];
  return `query=${(names.length ? names : [NO_QUERY_KEY]).join('|')}`;
}

/**
 * 公開 SSR ページの応答をエッジへ載せる（Cookie・会員判定を使わないページだけ）。
 * `Cache-Control`（ブラウザ向け）は触らない。
 * @param {{ response: { headers: Headers } }} astro `Astro` をそのまま渡す
 * @param {{ query?: string[], nowMs?: number }} [opts] query … ページが読むクエリ名（例: ['date']）。それ以外のクエリはキャッシュを分けない
 */
export function setPublicCdnCache(astro, { query = [], nowMs = Date.now() } = {}) {
  const v = cdnCacheWithinJstDay(nowMs, PUBLIC_PAGE_CACHE);
  if (!v) return;
  astro.response.headers.set('Netlify-CDN-Cache-Control', v);
  astro.response.headers.set('Netlify-Vary', netlifyVaryForQuery(query));
}

/**
 * 無料 LIVE ボードの公開 JSON（/api/free-board/live.json）。鮮度は従来どおり 60 秒。
 * 当日の全レースが確定（final）した後は内容が変わらないので 10 分。どちらも JST 0 時で打ち切る。
 * `durable` が無いと拠点ごとの初回が毎回 Function を起動していた（2026-12-02 本番実測 `Netlify Durable; fwd=bypass`・
 * 2026-12-01 の SSR 起動 2,870 回のうち 893 回がこの API）。
 */
export const LIVE_API_CACHE = Object.freeze({ maxAge: 60, swr: 60 });
export const LIVE_API_FINAL_CACHE = Object.freeze({ maxAge: 600, swr: 60 });

/** 公開 JSON の応答ヘッダ（Cookie・会員判定を使わない API だけ）。Cache-Control（ブラウザ向け）は従来どおり毎回再検証 */
export function publicLiveJsonHeaders(nowMs, { final = false } = {}) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=0, must-revalidate' };
  const v = cdnCacheWithinJstDay(nowMs, final ? LIVE_API_FINAL_CACHE : LIVE_API_CACHE);
  // Netlify-Vary は付けない: API ルートの応答は adapter が `Netlify-Vary: query` を付け直す（2026-12-02 deploy preview で実測）。
  // ブラウザは常にクエリ無しの LIVE_URL を読むので鍵は 1 つになる。
  if (v) headers['Netlify-CDN-Cache-Control'] = v;
  return headers;
}
