# メール配信反応の恒久台帳（EmailEvents / Phase 1）

配信基盤の履歴は**保持期間が短く**（実測 3 日）、それ以前の開封・クリックは取得できない。
AK 側にイベントを保存していないため、いまは「反応が無かった」のか「記録が消えただけ」なのかを
**永久に区別できない**。届いた Event Webhook を AK の台帳へ append-only で残し、
顧客カルテ・時系列履歴・施策判断が事実に基づけるようにする。

> Phase 0（署名検証つき受信）は 2026-07-22 に本番稼働済み。詳細は `SENDGRID_WEBHOOK.md`。
> 本書は **Phase 1（恒久保存）** の設計と、本番有効化に必要な承認事項をまとめる。

> ## ⚠️ 2026-08-28 追記 — **`EmailEvents` が 0 行なのは正常**
>
> 台帳の行は容量対策で **Netlify Blobs へ退避し、Airtable の行を削除**した
> （`MARKETING_EVENT_SINK=blob` / `emailEventSink.js`）。以降、Airtable の
> `EmailEvents` は **常に 0 行**であり、これは「記録されていない」ことを**意味しない**。
>
> - 記録が生きているかは **行数では判定しない**。`eventSinkHealth` action（read-only）の
>   `recording` と、反応集計 `ak:mkt:eng:v1:meta` の `last_event_at` で見る
> - **`EmailEvents` の全件走査は禁止**（`docs/AIRTABLE_CAPACITY.md`）。行の有無だけを 1 ページで覗く
> - 顧客カルテは blob 構成では Airtable を**引かない**。`available:false` + 理由 `sink_blob` を返す
>   （`emailEventLedgerSource.js` が単一源）。**0 行を「反応なし」として表示してはならない**
>
> 2026-08-28 に、この 0 行を「Webhook が壊れている」と誤読した。実測では
> `last_event_at` が確認の 7 分前に更新されており、受信も署名検証も正常だった。

## 1. 現状（2026-08-01 実測）

| 項目 | 状態 |
|---|---|
| Event Webhook | **稼働中**（署名検証あり・鍵未設定なら 403 で fail closed）|
| 受信後の処理 | bounce / blocked / dropped / spamreport / unsubscribe → `EmailBlacklist` へ反映。**それ以外は捨てている** |
| open / click | **保存していない**（配信基盤の API を都度参照するのみ・保持 3 日）|
| 決済メール v2 | `custom_args`（`record_id` / `idempotency_key` / `purpose`）を刻んでおり、イベントを 1 通へ結び付けられる |
| **マーケ配信** | 2026-08-01 時点では刻んでいなかった → **Phase 1c で刻む実装を追加**（§3-3・merge 未承認）|
| 送信時の message id | **記録していない**（`CampaignDeliveries` に列が無い）|

⚠️ したがって**いま届くマーケ関連イベントは `email` しか手掛かりが無い**。
同一アドレスの重複 Customers が実在するため、**メール単独で顧客へ結び付けてはならない**。

## 2. 採用する schema：**C（append-only 台帳＋集約の併用）**

| 案 | 評価 |
|---|---|
| A. イベント台帳のみ | 顧客カルテのたびに全イベント走査が必要。件数が増えると管理画面が遅くなる |
| B. `CampaignDeliveries` に集約列だけ | **open/click の回数・初回/最終が復元できない**。順不同到着で壊れる。監査もできない |
| **C. 併用（採用）** | 事実は台帳に全部残し、表示は集約で速く出せる。集約が壊れても台帳から再計算できる |

Phase 1 では **台帳（`EmailEvents`）だけ**を作る。集約列（`CampaignDeliveries` への
`FirstOpenAt` / `OpenCount` 等）は台帳が動いてから追加する（**Phase 1d**）。

### `EmailEvents`（新規テーブル / 作成はユーザー操作）

| 列 | 型 | 用途 |
|---|---|---|
| `EventKey` | Single line text | **一意キー**（upsert のマージキー）|
| `EventType` | Single line text | processed / delivered / deferred / bounce / dropped / open / click / spamreport / unsubscribe ほか |
| `EventAt` | Date (incl. time) | provider のイベント発生時刻 |
| `ReceivedAt` | Date (incl. time) | AK が受信した時刻（遅延・順不同の調査用）|
| `DeliveryKey` | Single line text | 配信 1 通の一意キー（`CampaignDeliveries`）|
| `CampaignDeliveryRecordId` | Single line text | `CampaignDeliveries` recordId |
| `CustomerRecordId` | Single line text | `Customers` recordId |
| `CampaignId` / `CampaignVersion` | Single line text | どの案内か |
| `Provider` | Single line text | `sendgrid` 固定（将来の乗り換え用）|
| `ProviderMessageId` / `ProviderEventId` | Single line text | provider 側の識別子 |
| `UrlCategory` / `UrlPath` | Single line text | クリック先の**分類**（token・クエリは保存しない）|
| `ReasonText` / `BounceClass` | Single line text | bounce/dropped の理由（120 字まで）|
| `EmailHash` | Single line text | 宛先の SHA-256 先頭 32（**生アドレスは保存しない**）|
| `VerificationStatus` | Single line text | `verified`（署名検証を通ったもののみ受け入れ）|
| `ResolutionStatus` | Single line text | `resolved` / `unresolved` / `conflict` |
| `ResolutionReason` | Single line text | `no_custom_args` / `delivery_not_found` / `customer_mismatch` ほか |
| `CreatedBy` | Single line text | `sendgrid-webhook` |

**保存しないもの（意図的）**: 生メールアドレス / IP / User-Agent / 生 URL（token 付き）/
raw payload。施策判断に不要で、漏えい時の被害が大きい。
列名は `emailEventLedger.js` の `LEDGER_WRITABLE_FIELDS` が単一源で、
それ以外を書こうとしたら `assertOnlyLedgerFields()` が弾く。

## 3. 冪等性・順不同・誤紐付け防止

| 論点 | 設計 |
|---|---|
| 一意キー | `sg_event_id` があれば `sg:<id>`。無ければ `c:<messageId>:<type>:<timestampMs>:<emailHash16>` |
| 再受信 | `EventKey` をマージキーにした **upsert**。同じイベントが何度届いても 1 行 |
| 同一バッチ内の重複 | `EventKey` で畳んでから書く |
| open / click の複数回 | **時刻までキーに含める**ので別行として残る（回数・初回・最終が復元できる）|
| 順不同（delivered の後に bounce） | append-only なので順序に依存しない。集計は台帳から再計算する |
| 未知イベント | **成功扱いにしない**。`rejected.unknown_event_type` として数え、保存しない |
| 紐付け | 送信時に刻んだ識別子だけを信頼（`delivery_key` → `campaign_delivery_id`）。**メール単独では結び付けない** |
| 食い違い | 候補が複数／custom_args の顧客と台帳の顧客が不一致 → **`conflict`**（どちらも採らない）|
| 解決不能 | `unresolved` として**保存はする**（事実は残す）が、顧客へは結び付けない |

## 3-2. 書き込み経路（バッチ upsert + bounded retry / 2026-08-02 追加）

台帳は **append-only で後から復元できない**。「落ちたのに黙って捨てる」実装は、
欠測に気付けないまま事実が永久に失われることを意味する。書き込みは単一源
**`src/lib/webhooks/emailEventLedgerWriter.js`**（I/O 注入・純粋にテスト可能）に集約する。

| 論点 | 設計 | 定数 |
|---|---|---|
| バッチ化 | **10 レコード / 1 リクエスト**（Airtable upsert の上限）。1 行 1 リクエストにしない | `LEDGER_BATCH_SIZE=10` |
| 送信前 dedupe | 同一 `EventKey` を**送る前に**畳む。同一リクエスト内に同じマージキーが 2 件あると**リクエストごと失敗する**ため | — |
| 再試行する | **429 / 5xx / timeout / transport error のみ** | `LEDGER_MAX_ATTEMPTS=3`（初回 + 2 回）|
| 再試行しない | **403 / 404 / 422 / 400**（権限不足・テーブル/列不足・型不一致＝叩いても直らない）| — |
| backoff | 指数 + **上限で頭打ち**。`Retry-After` があれば優先するが上限は同じ | `200ms` → 上限 `2000ms` |
| リクエスト timeout | `AbortSignal.timeout`（未対応環境では無指定） | `5000ms` |
| 全体の締切 | 超過分は送らず `deadline_exceeded` として数える（Function 全体を道連れにしない）| `8000ms` |
| 失敗の可視化 | **沈黙させない**。理由コード別に集計して応答・ログへ出す | 下表 |
| 冪等性 | `EventKey` マージの upsert。provider のリトライ・再送で**行は増えない** | — |
| 応答本文 | **読まない**（PII / secret 混入の遮断）。status と `Retry-After` のみ参照 | — |

### 集計フィールド（Webhook 応答・ログの `ledger`）

| キー | 意味 |
|---|---|
| `received` / `accepted` | 受信イベント数 / 台帳行として組み上がった数 |
| `attempted` | 実際に送った行数（dedupe・列チェック後）|
| `written` | 書き込み成功した行数 |
| `failed` | 送ったが失敗した行数（**`attempted = written + failed`**）|
| `skipped` | 許可列以外を含み送らなかった行数 |
| `deduped` | 送信前に重複として畳んだ行数 |
| `batches` / `failedBatches` | 送ったバッチ数 / 落ちたバッチ数 |
| `retryCount` | 再試行した回数の合計 |
| `failureReasons` | 理由コード → 件数。`rate_limited` / `server_error` / `timeout` / `transport_error` / `forbidden` / `not_found` / `unprocessable` / `bad_request` / `client_error` / `field_not_allowed` / `deadline_exceeded` / `unknown` |

**運用の見方**: `accepted > written` なら欠測が起きている。`failureReasons` が
`forbidden` / `not_found` / `unprocessable` を示す場合は**設定不備**（PAT 権限・テーブル名・列の型）で、
再試行では直らない。`rate_limited` が続く場合はバッチが飽和している。

## 3-3. 送信側の刻印（Phase 1c / custom_args）

受信したイベントを**推測せずに**顧客・配信へ結び付けるため、送信時に識別子を刻む。
組み立ては単一源 **`src/lib/marketing/campaignCustomArgs.js`**（純粋）。

### 契約（送信側と受信側で同じ綴り）

| キー | 値 | 出所（権威データ）|
|---|---|---|
| `delivery_key` | sha256 hex 64 桁 | `CampaignDeliveries.DeliveryKey`（**送信側で再計算しない**）|
| `campaign_delivery_id` | `rec` + 14 文字 | `CampaignDeliveries` の Airtable recordId（enqueue 後にしか存在しない）|
| `customer_record_id` | `rec` + 14 文字 | `CampaignDeliveries.CustomerRecordId`（enqueue 時に確定した値）|
| `campaign_id` | 小文字スラッグ | `CampaignDeliveries.CampaignType` の `<id>` 部 |
| `campaign_version` | 数字 | 同 `v<n>` 部 |
| `purpose` | `marketing_campaign` | 固定（決済メール v2 の `payment_confirmation_v2` と**必ず別値**）|

- 受信側 `emailEventLedger.js` は `delivery_key` / `campaign_delivery_id` /
  `customer_record_id` / `campaign_id` / `campaign_version` を**この綴りで読む**。
  **片方だけ改名しない**（改名すると黙って `unresolved` に戻る）。
- **入れない**: 生メールアドレス・氏名・token・OfferKey・URL・secret。
  custom_args は provider 側に保存され、Webhook で戻り、台帳にも載るため。
- 値は識別子文字（`A-Za-z0-9._:-`）のみ・128 文字以内。全体で 400B 未満
  （provider 上限 10,000B に対して十分小さい）。

### fail closed（送らない条件）

| 条件 | 理由コード |
|---|---|
| ジョブの `CampaignDeliveries` 行が無い | `delivery_not_found` |
| 同一アドレスに配信行が 2 行以上（どれが 1 通か確定できない）| `delivery_not_found`（索引から除外）|
| `DeliveryKey` が sha256 hex でない | `delivery_key_invalid` |
| 配信 recordId / 顧客 recordId が Airtable 形式でない | `campaign_delivery_id_invalid` / `customer_record_id_invalid` |
| 送信直前に引いた顧客と配信台帳の顧客が食い違う | `customer_record_id_conflict` |
| 配信行のキャンペーン（id / version）がジョブと違う | `campaign_mismatch` |
| 配信行が既に `sent` | `already_sent`（二重送信防止）|
| 値に空白・`@`・URL が混ざる / サイズ超過 | `value_not_safe` / `too_large` |

該当者は**送信せず** `CampaignDeliveries` に `skipped-*` と理由を記録する。
既存の suppression / unsubscribe / blacklist / 頻度 / audience / offer 有効性の判定は**変更していない**
（custom_args の解決はそれらを通過した後にだけ走る）。

### 有効範囲

- **Phase 1c 反映後の新規送信にだけ効く。** 既存の `EmailEvents` 行は `unresolved` のまま**書き換えない**
- `resolved` を実際に立てるのは **Phase 1d**（受信側へ配信索引を渡す）。
  1c 反映後のイベントは `custom_args` を持つので、1d で確定できる**候補**になる
- **メールアドレス単独で顧客へ結び付けることは、1c 以降も禁止**（同一アドレスの重複 Customers が実在）

## 3-4. 受信側の紐付け（Phase 1d / resolved 判定）

送信側の刻印（§3-3）を **`CampaignDeliveries` の実データと突き合わせて**初めて `resolved` にする。
刻印だけを信じると、偽装された custom_args で他人の反応を作れてしまう。
索引は単一源 **`src/lib/webhooks/emailEventDeliveryIndex.js`**（read-only / I/O 注入）。

### resolved の条件（**3 点すべて完全一致**）

| # | custom_args | 照合先 |
|---|---|---|
| 1 | `delivery_key` | `CampaignDeliveries.DeliveryKey` |
| 2 | `campaign_delivery_id` | `CampaignDeliveries` の recordId |
| 3 | `customer_record_id` | `CampaignDeliveries.CustomerRecordId` |

### resolved にしない場合

| 状況 | 結果 | 理由コード |
|---|---|---|
| 刻印が 1 つも無い（1c 以前のイベント）| `unresolved` | `no_custom_args` |
| 3 点のどれかが欠ける | `unresolved` | `incomplete_custom_args` |
| 索引に見つからない / 索引を引けなかった | `unresolved` | `delivery_not_found` |
| 鍵・配信 recordId・顧客 recordId のいずれかが台帳と違う | **`conflict`** | `delivery_key_mismatch` / `campaign_delivery_mismatch` / `customer_mismatch` |
| 鍵と recordId が別レコードを指す | **`conflict`** | `multiple_deliveries` |
| 同一 `DeliveryKey` に配信行が 2 行以上 | `unresolved`（索引に載せない）| `delivery_not_found` |

- `unresolved` / `conflict` の行は**顧客列・配信列を書かない**（保存はするが結び付けない）
- **メールアドレスでは絶対に結び付けない**（1d 以降も禁止）

### 索引の引き方（本番 Webhook の負荷を上げない）

- 刻印を持つイベントが 1 件も無ければ **1 リクエストも出さない**
- `delivery_key`（sha256 hex のみ）を OR 条件にして **必要な行だけ GET**（全件走査しない）
- 20 件/リクエストで chunk・1 受信あたり最大 100 鍵
- 取得するのは `DeliveryKey` / `CustomerRecordId` / `CampaignType` / `Status` だけ（**宛先アドレスは取らない**）
- **gate（`EMAIL_EVENT_LEDGER_ENABLED`）が OFF なら索引も引かない**（外部 I/O ゼロ）
- 引けなくても受信処理は止めない（空の索引 = すべて `unresolved`）

### 顧客カルテの集約は台帳が正本

`summarizeCustomerEventsFromLedger()` が `EmailEvents` から集計する（配信基盤の API は参照しない。
保持 3 日で消えるものを正本にすると、過去が勝手に「反応なし」へ化ける）。

- **`resolved` の行だけ**を顧客へ集計する。`unresolved` は `unattributed`、
  食い違いは `conflicts` として**別枠**で返す（この顧客の 0 件と混同しない）
- 台帳が無い期間は 0 ではなく `available:false`（**不明**）
- **既存の `EmailEvents` 行は書き換えない。** 1c 以前のイベントは刻印が無いので `unresolved` のまま残る

### admin 顧客カルテへの到達経路（read-only）

`GET/POST /admin-marketing { action:customerDetail, recordId }` →
`fetchCustomerLedgerEvents()` が `EmailEvents` を
**`AND({CustomerRecordId}=rec…, {ResolutionStatus}=resolved)`** で引く（**GET のみ・write なし**）→
`buildCustomerDossier({ ledgerRows, ledgerAvailable })` → `dossier.ledgerEngagement` →
`/admin/premium-plus-eligibility` の顧客カルテ **⑥-2「メール反応（恒久台帳）」**。

- 表示は 配信済み / 開封回数 / 初回・最終開封 / クリック回数 / 初回・最終クリック / クリック先分類 /
  bounce・配信停止・迷惑報告
- **⑥ の「直近ぶん」（provider API・保持 3 日）とは別セクション**。混同しないよう注記を出す
- 取得できなければ **「取得不能（反応が無かったという意味ではありません）」**（0 件と書かない）
- `unresolved` / `conflict` は**この顧客の反応として表示しない**。
  この顧客だけを引く画面では未確定の件数は**未計測 (null)**（0 と断定しない）

## 4. 署名検証

Phase 0 の `sendgridSignature.js` をそのまま使う（再実装しない）。

- 署名対象は `timestamp + 受信したままの raw body`（再直列化した JSON では一致しない）
- 検証鍵が未設定なら **403・write 0**（素通り禁止）
- 検証を通った body だけを parse する
- reason コード以外（鍵・署名・timestamp・アドレス）をログ・応答に出さない
- リプレイ窓は既定 24 時間（provider のリトライを取りこぼさないため）

台帳への書き込みは**検証成功後にのみ**発生する。

## 4-2. Edge 前段（2026-12-02 / Functions の起動回数を減らす）

Event Webhook の POST は 1 日 約 1,300 回で、99% は open / delivered だけのバッチ（大半は AK の顧客以外の宛先）。
これらに対して Function がするのは台帳（Blob）への追記と Redis の集計だけなので、
`netlify/edge-functions/sendgrid-webhook-edge.ts` が **同じ URL（`/.netlify/functions/sendgrid-webhook`）の前**で処理する。
Netlify Functions（サイト単位で月 125,000 回）ではなく Edge Functions（別枠）で数えられる。

- 判定と書き込みの単一源は `src/lib/webhooks/sendgridEdgeLedger.js`。署名検証は WebCrypto 版
  `sendgridSignatureWebCrypto.js`（Node 版と同じ規則・同じベクタで一致を test で固定）
- Edge が処理するのは次を**すべて**満たすバッチだけ。1 つでも外れれば raw body・ヘッダを変えずに Function へ渡す:
  - 全イベントが `open` / `delivered`、アドレスがある、台帳が取り込める（reject 0）
  - `purpose`（決済メール）・`delivery_key` / `campaign_delivery_id` / `customer_record_id`（配信台帳との突合）を持たない
  - 宛先に prospect（`ak:prospect:p:<sha256>`）が 1 人もいない（MGET で確認・引けなければ渡す）
  - `EMAIL_EVENT_LEDGER_ENABLED=true` かつ `MARKETING_EVENT_SINK=blob`、Upstash が設定済み
- blob のキー・本文、Redis への書き込み（`ak:mkt:eng:v1:*`・`ak:mkt:events:sink`）は
  Function と同じ。`sendgridEdgeLedger.equivalence.test.mjs` が実物の Function と突き合わせる
  （Function が open / delivered に別の副作用を足したら落ちる）
- Upstash は 1 コマンドごとに課金されるので、間引くのは観測用の書き込みだけにする（2026-12-21）:
  反応（open / click）と台帳 blob は全件書く。`ak:mkt:events:sink` は正常なバッチを 20 回に 1 回 20 件ぶんまとめて数え（失敗は全件）、
  `ak:mkt:eng:v1:meta`（最後に受信した時刻など）は 10 回に 1 回書く。campaign 別の件数は Blob から数える（Redis の campaign 別カウンタは廃止）
- Edge で処理した回数は `ak:mkt:events:sink` の `edge_ledger` に数える（上の間引きのため概数）。応答ヘッダ `x-ak-sg-edge` は `ledger` / `forward` / `reject`（Edge が動いた目印・理由は Edge のログにだけ出す）
- **Blob に書けたときだけ 200**。書けなければ（Blob を最初に書くので Redis は未記入）そのまま Function へ渡す
- 署名が無い・違うものは Edge で 403。検証鍵が Edge から読めないときだけは Function へ渡す（Function が fail closed で判定）
- rollback: `netlify.toml` の `sendgrid-webhook-edge` の宣言を消して deploy すれば、全件が従来どおり Function へ戻る

## 5. 有効化の段取り（すべてユーザー操作・未実施）

| Phase | 内容 | リスク |
|---|---|---|
| **1a** | 純粋モジュール・テスト・受信側の配線（**既定 OFF**）・本書（PR #199 merged `8a493ce`）| なし（write 0）|
| **1a-2**（本 PR） | 書き込みのバッチ化・bounded retry・失敗集計（§3-2）。**既定 OFF のまま** | なし（write 0）|
| **1b** | Airtable に `EmailEvents` を作成（**2026-08-02 完了**: `tblWkaxu7p0MRuUwL` / 21 列 / primary=`EventKey`）→ `EMAIL_EVENT_LEDGER_ENABLED=true` + redeploy（**2026-08-28 時点で本番 `true`＝実施済み**）| 台帳への write 開始 |
| **1c** | 送信側で `custom_args` を刻む（§3-3・**実装済み / merge 未承認**）| 送信経路の変更（送信 gate は OFF のまま）|
| **1d** | 受信側へ配信索引を渡し `resolved` を有効化（§3-4・**実装済み / merge 未承認**）。集約列と admin 表示は未着手 | 表示の変更 |

**1b より前は 1 バイトも書かない。** env 未設定・鍵未設定・列不足のいずれでも write 0。

### 見込み件数

現状の配信規模（カムバック 68 通 / 月数百通）で、1 通あたり processed + delivered +
open 数回 + click 0〜数回 ≒ **3〜8 イベント**。
**月あたり数百〜数千行**を見込む。Airtable の 1 テーブル上限（Pro: 50,000 行）に対しては
年単位で余裕があるが、**1 年ごとに古い行のアーカイブ方針を決める**こと。

### rollback / cleanup

| 事象 | 対処 |
|---|---|
| 台帳を止める | `EMAIL_EVENT_LEDGER_ENABLED` を unset → redeploy（受信は継続・書き込みだけ止まる）|
| 誤った行が入った | `EmailEvents` の行を削除（**append-only なので他機能へ影響しない**）|
| テーブルごと廃止 | テーブル削除。`EmailBlacklist` / 決済メール v2 の経路には影響しない |
| コードを戻す | 該当 PR を revert（受信 Function は Phase 0 の状態へ戻る）|

## 5-2. Phase 2: 実地確認（刻印付きカナリア 1 通 / **未実行**）

Phase 1 は「送れば紐付く」構造まで完成した。実際に **送信 → イベント → `resolved` → カルテ** が
通ることを、**実顧客を使わず 1 通だけ**で確認する。事前確認は
`npm run preflight:phase2-canary`（**read-only**）が機械的に行う。

### exactly-one を支える 4 つの独立した仕組み

| # | 仕組み | 効果 |
|---|---|---|
| 1 | `extraAudience: marketing_canary_recipient` | `NEWSLETTER_TEST_RECIPIENTS` 一致者以外は**構造的に対象外**。env 未設定なら全員除外（fail closed）|
| 2 | allowlist が **ちょうど 1 名**（実測） | 対象が 1 名しか存在しない |
| 3 | `DeliveryKey`（campaignId × version × email × from）| 同一版は 1 行しか作られず、再実行は `already_delivered` で除外される |
| 4 | 送信経路が **1 系統**（`marketing-campaign-dispatch`）| 共有 executor は `canSharedExecutorSend` が **env 非依存で常時 skip**。A2 等の旧経路と同時送信できない |

さらに送信直前に `verifyBeforeSend`（provider suppression / blacklist / 配信停止 / 退会 / 頻度）と
Phase 1c の `buildCampaignCustomArgs`（3 点そろわなければ送らない）が二重に効く。

### 実行手順（**すべてユーザー承認が要る高リスク境界**）

| # | 操作 | 種別 |
|---|---|---|
| 0 | `npm run preflight:phase2-canary` | read-only（承認不要）|
| 1 | `MARKETING_CAMPAIGN_ENABLED=true` を production へ → redeploy | **env 変更** |
| 2 | admin でキャンペーン `marketing-canary` を選び **dry-run**（対象 1 名を確認）| read-only |
| 3 | admin から **送信キューへ登録**（`ScheduledEmails` +1 / `CampaignDeliveries` +1 / **実メール 0**）| Airtable write |
| 4 | `marketing-campaign-dispatch` を `dryRun:true` で実行（willSend=1 / skipped=0 を確認）| read-only |
| 5 | `MARKETING_CAMPAIGN_DISPATCH_ENABLED=true` → redeploy | **env 変更** |
| 6 | `marketing-campaign-dispatch` を `dryRun:false` で実行（**実メール 1 通**）| **本番送信** |
| 7 | 受信メールを開く / CTA をクリック（open・click を発生させる）| — |
| 8 | `EmailEvents` と admin カルテ ⑥-2 を read-only 検証 | read-only |
| 9 | **両 gate を unset → redeploy（再閉鎖）** | env 変更 |

**`NEWSLETTER_AUTOMATION_ENABLED` は触らない**（既存メール経路まで解禁されるため）。

### 期待値（送信前 → 送信後）

| テーブル | 前 | 後 |
|---|---|---|
| `ScheduledEmails` | 27 | **28**（PENDING → SENT）|
| `CampaignDeliveries` | 71 | **72**（`marketing-canary:v2` / queued → sent）|
| `Customers` | 1454 | **1454（不変）** |
| `EmailEvents` | 2 | **増分は固定しない**。provider が何を送るか（processed / delivered / deferred …）に依存し、`open` / `click` は**受信者が開く・押した後の実観測**。件数を先に決めない |
| 新規 `EmailEvents` の `ResolutionStatus` | — | **観測できた各イベントが `resolved`**（件数ではなく、1 件ずつ 3 点一致で確定していることが検証条件）|
| 新規行の `CustomerRecordId` / `CampaignId` | — | テスト受信者の recordId / `marketing-canary` |
| admin カルテ ⑥-2 | 0 件 | 配信済み 1・開封/クリックは実操作ぶん |

既存 2 行は `unresolved` のまま**変化しない**（刻印が無いため）。

### rollback / 停止

| 事象 | 対処 |
|---|---|
| 送信前に中止 | env を unset → redeploy（キューは PENDING のまま残るので `ScheduledEmails` の Status を CANCELLED にするか放置）|
| 送信後 | メールは取り消せない。**gate を unset → redeploy** で追加送信を止める（台帳の行はそのまま保持する）|
| 台帳に想定外の行が入った | **削除しない。** 台帳は append-only のまま保持し、事実として残す。本番行の削除が必要になった場合は**別の高リスク承認境界**として改めて承認を取る |
| 二重送信の懸念 | 同一 `DeliveryKey` は 1 行しか作られず、再実行は `already_delivered`。**version を上げない限り再送されない** |

## 5-3. Phase 2 実施結果（2026-08-02 / **完了**）

刻印付きカナリア 1 通を本番で送り、**送信 → イベント → `resolved` → admin カルテ**が通ることを実証した。

| 検証項目 | 結果 |
|---|---|
| exactly-one | ✅ `sent 1 / skipped 0 / failed 0`（テスト専用受信者 1 名）|
| 刻印（Phase 1c） | ✅ `delivery_key` / `campaign_delivery_id` / `customer_record_id` が配信台帳の値どおり |
| **resolved 判定（Phase 1d）** | ✅ 新規 `delivered` が **3 点完全一致で `resolved`** |
| 既存行 | ✅ 1c 以前の 2 行は `unresolved/no_custom_args` のまま**書き換えなし** |
| PII | ✅ 禁止列 0・`EmailHash`（32 桁）のみ |
| admin カルテ ⑥-2 | ✅ 「配信済み 1」を本番表示 |
| 二重送信 | ✅ `DeliveryKey` 一致で再実行は `already_delivered`（行は増えない）|

件数: `EmailEvents` 3 / `CampaignDeliveries` 72 / `ScheduledEmails` 28 / `Customers` 1454（不変）。

### 未検証: open / click（**SendGrid 側の設定が理由。AK の実装起因ではない**）

実測: Event Webhook の `open`=false / `click`=false、Tracking の Click=false（Open は true）。
イベントが**そもそも送られてこない / 計測されていない**ため、AK 側では観測しようがない。

検証するには ① **Click Tracking を ON**（⚠️ **全メールの URL が書き換わる**。決済メール等も対象）
② Event Webhook に open / click を追加 ③ `marketing-canary` を **v3** へ版上げ（v2 は `already_delivered`）。
**影響範囲が送信基盤全体に及ぶため、実施は別判断とする。**

### 事前確認スクリプトの段階判定（2026-08-02 修正）

`npm run preflight:phase2-canary` は **gate の状態から段階（stage）を自動判定**し、
その段階で成り立つべきことだけを検査する（`PHASE2_STAGE` で明示指定も可）。

| stage | 判定条件 | その段階で検査すること |
|---|---|---|
| `pre` | 両 gate 未設定 | 配信行 0 件 / PENDING 0 件 / resolved 0 件（**まだ何も始まっていない**）|
| `enqueue` | `MARKETING_CAMPAIGN_ENABLED` のみ true | **実送信 gate が閉じている** / 配信行 1 行以下 / PENDING 1 件以下 / 対象がまだ未送信 |
| `send` | 実送信 gate も true | 配信行が**ちょうど 1 行** / PENDING 1 件以下 / 対象の状態を表示 |

修正前は段階に関係なく「両 gate が未設定であること」を要求していたため、
**手順どおり 1 つ目の gate を開けた直後に ❌ となり、正常な進行と異常の区別がつかなかった**。

なお `pre` 段階で `marketing-canary:v2` を再実行すると「配信行が既に 1 件ある」で ❌ になるが、
これは**正しい**（v2 は送信済み。再実行するなら v3 へ版上げが必要）。

### 実行後の後始末（実施済み）

`MARKETING_CAMPAIGN_ENABLED` / `MARKETING_CAMPAIGN_DISPATCH_ENABLED` を **UNSET → redeploy**
（deploy `6a6eaf288672bf97c3b9c1be` / published commit `a596f4b`）。
dispatcher の `dryRun:false` が **503 / sideEffects none** を返すことまで確認した。

## 6. admin 表示のルール

- **「未開封」と「取得不能」を必ず区別する。** 台帳が無い期間は 0 ではなく**不明**
- 台帳運用開始前のメールについて、過去分が復元できるとは**書かない**
- 表示するのは取得できた事実だけ（配信済み / 初回・最終開封 / 開封回数 / 初回・最終クリック /
  クリック回数 / クリック先分類 / bounce / unsubscribe / spam / データ取得元）
- `unresolved` のイベントは**顧客カルテに出さない**（誰のものか確定していないため）
