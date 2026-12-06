# AK ポイント（2026-12-02 MK 決定）と KEIBA OWNER 割引コードの共通の受け口

本書が AK のポイント制度の正本である。KI も同じ規則で作る（MK 12-02「KIもAKと同じにして」）。
KI と AK の**台帳は独立**し、共通なのは **KEIBA OWNER（KO）の割引コードの受け口（§7）だけ**である。
KO は AK・KI の Airtable を読まない。

## 1. 目的（MK 12-02）

毎日の訪問の習慣・無料会員の増加・休眠会員の復活・有料会員の継続・メルマガの反応・KEIBA OWNER の契約。
AK・KI を、KEIBA OWNER の見込み客を育てる販売導線にする。

## 2. 基本（MK 決定）

| 項目 | 値 |
|---|---|
| 価値 | **1pt＝1円分**の KEIBA OWNER 購入割引 |
| 使える商品 | KEIBA OWNER の買い切り（現在 398,000 円） |
| 獲得できる人 | 無料会員・有料会員の両方 |
| 有効期限 | 獲得日（JST）から **365 日**。付与ごとに期限を持ち、**期限の近いものから**使う |
| 既存の残高 | 新制度の開始日の残高をそのまま引き継ぐ（AK は 1,555 人）。期限は**開始日から 365 日** |
| 期限の延長 | ログインで既存ポイントの期限を延ばさない |
| 失効の通知 | 失効の 30 日前・7 日前 |

## 3. ログインポイント（MK 決定・数え方は Claude が確定）

| 獲得 | pt |
|---|---|
| 朝（JST 0:00〜10:59）に訪問 | 10 |
| 昼（JST 11:00〜15:59）に訪問 | 10 |
| 夜（JST 16:00〜23:59）に訪問 | 10 |
| 同じ日に朝・昼・夜の 3 つすべて（コンプリート） | 10 |
| 1 日の上限（キャンペーン倍率なし） | 40 |
| 7 日連続 | 100 |
| 30 日連続 | 500 |
| 有料会員の毎月の継続 | 1,000 |

数え方:

- **「ログイン」＝ログイン状態でサイトのページを開くこと**。ログアウト・再ログインは要らない。
  ブラウザがその時間帯でまだ受け取っていなければ `points-visit` を 1 回呼ぶ。判定と記録はサーバー側。
- 本人の確認: 有料会員は有料のセッション（`ak_session`）。無料会員は、メールのリンクで一度だけ本人を確かめ、ポイント用の署名付き Cookie（`ak_pts`・有効 400 日・訪問で延長）を受け取る。
  メールアドレスの入力だけのログインでは付与しない（他の会員への誤付与を防ぐ）。
- 同じ時間帯の 2 回目以降・リロード・複数の端末は、**会員 × 日付 × 時間帯**の記録で 1 回に限る（サーバーで原子的に判定）。
- **連続の 1 日＝その日（JST）に 1 回以上ログインポイントを受け取った日**。前の日に受け取っていなければ連続は 1 から数え直す。
- 連続の特典は、連続日数が **7 の倍数になるたびに 100pt**、**30 の倍数になるたびに 500pt**（30 日の後も続ければ、また貯まる）。210 日目のように両方に当たる日は両方。
- 有料の毎月の継続は、**暦月（JST）ごとに 1 回**。その月に有料の契約が有効な会員へ、毎日の定期処理が付与する（訪問は不要）。
  月払い・年払い・銀行振込を問わない。無料の特典（promotional grant）だけの会員は対象外（支払いのある契約が対象）。
- 無料と有料の差は、毎月の 1,000pt だけ。キャンペーンは対象を絞れる（§5）。

## 4. 台帳（AK・KI それぞれ独立）

- 正本は台帳（AK は Upstash Redis の `ak:pts:v1:*`）。Airtable の `ポイント` 列は**開始日の残高の写し**として凍結し、以後は書かない。
- 期限ごとのまとまり（lot）: `期限日 → 残り pt`。使うときは期限の早い順。期限日を過ぎた分は失効。
- 履歴（すべて残す）: `grant`（付与・理由つき）/ `opening`（開始残高）/ `reserve`（KO コードの予約）/ `confirm`（KO で利用確定）/ `release`（取消・期限切れでの返還）/ `expire`（失効）/ `adjust`（運営の調整）。
- 付与・予約・返還は 1 回の原子的な処理（Lua）で、**冪等キー**（例 `login:2026-12-02:am`・`streak7:2026-12-08`・`paid:2026-12`・`camp:<id>`・`opening`）を持つ。同じキーは 2 回目を何もしない。
- 返還は、予約したときの期限のまとまりへ戻す。戻す時点で期限が過ぎていれば、**返還日から 30 日**の期限で戻す（予約のせいでポイントが消えないように）。

## 5. キャンペーン（管理画面）

管理画面から企画・予約・変更する。項目: 名前・開催期間（JST）・対象・種類・付与 pt・倍率・告知文。

| 種類 | 内容 |
|---|---|
| `login_multiplier` | 期間中のログインポイント（朝・昼・夜・コンプリート）を 2 倍・3 倍 |
| `visit_bonus` | 期間中に 1 回訪問した対象者へ 1 回だけ付与（重賞記念・期間限定プレゼント・年末年始・感謝） |

対象: `all` / `free` / `paid` / `new_paid`（期間中に有料の契約が始まった方＝有料会員登録キャンペーン）/ `dormant`（期間の開始前に N 日以上ログインのなかった方＝休眠会員の復活）。
同じ期間に倍率が重なったら大きい方を使う（掛け合わせない）。

## 6. マイページ

保有ポイント・今日の朝昼夜とコンプリート・連続日数・開催中のキャンペーン・獲得と利用の履歴・有効期限と失効予定・
KEIBA OWNER の割引額と割引後の価格・「KEIBA OWNER で使う」ボタン。スマートフォンを先に作る。

## 7. KEIBA OWNER 割引コードの共通の受け口（AK・KI 共通の契約）

### 7.1 流れ

1. 会員がマイページで「KEIBA OWNER で使う」→ 発行元（AK / KI）が保有ポイント（上限 398,000）を**予約**し、コードを出す。
2. コードは `AK-XXXX-XXXX` / `KI-XXXX-XXXX`（英大文字と数字。0/O/1/I は使わない）。有効 **30 日**。1 会員に有効なコードは 1 つ（有効なものがあればそれを見せる）。
3. 会員は KO の `/ak/<code>`（KI は `/ki/<code>`）から申し込む。KO は**確認 API**で割引額を確かめ、注文に結びつける（1 コード 1 注文）。
4. KO で入金を確認したら、KO が**確定 API**で `confirm`。発行元は予約を利用済みにする。
5. KO の注文が取り消されたら、KO が `cancel`。発行元は予約を返還する（利用確定の後でも）。
6. 30 日以内に確定しなかったコードは、発行元の定期処理が期限切れにしてポイントを返す。

### 7.2 確認 API（読むだけ・公開）

`GET https://<issuer>/.netlify/functions/owner-reward-code?code=AK-XXXX-XXXX`

```json
{ "valid": true, "code": "AK-XXXX-XXXX", "source": "ak", "points": 12340, "discount": 12340,
  "status": "reserved", "expiresAt": "2027-01-01T00:00:00+09:00" }
```

- `status`: `reserved`（使える）/ `used` / `released` / `expired`。`valid` は `reserved` のときだけ true。
- 形式の違うコードは 400 `invalid_code`、無いコードは 404 `not_found`（どちらも `valid:false`）。
- 会員の情報（メール・氏名・ID）は返さない。

### 7.3 確定・取消 API（KO → 発行元・署名つき）

`POST https://<issuer>/.netlify/functions/owner-reward-settle`

- ヘッダー: `X-KO-Timestamp`（UNIX 秒）・`X-KO-Signature`＝`hex(HMAC-SHA256(secret, "<timestamp>.<body>"))`。時刻のずれは 300 秒まで。
- 本文: `{ "action": "confirm" | "cancel", "code": "AK-XXXX-XXXX", "orderId": "<KO の注文 ID・1〜100 文字>" }`
- 応答: 200 `{ ok, code, status, points }`。同じ `code` と `orderId` の同じ操作は何度呼んでも同じ結果（200）。
  別の `orderId` で確定済みは 409 `conflict`。期限切れ・返還済みのコードの confirm は 410。署名の誤り・時刻のずれは 401。秘密鍵が未設定なら 503。
- 秘密鍵は発行元ごとに別（AK の env `KO_SETTLE_SECRET`、KO 側は `AK_SETTLE_SECRET` / `KI_SETTLE_SECRET`）。値は表示・記録しない。

### 7.4 KO 側が守ること

- AK・KI の Airtable・台帳を直接読まない（7.2・7.3 だけ）。
- 1 コード 1 注文。割引額は確認 API の `discount`（KO の画面で値を作らない）。
- 割引の対象は買い切りだけ。割引後の金額が 0 未満にならない。

## 8. AK の既存の仕組みとの関係

- 旧 `daily-points`（プラン別の日次付与）と旧ポイント交換（`claim-reward` / `PointExchangeRequests`）は使わない（いずれも管理者限定で停止済み）。
- ポイントは閲覧権限・会員の判定に使わない。セッション・料金・会員権利は変えない。

## 9. AK の実装と運用

| 部品 | 場所 |
|---|---|
| 規則（純粋） | `astro-site/src/lib/points/pointsRules.js`・`pointsCampaigns.js` |
| 台帳（Redis・Lua） | `src/lib/points/pointsLedger.js`（鍵 `ak:pts:v1:*`・lot の期限の索引 `ak:pts:v1:expiries`） |
| 本人確認 | `src/lib/points/pointsIdentity.js`（`ak_session` / `ak_pts`）・`pointsLink.js`（メールのリンク → `/points/start/`） |
| 会員の API（Edge） | `netlify/edge-functions/points-api.ts` → `/api/points/visit`・`/api/points/status` |
| コードの発行 | `netlify/functions/points-owner-code.js` |
| KO 向け | `netlify/functions/owner-reward-code.js`（§7.2）・`owner-reward-settle.js`（§7.3） |
| 毎日の処理 | `netlify/functions/cron-points-daily.js`（0:30 JST）→ `src/lib/points/pointsDaily.js` |
| 管理画面 | `/admin/points`（`admin-points` Function・Basic 認証） |
| 画面 | マイページ `PointsCard`・全ページ `PointsVisitBeacon`（時間帯ごとに 1 回だけ visit を呼び、獲得を表示） |
| テスト | `npm run test:points`（台帳の Lua は redis-server で実行・CI は safety-check で redis-server を入れる） |

- env: `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`・`SESSION_SIGNING_SECRET`（既存）だけ。
  **env を増やさない**: AK の Functions は Lambda 互換で env の合計が 4KB まで。2026-12-02 に `KO_SETTLE_SECRET` を足して超え、本番の deploy が止まった。
- 運用設定は台帳の Upstash の `ak:pts:v1:config`（`src/lib/points/pointsConfig.js`）。管理者が `admin-points` に `{op:'config', config:{…}}` で入れる（応答は設定の有無だけで、鍵の値を返さない）。
  - `koSettleSecret`: KO との共有鍵（hex 64 文字以上・KO 側の `AK_SETTLE_SECRET` と同じ値）。
  - `ownerCodeEnabled`: KO 側の `/ak/<code>` が本番に出たら `true`。それまで「KEIBA OWNER で使う」ボタンを出さない。
  - env `KO_SETTLE_SECRET` / `POINTS_OWNER_CODE_ENABLED` があればそちらを優先する（使わない）。
- 開始残高の取り込み（1 回だけ・冪等）: 管理者が `admin-points` に `{op:'opening'}`（集計だけ）→ `{op:'opening', execute:true}`。本番の Upstash の値は秘密の env で手元から読めないため、本番の Function の中で実行する。
  動作の確認は `{op:'selftest'}`（試験用の鍵だけを使い、最後に消す）。開始日は最初に実行した日（`ak:pts:v1:meta` の `start`）。
- Airtable の読み方: 全件を読まない。有料の候補（有効期限が今日以降・Free でない）・休眠の候補（最終ログインが基準日以前か空・休眠キャンペーンの開始時だけ）・通知の宛先（recordId で 1 件ずつ）。
- 旧 `daily-points` は 410（廃止）。
