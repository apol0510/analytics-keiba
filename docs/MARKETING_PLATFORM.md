# マーケティング基盤の構成（2026-09-18 MK 確定 / **最上位方針**）

> **この文書が責務境界の正本。** 「AK 独自配送を使う」「KMA を使う」「SendGrid を使う」が
> 同時に現行仕様として読める状態を禁じるため、**現行の姿はここだけに書く**。
> 他の doc が旧方針を述べている場合、この文書が優先し、旧記述は `superseded` として扱う。

関連: [`docs/spec.md`](./spec.md) 先頭（確定仕様）/ [`SENDGRID_MC_MIGRATION.md`](./SENDGRID_MC_MIGRATION.md)（移行手順）/
[`docs/decisions.md`](./decisions.md) 2026-09-18 / [`docs/progress.md`](./progress.md) 先頭（現在地）

---

## 1. 最上位目的（これを見失わない）

**目的は「自前のメール配送基盤を完成させること」ではない。**

> **顧客・prospect の行動を把握し、適切な CTA とメールマーケティングを行い、
> 有料転換・継続売上につなげること。**

大量メール配送は**自作しない**。配送と配送反応は専門サービスへ任せ、
AK は**顧客状態・行動・販売・CTA・マーケティング判断**に集中する。

---

## 2. 現行の構成（一意）

```
  AK（顧客状態・行動・販売判断・CTA・DRM）
     │  誰を・どの段階で・何通目から渡すか
     ▼
  SendGrid Marketing Campaigns（Contacts / List / Segment / Automation / 一斉 / drip / 配送）
     │  processed / delivered / open / click / bounce / dropped / unsubscribe / spam report
     ▼
  Event Webhook → AK（顧客状態へ反映 → 次の CTA・次の campaign を決める）
```

| 主体 | 役割 | 状態 |
|---|---|---|
| **AK**（`analytics-keiba`）| マーケティングの**頭脳**。顧客・prospect・会員状態・購入・行動・CTA 段階・DRM 段階・除外状態・次の訴求の判断 | **現行・強化していく** |
| **SendGrid Marketing Campaigns** | **配送装置**。Contacts / Lists / Segments / Automation / 一斉メール / drip / 配送反応 | **現行（移行中）** |
| **`/admin/premium-plus-eligibility/`** | AK のマーケティング運用画面（顧客カルテ・対象抽出・販売導線）| **維持・強化** |
| **KMA**（`keiba-marketing-automation`）| 過去配信実績・照合・rollback 材料の保管 | **凍結 → 移行確認後に廃止候補**（新規機能追加 禁止・削除も禁止）|
| **KI**（`keiba-intelligence`）| 別サービス。将来は**自分で** SendGrid MC を使う | **今回は調査・方針整理のみ。実装変更しない** |
| **旧 AK 自作配送**（cron / queue / dispatcher / `CampaignDeliveries` / `ScheduledEmails` / Redis delivery state）| 既送信判定・二重送信防止・突合・rollback・過去実績の**資産** | **削除禁止**。本番切替が確認できるまで保持。**新規強化はしない** |

### 中間層を育てない

**`AK → KMA → SendGrid` という中継構成を原則としない。** AK は SendGrid を直接使う。
KI も将来は直接使う（`AK → SendGrid` / `KI → SendGrid`）。**KMA を必須中継点にしない。**

### この方針の対象外（変えない）

**取引メールは対象外。** 決済確認・マジックリンク認証・サポート返信・期限通知・
Premium Plus の個別連絡などは、従来どおり AK が送信 API 経由で送る。
本方針が扱うのは **`EmailType='campaign'` のマーケティング配信だけ**。

---

## 3. AK が保持するもの（SendGrid へ移さない）

- 顧客 / prospect / 会員状態 / 商品購入状態
- Premium・Light・Premium Plus・三連複などの **AK 固有の権利情報**
- 誰がいつアクセスしたか / どのページを見たか / CTA への反応 / サイト内 engagement
- メール反応を含む顧客状態（delivered / open / click / bounce / unsubscribe）
- DRM 段階 / marketing stage / 必要なら HOT・WARM・COLD 等の事業分類
- `SUPPRESSED` / `EXHAUSTED` など **AK としての除外状態**
- 次に何を訴求するか / CTA をどの段階まで出すか
- **SendGrid へ誰を渡すかの事業判断**

⚠️ **SendGrid へ事業ロジックを移さない。** SendGrid が持つのは「配送と配送反応」だけで、
会員状態・購入状態・CTA 段階・DRM 判断の正本は**各事業 repo 側**に残す。

---

## 4. `/admin/premium-plus-eligibility/` は維持・強化する

KMA を縮小する以上、**AK のこの画面が運用の中心**になる。廃止しない。

### 最終的に 1 画面で把握したいもの（目標のデータ契約）

```text
最終アクセス      2026-09-18 07:42
直近閲覧          /premium-plus-v2/
訪問回数          6
現在プラン        Free
選別メール        3/10
Open              2
Click             1
Premium閲覧       済
購入              未
Marketing Stage   HOT
CTA Stage         Premium申込訴求
次アクション      SendGrid campaign B
```

### いまあるもの / 足りないもの（**推測で「ある」と書かない**）

| 項目 | 現状 | 単一源 |
|---|---|---|
| 会員プラン・権利・購入状態 | **ある** | `entitlements/resolveEntitlements.js` |
| 最終ログイン（出所 3 種を明示）| **ある** | `customerDossier.js` |
| 配信回数 / delivered / open / click / bounce / unsubscribe | **ある**（click は provider 側 OFF のため実質 0）| `customerTimeline.js` / `webhooks/emailEventLedger.js` / `engagementSignalStore.js` |
| 選別の進み（何通目 / 10 通中）| **ある**（prospect 側）| `sendgridNextMessage.js` / prospect `delivered` |
| 除外状態（SUPPRESSED / EXHAUSTED / engagement）| **ある** | `prospectPolicy.js` / `engagementPolicy.js` |
| DRM 段階 | **ある** | `drm/drmFunnel.js` |
| 次アクション候補 | **ある**（推奨の形）| `recommendedActions.js` |
| Premium Plus の閲覧・CTA 反応 | **ある**（PP の面に限る）| `premiumPlus/premiumPlusFunnel*.js` |
| **サイト全体の最終アクセス / 訪問回数 / 閲覧ページ** | ❌ **無い**（PP の面以外は未計測）| — |
| **marketing stage（HOT / WARM / COLD）** | ❌ **無い**（概念が未定義）| — |
| **次に送る campaign の確定表示** | ❌ **無い**（SendGrid 移行後に確定）| — |

⚠️ **今回この画面を大改修しない。** まず正本・データ契約・責務境界を確定する。
不足 3 項目は、移行後に**別 Phase**で設計する（何を計測してよいか・保持期間・PII の扱いを先に決める）。

⚠️ URL 名 `premium-plus-eligibility` は将来の役割に対して狭いため
`/admin/marketing/` 等への整理**候補**とするが、**現時点では URL を変えない**（決定ではない）。

---

## 5. 15,000 件の選別施策（AK の最優先）

```text
約15,000件 → 1日1通 → 最大10通 → 反応を見る
          → 10通送っても無反応なら除外
          → 反応したアドレスを残す → 残った見込み客で継続DRM
```

- **原則 1 日 1 通 × 最大 10 通。** 「10 通を数週間・数か月かけて送る」設計にはしない
- ただし次のいずれかは**途中でも即除外**する:
  unsubscribe / hard bounce / spam complaint / 永久除外 / 購入済みで不要になった訴求 /
  その他、安全上送るべきでない状態
- 既送信の引き継ぎ（**全員 1 通目から送り直さない**）は
  [`SENDGRID_MC_MIGRATION.md`](./SENDGRID_MC_MIGRATION.md) の通し番号 1〜10 が正本
- 元 15,509 件・prospect 移行件数・既送信 step は**推測しない**。既存データから read-only で突合する
  - ⚠️ **15,509 はアドレス一覧の件数ではない。** repo の記録では
    「割引キャンペーン 3 本の **1 通目が 3 区分あわせて 15,509 通 届いた**」（2026-08-24〜09-07）で、
    Customers 由来と prospect 由来が混ざっている。**アドレス単位への展開は未実施**
    （現在地は [`docs/progress.md`](./progress.md) 先頭）

### 選別後の通常運用

残った見込み客（仮に約 5,000 件）へ **週 2 回程度の一斉メルマガ**を基本運用候補とする。

```text
5,000件 × 週2回 ≈ 月8回 ≈ 月40,000通
```

内容は 新しい予想情報 / 無料コンテンツ / Premium / Light / Premium Plus / キャンペーン /
有料転換 / 再訪促進。**頻度は将来データを見て調整可能**（現時点の基本案が週 2 回）。

---

## 6. 費用の考え方

**月額およそ 1〜2 万円程度（目安 1.6 万円）の外部配送費は、事業コストとして許容する。**
開発時間と事故リスクを削減できるなら、その方が事業上は安い。

⚠️ **価格・プラン名称・送信上限・Automation 条件を「不変の仕様」としてコードや正本へ固定しない。**
これらは変動する。**契約直前に必ず SendGrid 公式の現行条件を確認する。**
枠に収まるかの判定は `sendgridPlanSizing.js`（**金額を持たない**）。

**課金変更（契約 / アップグレード / ダウングレード）はすべて実行直前で停止し MK 承認を取る。**

---

## 7. Build vs Buy（今回の反省を原則にする）

大量メール配送のように**成熟した専門サービスが存在する機能**は、着手前に必ず
**Build vs Buy を比較する**。

**再発させないこと**: 自前 queue / 自前 cron / 自前 dispatcher / 自前の大量送信制御 /
独自冪等性 / 独自 retry / 独自 batch 制御 / 独自配信 Automation を何か月も作り込み、
**本来の売上施策が止まる**こと。

事業上の差別化にならない基盤部分は、合理的なら外部サービスを使う。
差別化になるもの（予想ロジック / 顧客状態 / CTA 判断 / DRM）は自前で持つ。

---

## 8. Event Webhook（配送反応を AK へ戻す）

| イベント | 扱い |
|---|---|
| `processed` | 送信受理。**配達ではない** |
| `delivered` | 配達成功。**打ち切り（10 通無反応）の分母** |
| `open` | 弱いシグナル。**単独で購入意向と見なさない**（画像ブロック / プリフェッチで歪む）|
| `click` | より強いシグナル。ただし現状 provider 側でリンク追跡が OFF のため**実質 0**。当てにしない |
| `bounce` / `dropped` | 即時除外（`SUPPRESSED`）|
| `unsubscribe` / `spam report` | 即時除外。**解除しない**（再取り込みでも復活させない）|

- 反応の**意味づけ**は AK 側で行い、**サイトアクセス・CTA・購入情報と組み合わせて**
  マーケティング状態を判断する
- 受信経路・署名検証は既存のまま（[`SENDGRID_WEBHOOK.md`](../astro-site/docs/SENDGRID_WEBHOOK.md)）。
  Automation 送信でも `custom_args` に依存せず `email` + `event` で判定できる

---

## 9. KMA（`keiba-marketing-automation`）

**凍結 → 移行確認後に廃止候補。いきなり削除は禁止。**

- **新規のマーケティング機能を KMA へ追加しない**
- 過去配信実績 / campaign / delivery state / suppression / webhook / migration / fence /
  audit / rollback 材料が残っている可能性があるため、**SendGrid 移行完了まで保持**する
- KMA を残す必要性が実データ・実装上で確認された場合、**勝手に延命せず
  「残す必要がある責務」として明示して報告**する
- AK は従来どおり KMA のテーブル（`CampaignDeliveries_MarketingAutomation`）を読み書きしない

### 廃止判断の条件（**すべて満たしてから、独立 Phase で**）

1. AK が SendGrid で安定配信できている
2. 過去の KMA / AK 配信実績が必要箇所へ保存されている
3. suppression が移行済み
4. unsubscribe が失われない
5. rollback 不要と判断できる
6. KMA だけに残る事業ロジックが無い
7. KI への影響が整理されている
8. env / cron / webhook / scheduler の依存関係が解消されている

---

## 10. KI（`keiba-intelligence`）

- 将来像は **`KI → SendGrid Marketing Campaigns` を直接利用**（KMA を必須中継点にしない）
- **今回は KI のコードを 1 行も変更しない。** 現状調査と将来方針の正本整理まで
- AK / KI 間で **customer / membership / campaign state / 商品 / 料金 / entitlement を混ぜない**
  （既存方針 [`KI_INDEPENDENCE.md`](../astro-site/docs/KI_INDEPENDENCE.md) を維持）

### ⚠️ 実測（2026-09-18）— **アカウントは既に KI と共用の可能性が高い**

read-only で確認できたのは次の 2 点:

| 実測 | 意味 |
|---|---|
| unsubscribe group が `テストグループ` と **`KEIBA Intelligence メルマガ`** の 2 つだけ | この SendGrid アカウントは **KI 側の配信で使われている**。AK 用の group は**まだ無い** |
| **Marketing Campaigns API が 403**（contacts / field_definitions / lists）| **Advanced 未契約**、または API キーに **marketing スコープが無い** |

したがって下の分離方針は「KI が使い始める前に」ではなく、**AK が使い始める時点で必要**。

### SendGrid 上での分離方針（**最初から満たすこと**）

| 分離対象 | 方針 |
|---|---|
| ブランド / sender | **送信元ドメイン・sender を分ける**（AK の送信レピュテーションと混ぜない）|
| List / Segment | **名前空間を分ける**（`ak-…` / `ki-…`）。同じ list を共有しない |
| Automation | repo ごとに別 Automation。1 本を両者で使い回さない |
| unsubscribe group | **別 group**。片方の配信停止が他方を止めない・他方の配信が止まった相手へ届かない |
| custom field | `ak_` 接頭辞で分ける（KI は `ki_`）|
| contact | 同一アドレスが両方に居ても、**状態の正本はそれぞれの repo** |

---

## 11. 旧 AK 自作配送基盤の扱い

- **削除禁止**（cron / queue / dispatcher / `CampaignDeliveries` / `ScheduledEmails` /
  Redis delivery state / `DeliveryKey` / campaign state / prospect delivery state /
  webhook / suppression / 配信実績）
- 用途は **既送信判定・二重送信防止・対象件数の突合・rollback・過去実績の保存**
- **新規のマーケティング機能をここへ足さない**（不具合の修正と安全側の停止は可）
- ⚠️ **旧自作配送経路と SendGrid の本番大量配送を同時に live にしない**
  （`ak_live → frozen → sendgrid_live`。[`SENDGRID_MC_MIGRATION.md`](./SENDGRID_MC_MIGRATION.md) §7）
- 安定確認後、**廃止は独立 Phase**で判断する

---

## 12. この方針が上書きした旧方針（superseded）

| 旧方針 | 旧記述の場所 | いまどうなるか |
|---|---|---|
| AK 自作 cron / queue / rotation を**主配信エンジンとして完成させる** | `docs/spec.md`「マーケティングメールは完全自動運用（2026-09-14）」| **superseded**。同節のうち「人手承認・env 開閉・日次 ARMED を通常運用に要求しない」という**運用原則は有効**。配送の実行は SendGrid |
| 選別の実行は AK の `cron-campaign-sequence` | 同上 / `MARKETING_ROLLOUT.md` / `CAMPAIGN_SEQUENCE.md` | **移行対象**。切替までは現行として動くが、**新規強化はしない** |
| 大量配送の改善を AK 側で作り込む | 各 perf 系 PR の記録 | **終了**。以後は Build vs Buy を先に比較する |
| KMA は「統合しないが並存する別サービス」 | `CUSTOMER_MARKETING.md` / `PREMIUM_PLUS_STAGED_RELEASE.md` | **凍結 → 廃止候補**。統合しない点は不変 |

**変わらないもの**（今回の方針でも 1 つも緩めない）:
反応の定義 / delivered 10 通・無反応での打ち切り / unsubscribe・bounce・complaint の即時除外 /
二重送信防止（`DeliveryKey`）/ 取引メールへの不適用 / PII を docs・ログ・repo へ出さないこと。

---

## 自動運用（2026-09-19 MK 確定 / **MK が毎日触らない**）

> **MK が毎回 Claude を起動して配信準備・予約・送信確認を指示する運用は禁止。**
> 日々の仕事は「顧客の反応と売上を見る」だけにする。

### 誰が何をするか

| 役割 | 担い手 | 人手 |
|---|---|---|
| 大量配送・予約実行 | **SendGrid**（Email API の予約送信）| 0 |
| 反応の取り込み（delivered / open / 配信停止 / bounce / 苦情）| **既存 Event Webhook** | 0 |
| 反応者を選別から外す | 同 webhook（`sendgridSelectionExit`）| 0 |
| **反応者を次の導線へ渡す** | 同 webhook（`weeklyAudience` の宛先へ足す）| 0 |
| delivered 10 通・無反応の打ち切り | 同 webhook（`applyDelivered`）| 0 |
| 選別中の毎日の点検 | `cron-sendgrid-selection-watch`（選別は 2026-09-30 に終了。以後は何もしない）| 0 |
| 初回配信後の確認（送信人数・失敗・反応者除外・重複送信）| 同上（下記の 6 項目を毎日自動判定）| 0 |
| 週 2 回の一斉配信 | `cron-sendgrid-weekly`（枠決め → 文面 → 予約）| 0 |
| 予約前の照合・貼り替え | `reconcile`（cutover のときだけ）| 承認 1 回 |

### 現在地（2026-09-26 実測 / read-only）

詳細と数値の正本は [`progress.md`](./progress.md) 先頭の「📡 選別配信の現在地」節。

> **2026-09-28 追記**: 下の表の ⚠️ 2 点（list から外す処理の 100 件上限・毎日の点検の誤検知）は
> #596（`d22cc9a9`）で、打ち切り時の部分書き込みは #601（`616d7531`）で対処し本番反映済み。
> 09-28 の read-only 監査で再発なしを確認（`progress.md` の「✅ 2026-09-28 監査結果」）。
> **選別配信そのものは未完了**（09-28 / 09-29 の配信と最終監査が残る）。以下は 09-26 時点の記録として残す。

| 項目 | 状態 |
|---|---|
| 27 通の配信 | ✅ 09-20 から毎日 19:00 JST に配信中（送信済み 18 / 予約 9 / 重複 0）。最終は 09-29 |
| 反応者の除外と継続 list | ✅ 動いている（`ak-drm-engaged` 774 名）|
| delivered 10 通・無反応の打ち切り | ⏳ **09-26 19:00 の通から始まる**（delivered 9 の 6,690 名）。累計には移行前の配信も入る |
| 打ち切った人を list から外す | ⚠️ **1 回の webhook で 100 件まで**（`MAX_EXIT_PER_CALL`）。超過分は外れ残り、EXHAUSTED には provider 側 suppression が無いので**次の通が届く**。AK 側の判定は変わらない |
| 毎日の点検 | ⚠️ 毎日動いている（最終 09-25 11:20Z・途中停止なし）が、`RECIPIENT_GAP` が過去の通まで前日 list 人数と比べるため**毎日「注意」メールが出る誤検知**。本物の異常が埋もれる |
| 週 2 回配信 | 無効のまま（`SENDGRID_WEEKLY_ENABLED` 未設定）|

### 棚卸し（2026-09-19 時点）

**自動で回るもの**

- 27 通の配信そのもの（SendGrid が予定どおり送る）
- 反応の取り込みと、反応者・配信停止・bounce・苦情の**即時除外**
- delivered 10 通・無反応の**自動打ち切り**（EXHAUSTED → list からも外れる。⚠️ 外すのは 1 回 100 件まで＝上の「現在地」）
- 反応者を `ak-drm-engaged` へ渡す（継続配信の母集団づくり）
- 毎日の点検と異常通知（⚠️ 2026-09-26 時点で誤検知により毎日通知＝上の「現在地」）

**まだ人手が要るもの（残件）**

| # | 残件 | いま必要な人手 | 無くす方法 |
|---|---|---|---|
| 1 | ~~`ak-drm-engaged` list の作成~~ | **完了**（2026-09-19 / 空で作成）| 以後は webhook が自動で入れる |
| 2 | 週次の有効化（`SENDGRID_WEEKLY_ENABLED`）| MK が 1 回 | 開けたら以後不要 |
| 3 | 管理画面のマーケティング表示 | 画面の実装 | `/admin/premium-plus-eligibility/` の強化（下記）|
| 4 | cutover 時の reconcile | 承認 1 回 | 予約のたびに 1 回だけ。日常運用には出てこない |

### 継続 list に**既に反応済みの人**をどうするか（2026-09-19 時点 / **未実施**）

`ak-drm-engaged` を作ったのは 2026-09-19 で、**それ以前に反応した人（237 名）は入っていない**。
以後の反応者は webhook が自動で入れるが、過去分は入らない。

| 選択肢 | 中身 | 承認 |
|---|---|---|
| A. 何もしない | 次に反応したときに入る（無反応なら入らないまま）| 不要 |
| B. 過去分を 1 回だけ入れる | AK の反応済み索引から 237 名を継続 list へ upsert | **要承認**（一括投入）|

**B は一括投入にあたるため、MK の承認が要る。** 週 2 回配信を始める前に A / B を決める。

### 週 2 回の一斉配信（選別後）

- 送り方（2026-12-20 MK 承認・MKD-0137）: **SendGrid の Email API で当日 19:00 に予約**する。Marketing プラン（Contacts / Single Send）は使わない
- 宛先: **反応した人**（`weeklyAudience.js`・Netlify Blobs `ak-weekly-audience`。webhook が自動で入れる）。
  送る直前に SendGrid の記録（bounce・苦情・無効・全体停止・配信停止 group 34108）と照合して外す。**1 つでも読めなければ送らない**
- 曜日・時刻: **水・土 19:00 JST**、1 週間に **2 通まで**
- 作成: **配信当日にだけ作る**（その日 12:00 JST の cron が当日 19:00 の枠だけを予約する。先の枠は作らない・2026-12-02 MK）
- 文面: **配信当日時点の最新の実績から自動で組む**（`weeklyNewsletterContent`）。実績が配信日より `WEEKLY_MAX_MATERIAL_AGE_DAYS`（3 日）超古ければ**送らない**。
  **数字は渡された実績だけ**を使い、素材が無ければ**送らない**
- 品質: `emailCopyStandard` を通らない文面は**送らない**（着地先に無いものを約束しない）
- 予約: `send_at` を付けて 1 回渡すだけ（1 回 1,000 人まで）。**自前 queue / dispatcher は持たない**
- 名前は `AK Weekly YYYY-MM-DD`。Redis `ak:mkt:weekly:v1:sends` で**先に名前を取り**、取れなければ送らない（二重送信の防止）。
  届いたか分からない失敗では名前を残し、送り直さない
- 実績: SendGrid の category `ak-weekly`（号ごとは `AK Weekly YYYY-MM-DD`）
- 止め方: 当日 18:50 までは、記録にある `batchId` を `POST /v3/user/scheduled_sends`（`status: cancel`）へ渡す。続けて止めるときは `SENDGRID_WEEKLY_ENABLED` を外す
- 1 回だけの案内をこの枠で送るときは、同じ名前を Redis に先に入れる（cron はその日を作らない）

### 毎日の点検が見る 6 項目（**初回配信後の確認はここで済ませる**）

| 見るもの | 重さ | 判定 |
|---|---|---|
| 重複送信 | critical | 同じ通が 2 回以上送られていないか |
| 未送信 | critical | 予定時刻＋60 分を過ぎて送られていない通が無いか |
| 旧 AK の設定戻り | critical | `MARKETING_PROSPECT_ENGINE` が `sendgrid` のままか |
| **送信人数の食い違い** | warn | 送った数が**前日控えた list 人数**と 5% 以上ずれていないか |
| **反応者除外が効いているか** | warn | 反応が 10 人以上増えたのに list が減っていないことが無いか |
| 失敗（bounce・苦情）| warn | 比率が 5% を超えていないか |

**MK が初回配信後に指示を出す必要は無い。** 異常がなければ何も届かない。

### 点検が動いたことをどう確かめるか（2026-09-19 の取りこぼしを受けて）

2026-09-19 の 11:20 UTC に点検の記録が残らず、**「動かなかった」のか「動いたが途中で落ちた」のか
外から区別できなかった**。区別できないと、次の一手（登録を直すのか、中の処理を直すのか）が決まらない。

- 点検は**走り出した時刻を最初に**残す（`最終起動`）。最後まで行ったら `最終実行` を残す
- `最終起動` だけ新しい ＝ **途中で落ちている**。どちらも無い ＝ **動いていない**
- 管理画面の「メール配信」タブに両方出す（片方だけだと誤読する）
- 定期実行の式は **`netlify.toml` にも書く**（コード側の `export const config` と**同じ値**）。
  食い違いはテストで落とす

### 異常時の止め方（**自動では止めない**）

点検が異常を見つけたら**メールで知らせるだけ**で、予約は自動で取り消さない
（止めるほうが事故になる場面があるため）。止めるときは SendGrid 側で当該 Single Send を
unschedule する。判定は `selectionWatch.js`、しきい値も同ファイルに集約する。

### 管理画面（`/admin/premium-plus-eligibility/`）の強化 — **タブ 1 枚を実装済み（2026-09-19）**

「📮 メール配信」タブを足した。**読むだけ**で、送信・予約・停止の操作は持たせていない。

| 見えるもの | 中身 |
|---|---|
| 選別配信 | 次の配信日時 / 予約・送信済みの通数 / 宛先 list の人数 / 送信・到達・開封・bounce・配信停止 |
| 反応と次の導線 | AK 送信候補 / 反応済み / 継続配信 list の人数 |
| 週 2 回の一斉配信 | 有効か / 次の配信 / 予約・送信済み / 実績 |
| 毎日の自動点検 | **最終実行時刻**（1 回も動いていなければそう出す）/ 最後に知らせた時刻 / 不整合 |

⚠️ 画面は **`admin-marketing` の `mailOverview`** を叩く。
管理画面にはメール基盤の固有名詞を持ち込まない guard（`stagedReleaseGuard`）があるため、
送信基盤の名前が入った関数を画面から叩かない。数の作り方は `marketingOverview.js` に 1 つだけ置き、
移行用 API（`overview`）と画面用 API で**割れないようにする**。

### 旧記載（設計時のメモ）

見えるようにするもの（**新しい集計基盤は作らない。既存の read-only API を並べる**）:

1. 選別の進み（号ごとの配信数・delivered・open・除外数）
2. 反応者の数と、継続配信 list の人数
3. 週次配信の予約状況と直近の結果
4. 有料転換（Customers への昇格）と売上
5. 次の訴求段階（DRM 段）ごとの人数

データ源は **`admin-sendgrid-migration` の `overview`**（2026-09-19 追加・読み取り専用）。
1 回の呼び出しで次を返す（**アドレスは 1 件も返さない**）:

```
選別: list 別人数 / 予約・送信済みの通数 / requests・delivered・開封・bounce・配信停止 / 次の配信
反応: AK 送信候補 / AK 反応済み / 継続 list の人数
週次: 有効かどうか / 予約・送信済み / 次の配信 / delivered・開封・配信停止
```

**残りは画面に並べるだけ**（UI は次の工程）。新しい集計基盤は作らない。

### 元々の会員への週次（2026-09-27 MK 確定 / **未有効**）

A「元々の会員への定期配信」は**この週次配信（SendGrid）に元々の会員の list を足す形**で行う。
現役 Premium / Light は当面対象外、DRM 新規登録育成の受信中は一時除外（`nativeWeeklyAudience.js`）。
最初の実装は配信停止の橋渡し（`astro-site/docs/UNSUBSCRIBE.md` §8）。
複数 list の重複が 1 通にまとまることは **canary で実測するまで安全仕様にしない**（`docs/spec.md` 先頭）。

### 週 2 回配信を開ける前の検査（`weeklyPreflight`）

有効化の前に **宛先・文面・CTA・配信停止・枠**の 5 点を読み取りだけで見る。
1 つでも欠ければ `ok:false` で、**何も作らない**。

| 見るもの | 合格条件 |
|---|---|
| 宛先 | `ak-weekly-audience` に **1 人以上**いる |
| 文面 | 前日の実績から**実データで組める**（素材が無ければ不合格）|
| CTA | 組んだ文面が `emailCopyStandard` を通る（着地先に無いものを約束していない）|
| 配信停止 | unsubscribe group `AK Marketing` がある |
| 枠 | 次の枠（水・土 19:00 JST）が取れる（選別中・週 2 通超過なら不合格）|
