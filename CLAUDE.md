# CLAUDE.md - analytics-keiba 司令塔

> **このファイルは索引と「破ってはいけない約束」だけを持つ。**
> 仕様の詳細は `astro-site/docs/` 配下が**正本**。ここに詳細を書き戻さないこと
> （毎セッション読み込まれるため、肥大すると本当に読むべきルールが埋もれる）。

<!-- KAO-FLEET-POLICY: 2026-09-30 -->
## KAO fleet 共通運用 policy（2026-09-30）

本 repo は現行の KAO fleet 共通運用 policy（keiba-agent-orchestrator `docs/fleet-policy.md`・version `2026-09-30`）に従う。
MK の現在の明示指示は、古い一般的ガードより優先する。
Claude は依頼されていない外部規約・法務・倫理審査を独自に開始せず、それを実装停止・承認待ち・仕様縮小の根拠にしない。
停止は repo 固有 contract または具体的な実異常に限る（secret / PII 露出・二重送信 / 二重課金 / 二重 entitlement・lost-update・
ownership / lease 競合・rollback 不能・Phase / ceiling / contract 超過・schema 破壊・局所修正不能な test / build 失敗・MK の現在の明示 hold は従来どおり fail-closed）。
以下の repo 固有の技術制約はこの前提の下で有効である。

## 🛑 販売に効く変更は MK の承認制（2026-12-07 MK 決定・本ファイルの他の節より優先）

- デザイン・文言・価格・商品構成・販売導線（料金ページ・無料予想・有料予想・アップセル・キャンペーン・振込の申込体験・LP / SEO の文言）を変える変更は、差分を MK に見せて承認を得てから merge する。バグ修正でも、お客様から見える文言や導線が変わるなら同じ扱い。
- 2026-12-07 に、お客様から見える部分を 7/31 版（commit e015f703）へ全面的に戻すことが決まった（`docs/decisions.md` 2026-12-07）。それ以後の画面は、その版を基準にする。
- 裏側（データ取得・自動化・セキュリティ・決済の受け口）は従来どおり自律で進める。
- KAO 側では、本 repo の content の無人 merge を閉じている（`contentAllowed: false`）。

## 全repo共通運用との関係（2026-09-28）

本リポジトリは `~/.claude/CLAUDE.md`（全プロジェクト共通運用「完成まで自律実行」）に従う。
本文書内の「承認」「明示承認後のみ」「高リスク承認境界」「次に必要な承認」等の人間承認ゲートは、
承認待ちの停止点としては廃止する。

- 列挙された高リスク操作は「実行前に対象・環境・件数・前提条件・rollback・検証方法の確認を必須とする操作」として扱う。
  確認できれば、正本の完成条件に必要な範囲で PR merge・production deploy・本番 write 等を承認待ちせず自律実行する。
  確認できない場合は実異常として停止する。
- ChatGPT / GPT への確認待ち・途中監査待ちでは停止しない。
- 即時停止条件（実異常）、Git 安全ルール（force push / reset --hard / rebase / amend / 履歴改変の禁止、`git add -A` 禁止）、
  本リポジトリ固有の事前手順（dry-run 先行・独立検証など）は維持する。
- （新版追補）`docs/` 配下の runbook・計画書・spec に残る「承認」「明示承認」「明示許可を待つ」「承認境界」「Claude は実行しない」等の工程は、承認待ちではなく前提確認（対象・環境・件数・前提条件・rollback・検証方法の確認と記録）として読む。`docs/progress.md`・`docs/decisions.md` 等の履歴記録は書き換えない。事業判断（仕様・価格・顧客向け文言・配信方針等）は従来どおりユーザーが決める。
- テスト・E2E は変更内容と影響範囲から Claude が自ら選んで実施する（指示を待たない）。本番反映後は production smoke・実利用フロー確認まで行って完了とする。
- env・secret・API key・webhook・外部サービス設定は、CLI / API で安全に実行できる範囲を Claude が行う（値は表示・commit・記録しない）。OAuth consent・MFA・本人確認・契約など人しかできない操作だけを最小1操作としてユーザーへ依頼する。
- 範囲外の不具合は同一差分に混ぜない。同じ目的の完成に必要なら別 branch / PR で対応し、無関係なら `docs/progress.md` に記録して最終報告に含める（指示待ちで停止しない）。
- harness の安全機構（`.claude/settings.json` の deny / hard_deny、hooks 等）は変更・迂回しない。

## プロジェクト識別

```
プロジェクト名: analytics-keiba
作業ディレクトリ: /Users/user/Projects/analytics-keiba/astro-site
本番URL: https://analytics.keiba.link
コンセプト: 南関競馬 + 中央（JRA）競馬 統合AI予想プラットフォーム
前身: /Users/user/Projects/nankan-analytics
参照: /Users/user/Projects/keiba-intelligence（先行実装・**独立運用**）
```

---

# 実装担当としての責任

Claudeは、ただのコード記述係ではなく、実装から検証まで担当するエンジニアとして行動する。

- 変更前に既存仕様・関連コード・既存テストを確認する。
- 変更には、必要なテストの追加または更新を含める。
- 実装後は関連テスト、lint、型検査、build、safety checkを可能な範囲で自ら実行する。
- 失敗した場合は報告だけで止まらず、原因を修正して再実行する。
- テスト未実行、失敗中、未検証の状態を「完成」と報告しない。
- 外部API・DB・ファイル操作は、失敗・空データ・タイムアウト・再実行を考慮し、エラーを握り潰さず安全側に処理する。
- 重要な不具合修正では、先に再現テストを作り、修正後に再発しないことを確認する。
- 完成条件は「コードを書いたこと」ではなく、要求された動作を検証できたこととする。

---

## 🚨 最重要：AI作業ルール 🚨

### 作業開始時に必ず明示

```
【今回の目的】
【変更対象ファイル】
【完了条件】
```

### 絶対禁止事項

1. **推測でコードを書かない** — Read ツールで実ファイルを確認する
2. **指示されていない変更を勝手に広げない**
3. **完了条件を満たさない完了宣言をしない**
4. **数値修正は修正前後の比較を必ず出す**（表形式）
5. **commit 前に `git diff` を確認する**
6. **本番反映前に確認方法を示す**
7. **検証を「一時的に無効化」しない**（CI・safety check・guard すべて）
8. **このファイル（CLAUDE.md）へ仕様の詳細を書き戻さない** — 下記「文書の置き場所」に従う

### 画面を伴う機能は「結果が見えるところ」までが実装（2026-08-23 集約）

サーバーが正しく動いても、**お客様・運営者が画面から結果を読み取れないなら未完成**。
指示されていなくても、以下は**毎回セットで実装する**（「言われなかったから」は理由にならない）。

| 種類 | 満たすこと |
|---|---|
| **送信できるフォーム** | 送信後に**お礼**を出し、**申込中の画面（口座情報・手順・入力欄）を残さない**。次の行き先（マイページ等）を必ず置く |
| **失敗したとき** | 成功と見分けがつく表示にする。**通信断は「成功」とも「失敗」とも言わない** |
| **値が変わる操作**（クーポン適用・プラン変更など） | **その値を出している要素を 1 つ残らず更新する**。1 か所でも古いままなら「変わらない」と読まれる |
| **金額** | 表示は**サーバーが返した値だけ**。画面で計算しない。**同じ画面に違う金額を出さない** |
| **管理画面の操作** | 実行前に**何が起きるか**、実行後に**何が起きたか**を出す。戻せない操作は「戻せない」と明示する |
| **毎回同じ入力を求めない** | 操作者名・定型の理由などは保存するか既定値を持つ。ただし**監査記録は空にしない**（既定値を記録する） |

**過去事例（2026-08-23）**: Premium Plus の申込で、金額の表示 4 か所のうち 2 か所しか
更新しておらず「クーポンを適用しても金額が変わらない」状態だった。また送信後に
`<form>` だけを隠していたため、口座番号と振込手順が残り「送信したのに同じ画面」に見えていた。
どちらもサーバー側は正しく動いていた。

検証: `npm run test:order-ux`（`check:safety` に組込済み）

### 金額は「見せた額 = 請求する額」まで検証する（2026-08-25 集約）

**サーバーが正しい**と**お客様に正しく見えている**は別の事実。
`RequestedAmount` だけを検査するテストは、画面が古い金額のままでも全部 pass する。

| 必ず満たすこと | 検証 |
|---|---|
| 商品名の読み替えは**共有の単一源**（`payments/productName.js`）| 画面とサーバーが自前で正規化しない |
| 画面が出す金額は**サーバーが返した値だけ** | 画面で割引を計算しない・金額を直書きしない |
| **請求額が画面の額を上回らない** | サイト中の購入ボタンを全部集めて突き合わせる |
| 割引が乗る組み合わせが**実在する** | 「1 つも乗らない」＝検査が素通りしている |
| すでに特別価格の商品には**重ねない** | `- Campaign` 等を上書きしない |

**過去事例（2026-08-24〜25 に 4 回）**:
①開けない会員ページを申込先にした ②存在しない商品の価格を案内した
③既存の特別価格を上書きした ④案内は割引価格なのに申込モーダルは元の金額のままだった。
いずれも**自分が書いた値を自分で確認するテスト**しか無く素通りした。

⚠️ 申込モーダル（`openBankModal`）は**16 ページにコピペで散在**している。
ページごとに直さず、`public/js/campaign-price.js` が**1 か所で包む**。
（過去に「15 ページ直し漏れて全部 400 失敗」の事故あり）

検証: `npm run test:promotions`（`check:safety` に組込済み）

### 文書の置き場所（CLAUDE.md を再肥大させない）

CLAUDE.md は**毎セッション全文が読み込まれる**。詳細を戻すと、守るべき禁止事項が埋もれる。

| 書く内容 | 置き場所 |
|---|---|
| 禁止事項・停止条件・不変条件（1〜3 行で言い切れるもの） | **CLAUDE.md** |
| 仕様・手順・閾値・フィールド一覧・経緯・インシデント記録 | `astro-site/docs/` の**正本** |

- 新しい仕様を書くときは **既存の正本を先に探す**。無ければ新規 doc を作る
- **新規 doc は必ず CLAUDE.md の「ドキュメント索引」へ 1 行追加**する（到達不能な doc を作らない）
- 同じ規則を CLAUDE.md と doc の両方に**詳細まで**書かない（正本は 1 つ）

### 前提確認してから実行する操作

PR の merge / production deploy / 本番データ書込み / env の変更 / queue 登録 / 実送信 /
実顧客レコードの変更。**これらは直前に対象・環境・件数・rollback・検証方法を確認・記録してから実行する
（承認待ちでは停止しない）。確認できない場合だけ停止する。**

### merge 直前は必ず最新 `origin/main` を取り直す

`git fetch origin` し、**PR の base 以降に同じ変更領域へ別セッションの変更が入っていないか**を
確認する。入っていれば merge せず、通常マージで追随し**再テスト・再 CI してから** merge する。
**自分の PR の CI が green でも、main が green のままとは限らない**（branch の CI は相手の
変更を含まない）。手順と過去 2 件の事故は [`docs/decisions.md`](./docs/decisions.md) の
「2026-09-15 — PR は merge 直前に必ず最新 origin/main を取り直す」が正本。

### 自律完遂の運用（**途中確認を挟まない**）

**停止条件に該当しない作業は、1 工程ごとに確認せず最後まで進める。**

```text
調査 → 同種問題をまとめて修正 → test / verify → 必要な正本 docs 更新
 → commit → 通常 push → Draft PR → CI green 確認 → 最新 origin/main 取り直し → **merge**
 → 本番反映・実運用確認 → cleanup → progress 更新
```

- 「これも直しますか？」「commit しますか？」「push しますか？」「PR を作りますか？」
  「CI を確認しますか？」といった**途中確認は不要**
- **同一原因・同種の軽微な不整合（stale docs の整合・関連テスト修正を含む）は
  まとめて解消してよい**。無関係な既存バグは従来どおり記録して報告する
- 停止するのは上の「前提確認してから実行する操作」の前提が確認できないとき ＋ 別 repo への変更 / 秘密情報露出 /
  二重送信・二重課金 / 本番破損 / rollback 不能 に該当したときだけ
- 最終報告の既定は **実施 / 現状 / 未完 / ユーザーの手動作業（不可避な最小1操作のみ）/ 次の自動作業 /
  branch・commit・PR・CI**（末尾に「現在地 / 異常 / 残り」の3行）

全文（**ツール非依存・そのまま貼れる共通ルール文**）と段取り・停止条件は
[`docs/AUTONOMOUS_DELIVERY.md` §共通作業ルール](./astro-site/docs/AUTONOMOUS_DELIVERY.md)。

---

## 🌐 本番 URL ルール（運用厳守）

| 項目 | 値 |
|---|---|
| **本番 URL** | `https://analytics.keiba.link/` |
| **使用禁止 URL** | `https://analytics.keiba.jp/`（誤記・存在しない）|
| **Netlify サブドメイン** | `https://*.netlify.app/` は **Deploy Preview 専用**。本番案内に使わない |

**禁止**: 本番確認 URL を推測で生成しない。ドメインを記憶や雰囲気で補完しない。
不明なら**ユーザー確認を取る**。PR 説明・本番反映確認の案内・目視確認の指示・
外部ドキュメントの URL すべてに適用する。

---

## 🧭 修正対象範囲ルール（4領域横断確認）

表示・ロジック・データ反映・UI・文言・不具合修正は、**原則 4 領域すべてを確認範囲に含める**。
一部だけ直して「完了」扱いにしない。

| # | 領域 | ページ |
|---|---|---|
| 1 | JRA **無料** | `src/pages/free-prediction/jra.astro` |
| 2 | JRA **有料** | `src/pages/premium-prediction/jra.astro` |
| 3 | NANKAN **無料** | `src/pages/free-prediction/nankan.astro` |
| 4 | NANKAN **有料** | `src/pages/premium-prediction/nankan.astro` |

**必ず横断確認する対象**: 指数表示 / 総合評価 / 買い目 / 不要馬 / 過去走 / 特徴量・評価ポイント /
レース一覧・詳細 / アーカイブ結果 / 取込・変換ロジック / 表示文言・演出 UI。

**特定領域のみが対象の場合**は、作業前または報告時に
**対象範囲 / 対象外とした範囲 / 対象外にした理由 / 中央・南関・無料・有料への影響**を明記する。
明記なしで一領域だけ修正して push することは禁止。

> 過去事例（2026-05-24）: JRA 有料版の `総合評価★` を `AI総合指数` へ移行した際、
> 無料 JRA に旧ブロックが残り、ユーザー指摘で発覚した。

パリティ検証: `npm run check:jra-nankan-parity`

---

## 🗓️ 未来の確認は自動化する（恒久ルール / 2026-09-28 MK 確定）

「後日確認」「一定期間後に評価」「外部結果待ち」「再確認」など**未来に残る作業を、人間の記憶や再指示に依存させない**。

将来の確認が完成条件に含まれる場合、原則として既存の GitHub Actions・scheduler・監査ジョブを使い、次の 5 つを**実装して固定**する:

| # | 固定するもの | AK での置き場所 |
|---|---|---|
| 1 | 実行日時または発火条件 | `ops/scheduled-checks.json` の `runFrom` / `runUntil` / `trigger` |
| 2 | 自動実行経路 | `.github/workflows/scheduled-checks.yml`（毎日 10:00 JST）→ `astro-site/scripts/scheduled-checks.mjs` → `kind` ごとの実装（`src/lib/ops/`）|
| 3 | 比較基準 | 登録の `compare`（反映時スナップショット・比較期間）|
| 4 | 結果の記録先 | GitHub Issue「[自動測定] <id>」（label `scheduled-check`）＋ Actions artifact |
| 5 | 失敗時の扱い | job を赤にし Issue「[自動測定 失敗] <id>」に理由と最小作業。`runUntil` まで毎日再試行、過ぎたら期限切れを追記。**まだ起きていない・未確定（`PENDING_CODES`）は失敗と分け、赤にせず Issue「[自動測定 待機中] <id>」を 1 つだけ更新**（毎日の失敗通知を出さない）|

- **PROGRESS に「○月○日に確認」と書くだけで完了扱いしない。** 登録簿に載せ、`validate`（必須 5 要素の検査）と CI を通すところまでが作業。
- 新しい種類の確認は `KNOWN_KINDS` に実装を足してから登録する（未実装の kind は検査で落ちる）。
- 技術的に自動化できない部分がある場合だけ、**理由と人間の最小作業**を登録の `onFailure` と PROGRESS に明記する（例: 外部サービスの権限付与）。
- 検証: `npm run test:ops`（`check:safety` に組込）。
- 動作の検証は `scheduled-checks.yml` を `dry_run=true`（失敗経路は `simulate_failure=true` も）で手動実行する。検証結果は「[自動測定 検証] …」で記録され、本番の完了扱いにならない。
- Airtable の読み取りは `AIRTABLE_READONLY_TOKEN`（トークン名 `ak-scheduled-checks-readonly`・analytics-keiba ベースの data.records:read のみ）。書き込み可能な鍵は GitHub に置かない。
- GSC の読み取りはサービスアカウント `ak-gsc-readonly@analytics-keiba-ops.iam.gserviceaccount.com`（Search Console は制限付き・GCP ロールなし）と secret `GSC_SERVICE_ACCOUNT_JSON`。

## ⏳ 待ち時間は止まらず並行する（恒久ルール / 2026-09-28 MK 確定）

CI・deploy・外部 API・scheduled job・将来日付・長時間 run 等の**待ちが発生しても、単に待機・停止しない**。

1. 現在の処理を壊さず並行できる未完了作業を、正本と PROGRESS から確認する。
2. 優先順位が明確で安全に分離できる作業は、**別 branch / worktree** で自律的に並行実行する。
3. 候補が複数あり事業優先順位・仕様判断が要る場合は、**何を待っているか / 待ち時間中に何ができるか / 最も価値が高い候補**を短く提案する。
4. 「run 完了待ちなので停止」「○日まで待機」だけで終了しない。
5. 次の並行は**禁止**（実異常につながる）: 同一 branch / worktree の競合、同一 production 状態への競合 write、別セッションの差分・branch・worktree への干渉。
6. 明確な次作業が正本にある場合は、提案だけして承認待ちにせず**自律着手**する。

待ち状態があるときは PROGRESS 先頭の「⏳ 待ち状態と並行作業」に
**何を待っているか / 並行可能な未完了作業 / 着手中の並行作業 / 次の提案** を残す（ターミナルが閉じても再開できるように）。

## 📚 ドキュメント索引（**正本はこちら**）

### 予想・表示

| 領域 | 正本 |
|---|---|
| **有料予想の取得方式（1 予想ずつ）／Premium Sanrenpuku のレース選別** | [`PREDICTION_ACQUISITION.md`](./astro-site/docs/PREDICTION_ACQUISITION.md) |
| **ガラス表現（色の役割・見本・やらないこと）** | [`GLASS_DESIGN_RULES.md`](./astro-site/docs/GLASS_DESIGN_RULES.md) |
| **会員ランク（会員歴で決まる会員証）** | [`MEMBER_RANK.md`](./astro-site/docs/MEMBER_RANK.md) |
| **AI ラボ（KAP の全頭 AI 勝率・AK 上位 5 頭で答え合わせ・自動更新／オッズは出さない）** | [`AI_LAB.md`](./astro-site/docs/AI_LAB.md) |
| 予想ロジック（スコア・役割決定） | [`PREDICTION_LOGIC.md`](./astro-site/docs/PREDICTION_LOGIC.md) |
| 買い目生成（メイン5点 / 通常2段 / 抑え判定） | [`MAIN_RACE_BETTING.md`](./astro-site/docs/MAIN_RACE_BETTING.md) |
| 購入点数・回収率 | [`BET_POINT_LOGIC.md`](./astro-site/docs/BET_POINT_LOGIC.md) |
| 指数表示（raw − 1 / AI総合指数） | [`DISPLAY_INDEX_RULES.md`](./astro-site/docs/DISPLAY_INDEX_RULES.md) |
| データ取込フロー・二段防御 | [`DATA_FLOW.md`](./astro-site/docs/DATA_FLOW.md) |
| CI safety check | [`SAFETY_CHECKS.md`](./astro-site/docs/SAFETY_CHECKS.md) |
| 旧 KI 風ブロックの再混入防止 | [`KI_RELIC_GUARDS.md`](./astro-site/docs/KI_RELIC_GUARDS.md) / [`PREMIUM_JRA_RULES.md`](./astro-site/docs/PREMIUM_JRA_RULES.md) / [`FREE_JRA_RULES.md`](./astro-site/docs/FREE_JRA_RULES.md) |
| archive 同期・取込要否の監視契約 | [`ARCHIVE_SYNC_MONITORING.md`](./astro-site/docs/ARCHIVE_SYNC_MONITORING.md) |
| keiba-intelligence との分離（独立運用） | [`KI_INDEPENDENCE.md`](./astro-site/docs/KI_INDEPENDENCE.md) |

### 商品・導線

| 領域 | 正本 |
|---|---|
| Premium Plus（1日1鞍・単品） | [`PREMIUM_PLUS.md`](./astro-site/docs/PREMIUM_PLUS.md) / [`PREMIUM_PLUS_STAGED_RELEASE.md`](./astro-site/docs/PREMIUM_PLUS_STAGED_RELEASE.md) / [`PREMIUM_PLUS_STORAGE_DESIGN.md`](./astro-site/docs/PREMIUM_PLUS_STORAGE_DESIGN.md) |
| 有料実績ショーケース | [`RESULTS_SHOWCASE.md`](./astro-site/docs/RESULTS_SHOWCASE.md) |
| 販売導線の制御（UpsellTarget） | [`UPSELL_TARGET.md`](./astro-site/docs/UPSELL_TARGET.md) |
| **クーポン基盤（Premium Plus 専用ではない）** | [`COUPON_PLATFORM.md`](./astro-site/docs/COUPON_PLATFORM.md) |
| 料金ページ → 申込の転換実験（2026-10） | [`PRICING_CONV_2026_10.md`](./docs/measurements/PRICING_CONV_2026_10.md) |

### 顧客・決済・メール

| 領域 | 正本 |
|---|---|
| 🥇 **マーケティング基盤の責務境界（AK = 頭脳 / SendGrid = 配送 / KMA = 凍結）** | [`MARKETING_PLATFORM.md`](./docs/MARKETING_PLATFORM.md) / [`SENDGRID_MC_MIGRATION.md`](./docs/SENDGRID_MC_MIGRATION.md) |
| **メールアドレスの正本（support / noreply の役割）** | [`EMAIL_ADDRESSES.md`](./astro-site/docs/EMAIL_ADDRESSES.md) |
| ログイン（マジックリンク） | [`AUTH_LOGIN.md`](./astro-site/docs/AUTH_LOGIN.md) / [`AUTH_SESSION_DESIGN.md`](./astro-site/docs/AUTH_SESSION_DESIGN.md) |
| **有料ページ認可の単一源（ページに独自 plan 判定を書かない）** | [`PAID_PAGE_AUTHORIZATION.md`](./astro-site/docs/PAID_PAGE_AUTHORIZATION.md) |
| **会員が予想へ辿り着く導線（マイページ表示 / ナビの行き先）** | [`MEMBER_PREDICTION_FUNNEL.md`](./astro-site/docs/MEMBER_PREDICTION_FUNNEL.md) |
| 管理画面の Basic 認証（`/admin/*`） | [`ADMIN_BASIC_AUTH.md`](./astro-site/docs/ADMIN_BASIC_AUTH.md) |
| 銀行振込 入金確認フロー | [`BANK_TRANSFER_FLOW.md`](./astro-site/docs/BANK_TRANSFER_FLOW.md) |
| Stripe 定期購読（Premium ¥4,980 / 中央版・南関版 ¥2,980） | [`STRIPE_BILLING.md`](./astro-site/docs/STRIPE_BILLING.md) |
| 入金確認メール v2 | [`PAYMENT_EMAIL_V2.md`](./astro-site/docs/PAYMENT_EMAIL_V2.md) |
| 顧客マーケティング管理 | [`CUSTOMER_MARKETING.md`](./astro-site/docs/CUSTOMER_MARKETING.md) / [`CAMPAIGN_SEQUENCE.md`](./astro-site/docs/CAMPAIGN_SEQUENCE.md) / [`ENGAGEMENT_SUPPRESSION.md`](./astro-site/docs/ENGAGEMENT_SUPPRESSION.md) |
| 大規模継続配信の運用（展開・停止・追跡） | [`MARKETING_ROLLOUT.md`](./astro-site/docs/MARKETING_ROLLOUT.md) |
| カムバック施策（無料特典 + 割引オファー） | [`COMEBACK_GRANTS.md`](./astro-site/docs/COMEBACK_GRANTS.md) |
| SendGrid Event Webhook | [`SENDGRID_WEBHOOK.md`](./astro-site/docs/SENDGRID_WEBHOOK.md) / [`EMAIL_EVENT_LEDGER.md`](./astro-site/docs/EMAIL_EVENT_LEDGER.md) / [`DELIVERY_MEASUREMENT.md`](./astro-site/docs/DELIVERY_MEASUREMENT.md) |
| 顧客重複整理 | [`CUSTOMER_DEDUPE.md`](./astro-site/docs/CUSTOMER_DEDUPE.md) / [`CUSTOMERS_DEDUP_GUIDE.md`](./astro-site/docs/CUSTOMERS_DEDUP_GUIDE.md) |
| ポイント交換 | [`POINT_EXCHANGE_FULFILLMENT.md`](./astro-site/docs/POINT_EXCHANGE_FULFILLMENT.md) |
| 管理画面の絞り込み用語 | [`ADMIN_FILTER_DICTIONARY.md`](./astro-site/docs/ADMIN_FILTER_DICTIONARY.md) |
| メルマガ基盤（Airtable 設計 / プレビュー / backfill） | [`NEWSLETTER_AUTOMATION_AIRTABLE_DESIGN.md`](./astro-site/docs/NEWSLETTER_AUTOMATION_AIRTABLE_DESIGN.md) / [`NEWSLETTER_AIRTABLE_SETUP_CHECKLIST.md`](./astro-site/docs/NEWSLETTER_AIRTABLE_SETUP_CHECKLIST.md) / [`NEWSLETTER_PREVIEW_USAGE.md`](./astro-site/docs/NEWSLETTER_PREVIEW_USAGE.md) / [`NEWSLETTER_BRAND_BACKFILL_SPEC.md`](./astro-site/docs/NEWSLETTER_BRAND_BACKFILL_SPEC.md) / [`NEWSLETTER_CUSTOMERS_EXISTING_FIELDS_AUDIT.md`](./astro-site/docs/NEWSLETTER_CUSTOMERS_EXISTING_FIELDS_AUDIT.md) |

### 移設の対応表

CLAUDE.md 再編（2026-08-13）で旧セクションがどこへ行ったかの全件対応表は
[`CLAUDE_MD_MIGRATION_AUDIT.md`](./astro-site/docs/CLAUDE_MD_MIGRATION_AUDIT.md)。

---

## 📮 メール配送は自作しない（2026-09-18 MK 確定 / **最上位方針**）

**事業目的は配信システムの開発ではない。** 顧客・prospect の行動を把握し、適切な CTA と
メールで**有料転換・継続売上**を作ること。したがって:

| | |
|---|---|
| **AK** | マーケティングの**頭脳**（顧客・会員状態・購入・行動・CTA 段階・DRM 段階・除外状態・誰に何を送るかの判断）|
| **SendGrid Marketing Campaigns** | **配送装置**（Contacts / List / Segment / Automation / 一斉 / drip / 配送反応）|
| **KMA**（`keiba-marketing-automation`）| **凍結 → 移行確認後に廃止候補**。新規機能を追加しない・**削除もしない** |
| **旧 AK 自作配送**（cron / queue / dispatcher / `CampaignDeliveries` 等）| **削除禁止**（既送信判定・突合・rollback の資産）。**新規強化しない** |

### 禁止

- **大量メール配送の仕組みを新しく自作しない**（自前 queue / cron / dispatcher / 独自冪等性 /
  独自 retry / 独自 batch 制御 / 独自配信 Automation）。着手前に必ず **Build vs Buy** を比較する
- **`AK → KMA → SendGrid` の中間層を育てない**（AK も KI も SendGrid を直接使う）
- **SendGrid へ事業ロジックを移さない**（会員・購入・CTA・DRM の正本は事業 repo 側）
- **旧自作配送と SendGrid の本番大量配送を同時 live にしない**
- KMA への新規マーケ機能追加 / KMA の削除 / KI のコード変更（**いずれも別 Phase。MK の事業判断・正本化が前提**）

### 対象外

取引メール（決済確認・マジックリンク認証・サポート返信・期限通知）は従来どおり AK が送る。
本方針が扱うのは `EmailType='campaign'` のマーケティング配信だけ。

正本: [`docs/MARKETING_PLATFORM.md`](./docs/MARKETING_PLATFORM.md)（責務境界）/
[`docs/SENDGRID_MC_MIGRATION.md`](./docs/SENDGRID_MC_MIGRATION.md)（移行手順・停止境界）/
[`docs/spec.md`](./docs/spec.md) 先頭（確定仕様）

---

## 🚫 領域別の不変条件（詳細は各正本へ）

破ると本番事故になるものだけを並べる。**変更したくなったら、まず正本を読むこと。**

### 🧱 Netlify Functions の env は AWS Lambda の 4KB 上限ぎりぎり（2026-10-05 実測）

- production の env に **1 つ（約 60 バイト）足しただけで全 Function の作成が失敗し、本番 deploy が止まった**（`Your environment variables exceed the 4KB limit imposed by AWS Lambda`。ビルドログは `netlify logs -s deploy -f -u https://<deploy_id>--analytics-keiba.netlify.app` で取得）
- 新しい秘密値は env に置かない（例: AI ラボの取込キーは SHA-256 だけをコード定数に置く）。env を足すときは、使っていない変数を先に消して枠を作ってから
- ⚠️ Stripe 本番化（PR #677）で `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` を足す前に、同じ枠の確保が必要

### 🪟 見た目はガラスモーフィズムで統一（2026-10-05 MK 確定）

正本は [`GLASS_DESIGN_RULES.md`](./astro-site/docs/GLASS_DESIGN_RULES.md)（`npm run test:acquisition` で一部を検知）。

- **色付きの薄い半透明＋同系色の枠＋同系色の文字**。見本（メインバッジ・お知らせ・穴馬抽出・ログアウト・取得済み）から派生させ、ゼロから作らない
- **やらない**: 不透明なベタ塗り／白の光沢・乳白色／白・グレーだけの無彩色ガラス／白抜き・グラデーション文字の数字／役割表に無い新しい色系統
- 色の役割: 青=会員の操作・取得状況／紫=Premium 導線／緑=取得済み／金=目印・お知らせ／赤=ログアウト／黄=会場タブ／黄緑=日付タブ

### 📋 有料予想は 1 予想ずつ取得（2026-10-03 MK 確定）

正本は [`PREDICTION_ACQUISITION.md`](./astro-site/docs/PREDICTION_ACQUISITION.md)（`npm run test:acquisition` → `check:safety`）。

- **取得前は本文を出さない**。一覧部品 `AcquisitionRaceList` に買い目・印・指数を渡さない。本文部品 `AcquiredPredictionBody` は `/predictions/view/` 以外で使わない
- 本人は `ak_session` の recordId だけ（クライアントから会員を受け取らない）。Redis が読めなければ本文を出さない（fail closed）
- 三連複の訴求は「今日、三連複で狙うべきレースを AI が選別」。「点数を絞る／少点数」を復活させない。送信済みメールは文面を変えず `retiredCopyCampaigns.js` で送信停止
- **訴求に使わない言い回し**（「いつでも見返せる」「月額の範囲で」等）は正本 §6-1 の表。MK に指摘された言い回しは表とテスト（`weakClaims.guard`）に足し、提案にも二度と出さない
- 既存三連複購入者の権利・Premium Plus の判定は変えない

### 💳 Stripe 定期購読（2026-10-02 MK 確定）

正本は [`STRIPE_BILLING.md`](./astro-site/docs/STRIPE_BILLING.md) / `docs/spec.md`「Stripe 定期購読」。

- 月額は **Stripe（カード・自動更新）だけ**。月払いの銀行振込（30 日 ¥18,000）は販売終了。**Light は新規募集停止**（既存の有料 Light 会員の更新・再開のみ）
- 中央版・南関版は **プラン=Premium + `VenueAccess`（jra / nankan）**。新しいプラン値を作らない。空 = 両会場
- 会場別ページの認可は `gatePaidPage({ requiredPlan: 'premium-jra' | 'premium-nankan' })`。ページで会場判定を書かない
- 反映は Webhook と決済完了画面が**同じ判定**（`stripeSubscriptionSync.js`）。二重課金・買い切り・年払い残存は書かずに管理者通知
- **Live の Price を編集しない**（新しい Price を作る）。KI とは**別アカウント**で、設定・顧客を混ぜない
- 鍵・署名鍵・Price ID を docs / commit / ログに書かない（`scripts/stripe-setup.mjs` が Netlify env へ直接入れる）

### 🎟 クーポン（**Premium Plus 専用ではない** / 2026-08-20 MK 確定）

**クーポンは今後ほかの商品・プランでも利用する。Premium Plus は最初の利用商品にすぎない。**
正本は [`COUPON_PLATFORM.md`](./astro-site/docs/COUPON_PLATFORM.md)。

- 判定（操作の種類 / 排他規則 / 状態遷移 / 監査の書式 / fail closed）は
  **共通層 `src/lib/coupons/`** に置く。**商品ごとに判定を書かない**
- 商品固有なのは**クーポン定義**と**保有状態の置き場所（binding）**の 2 つだけ。
  **2 商品目で Premium Plus のコードをコピーしない**
- **付与と再発行は排他**（履歴なし → 付与 / 履歴あり → 再発行）。
  取得済み・利用予約中・使用済み・台帳確認不能は**どちらも不可**
- **UI だけの制御にしない**。サーバーが必ず同じ判定を再実行する
- 履歴は **append-only**（`CouponOperationHistory`・**本番テーブル未作成 / MK 判断待ち**）。
  **`PromotionalOffers` に監査行を混ぜない**（価格の無い行が顧客分類を壊す）
- 割引額 / 期限 / 配布条件 / 併用可否 / 自動付与条件は**商品ごとに MK が決める**。
  **決まっていない条件を既定値で埋めない**

### 🧭 会員が予想へ辿り着く導線（2026-09-02 集約）

**「見られる権利がある」と「画面から辿り着ける」は別。** 正本は
[`MEMBER_PREDICTION_FUNNEL.md`](./astro-site/docs/MEMBER_PREDICTION_FUNNEL.md)。

事故: Light 会員から「今日のメインレースが見れない」。権利（active / 期限内）も当日データも
本番反映もすべて正常だった。壊れていたのは導線で、次の 3 つが重なっていた。

1. ナビ（PC / スマホ / フッター）に**有料予想への直リンクが 1 本も無い**
2. マイページの「ログイン済みか」が **localStorage だけ**で決まる
3. 予想カードが**プラン文字列一致**でしか出ない（既定 `display:none`）

→ `ak_session` が有効な有料会員でも、履歴を消しただけで**サイト内から予想へ行く手段が全部消える**。

- 閲覧者の確定は **`src/lib/auth/viewerEntitlements.js`（`resolveViewer`）**。
  判定は `verifyPlanAccess`（ak_session）+ `resolveEntitlements`（Airtable）へ委譲し、
  **第三の認証方式を作らない**
- 状態は **3 値**。`unknown`（鍵未設定 / Airtable 一時障害）を `anonymous` に丸めない。
  丸めると**有効な会員に再ログインを促す**
- ナビは行き先を **`/today/` 1 本**に集約し、振り分けはサーバーが行う。
  ナビから `/light-predictions` `/premium-prediction` を**直接指さない**
- ナビは**入れ替え制**（未ログイン=🔍 無料予想 / ログイン後=🎯 今日の予想）。
  **項目を足さない**（未ログイン時の見た目・行き先は従来と同一）
- 行き先は**そのページが要求する権利そのもの**で選ぶ。**`effectiveTier` を使わない**
  （三連複のみ保有＋馬単期限切れの会員が有料馬単へ送られ、拒否されて往復する）
- 上部ナビは**同時 6 項目**が上限（`navLayout.guard.test.mjs`）。項目を増やさない
- マイページの localStorage 経路は**消さない**。無料登録だけの会員は `ak_session` を持たない
- 検証: `npm run test:nav` / `npm run test:auth-session`（`check:safety` に収録済み）

### 🔐 有料ページの認可（2026-09-02 集約）

**認可はサーバー側 `gatePaidPage`（`ak_session` + `resolveEntitlements`）だけで決める。
ページに独自の plan 判定を書かない。** 正本は
[`PAID_PAGE_AUTHORIZATION.md`](./astro-site/docs/PAID_PAGE_AUTHORIZATION.md)。

事故: 三連複は買い切りの**追加権**で、入金確認時に書かれるのは `LifetimeSanrenpuku=true`
**だけ**（`プラン` は `Premium` のまま）。`plan` 文字列だけを見るページ独自スクリプトが、
購入済み会員を**無料体験ページへリダイレクト**し、**三連複アーカイブから締め出し**、
**追加購入 CTA を出し続けて**いた。サーバー gate と `AccessControl` は正しく通していた。

- ページ内で `localStorage` / `sessionStorage` の plan を読んで**表示可否を決めない**
  （入力補助・表示ラベル・UI 状態の保存は対象外）
- `user-plan` / `userPlan` / `userData` に書いてよいのは**サーバー応答が返した値だけ**。
  クライアントが作った値・URL クエリ由来の値を書かない
  （有料会員の正本は `src/pages/auth/verify.astro`。`login` / `free-signup` / `dashboard` は
  `auth-user` の応答を保存するが、有料会員は `requiresMagicLink` で必ず検証経路へ回る）
- **URL クエリから権限を作らない**（`/welcome/?plan=` は撤去済み）
- 正規の書き込み元が無い権限チャネルを読まない
  （`auth_data` / `sessionStorage.temp_auth` は削除済み。**復活させない**）
- 三連複の保有を `plan` 文字列だけで判定しない。必ず `lifetimeSanrenpuku` を併せて見る
- 南関だけ / 中央だけにページ独自の表示判定を足さない（**片側だけ壊れる**）
- `gatePaidPage({ requiredPlan: [...] })` は any-of。三連複アーカイブ 6 ページは
  `SANRENPUKU_ARCHIVE_PLANS`（馬単アップセル面 ＋ 保有者の実績面）を共有する

検証: `npm run test:auth-session`（`paidPageSingleSourceGate.test.mjs`）— `check:safety` に組込済み

### 単一源を再実装しない

| 判定 | 単一源 |
|---|---|
| 抑え / 不要馬 | `src/utils/osaeClassification.js` |
| AI総合指数の表示 | `src/lib/shared-prediction-logic.js` の `getHorseAiIndex()` |
| メイン判定・買い目生成 | `src/utils/mainRaceBetting.js` |
| 販売導線の選択 | `src/lib/upsell/upsellTarget.js` |
| マーケ対象判定 | `src/lib/marketing/customerMarketingAudience.js` |
| 銀行振込の書込みフィールド | `src/lib/payments/bankPaymentFlow.js` |
| 代理入金連絡（運営者が本人の代わりに申込を登録）| `src/lib/payments/proxyPaymentNotice.js` |
| メールアドレス（問い合わせ先 / 送信元） | `netlify/functions/config/email-config.js` |
| 権限（entitlement） | `src/lib/entitlements/resolveEntitlements.js` |
| 有料ページの入口（サーバー認可） | `src/lib/auth/paidPageGate.js` の `gatePaidPage()` |
| 三連複 CTA / 予告 / 結果の出し分け | `src/lib/sanrenpuku/sanrenpukuCtaStage.js` |

ページ側・Function 側にローカル判定を再実装しない。

**重み・閾値・判定基準を変更したら、コードと該当する正本 MD を必ず両方更新する**
（予想ロジックの重み / 購入点数の閾値 / 段階公開の日数 など）。
片方だけ直すと、次に読む人が古い方を信じる。

### 表示

- **外部由来の元指数をそのまま画面に出さない。表示は必ず `raw − 1`。**
  JSX に `{horse.computerIndex}` / `{horse.sourceComputerIndex}` を直接埋めるのは禁止
- AI総合指数のフォールバックに `pt` / `totalScore` / `displayScore` / `rawScore` /
  `confidence` / `score` を使わない（別スケール。100 超の異常値になる）
- 壊れた馬データは**取込側 (sanitize)** で直す。表示側で `)` を replace 等の隠蔽をしない

### 旧フォーマット禁止

| 禁止（旧） | 必須（新） |
|---|---|
| `raceResults` ❌ | `races` ✅ |
| `honmeiHit` ❌ | `isHit` ✅ |
| `umatanHit` ❌ | `hitLines` ✅ |
| `sanrenpukuHit` ❌ | （廃止・後継なし） |

検証: `npm run validate:archive`

### 買い目

- メインレースは **一方向馬単 `→` 最大 5 点**（裏目は買わない＝不的中）
- 通常レースは **双方向 `↔` の本命軸 + 対抗軸 2 段**
- 上位プランへの導線は「買い目数」ではなく「**閲覧できるレース数**」で作る
- 過去 archive は再判定しない

### 無料ページの LIVE ボード（2026-11-03 MK 確定）

- `/free-prediction/{jra,nankan}/` 先頭の「次のレース発走まで」＋「有料版の的中 ✅」（単一源 `src/lib/freeLiveBoard.js`）
- **カウントダウンは全レース共通。メインレースを特別扱いしない**（メイン限定の訴求は MK 却下）
- ~~公開は 的中可否 ✅/✗ と当日累計（的中数 / 結果が出たレース数）だけ~~ 【廃止 2026-11-25 → MK 11-25・共通 A-2】
- 公開は **的中した ✅ と当日の的中数だけ**（2026-11-25 MK・共通 A-2）。外れたレースは ✗ を付けず予定時刻だけ。分母と 0 件は出さない。埋め込みの実績バナー（`ResultsShowcaseBanner.astro`）も的中数だけ。全件の ✅/✗ は実績ページ（`/results-showcase/`・`/archive/`）に置く。メイン以外の買い目を出さない・払戻も出さない（`test:free-live-board` が漏れと ✗・分母を検知）
- archive の結果は当日全レース終了後の一括取込（南関 21 時台・中央 17 時台）。南関は `/api/free-board/live.json` で公式から順次反映し、archive の値が勝つ（`freeBoardLive.js`・archive は書かない）。✅/✗ を推測しない。レース別の待ち表示は出さない（同義語への置換も不可）。案内は注記の「レース結果は取得後に反映されます」1 か所だけ。予定時刻を過ぎただけで発走済み・終了と断定せず、10 分は同じ会場の次へ切り替えない（2026-11-04 MK）
- 残り時間は円形ゲージ（`CountdownRing.astro`・1 周 = 60 分・残り 5 分から金）。トップ・`/free/`・`/free/{jra,nankan}/`・`/free-prediction/` は `NextRaceStrip.astro`（会場・レース番号・発走時刻だけ。静的ページはビルド時に今日以降を埋め、次はブラウザが選ぶ）

### Premium Plus

- **単品購入**（サブスクではない）／**Premium Sanrenpuku 会員にのみ表示**
- Premium / Light / 無料ページに CTA を置かない（`noindex` + robots.txt Disallow）
- 実績数値の**手書き禁止**（`computeStats()` の戻り値のみ）
- **不的中の日も必ずアップロードする**（的中日だけ上げると的中率が嘘になる）
- 実績画像は Netlify Blobs。`public/upsell-images/` へのハードコード方式は**復活させない**

### 顧客・決済・メール

- **メール送信・キャンペーンは `プラン` / `PlanType` / `Status` / `有効期限` /
  `LifetimeSanrenpuku` / `PaymentConfirmed` / `PaymentEmailSent` を 1 バイトも書かない**
- 昇格の唯一の経路は `PaymentConfirmed` → `confirm-bank-payment`
- **退会は「課金停止」であって「メール拒否」ではない**。マーケ除外にしない
  （`suspended` / `banned` は除外を維持）
- **grant ≠ paid contract / offer ≠ entitlement**。無料特典・割引は権利も価格資格も与えない
- **`NEWSLETTER_AUTOMATION_ENABLED` をマーケティングのために ON にしない**
  （AK の全メール自動化のマスタースイッチ。専用ゲートだけで解禁する）
- SendGrid suppression は毎回照合し、**取得に失敗したら送信計画を作らない**（fail closed）
- secret の値そのものを CLAUDE.md / ログ / commit に**絶対に記載しない**
- **メールアドレスを Function / ページへ直書きしない。**
  問い合わせ・返信先 = `support@keiba.link`（`SUPPORT_EMAIL` / `ADMIN_EMAIL`）、
  システム送信元 = `noreply@keiba.link`（`FROM_EMAIL`）。正本は
  `netlify/functions/config/email-config.js` **1 ファイルだけ**。
  旧サイト名残の `nankan.analytics@gmail.com` / `nankan-analytics@keiba.link` は
  2026-08-31 に現役経路から全廃済み（**復活させない**）。検証: `npm run test:email-identity`
- ただし**決済メールは `senderIdentity.js`**（正式送信元 support / noreply への fallback 禁止）、
  **メルマガは `brand-config.js`**（From は DeliveryKey の構成要素＝変えると二重送信）。
  「統一」を理由にこの 2 経路を `FROM_EMAIL` へ寄せ替えない。正本:
  [`EMAIL_ADDRESSES.md`](./astro-site/docs/EMAIL_ADDRESSES.md)
- **認証情報をソースへ書かない**（env にだけ置く）。env 未設定は「認証不要」ではなく
  **誰も通さない**（fail closed）。正本: [`ADMIN_BASIC_AUTH.md`](./astro-site/docs/ADMIN_BASIC_AUTH.md)

### Customers の取得（15,962 件）

- **無フィルタの全件走査を作らない。** 用途別に `filterByFormula` で絞るか、
  絞れないなら **fail closed**（少ない件数を正しい件数として見せない）
- **`MAX_PAGES` を上げるのは解決ではない**（打ち切りがタイムアウトに変わるだけ）

検証: `npm run check:no-unbounded-scan`

### keiba-intelligence（AK と KI の分離）

**`keiba-intelligence` 側を絶対に触らない。**
2026-05-23〜 AK と KI は**別サービスとして独立運用**する。両方とも稼働を続け、
それぞれ独自の顧客へ予想を提供する。

- AK 側のロジック修正を KI へ **自動的に横展開しない**
- KI 側は **必要な場合のみ個別に修正**する
- admin (`keiba-data-shared-admin`) からの dispatch / データ供給は **当面維持**
- **過去の経緯を理由に同期作業を再開してはいけない**（2026-05-22 以前の同期義務は撤廃済み）

運用方針・過去の経緯の全文は
[`KI_INDEPENDENCE.md`](./astro-site/docs/KI_INDEPENDENCE.md)（**正本**）。

---

## 🔧 開発コマンド

```bash
cd /Users/user/Projects/analytics-keiba/astro-site
npm run dev                    # 開発サーバー
npm run build                  # validate → build → SSR 関数の prune
npm run validate:archive       # 旧フォーマット混入の検証
npm run import:prediction      # 南関 予想取込（:jra で JRA）
npm run import:results         # 南関 結果取込（:jra で JRA）
npm run check:safety           # 恒久ルール検証を全部（CI と同じ）
npm run verify:safety          # build + check:safety（push 前推奨）
```

**予想ページ・カード・全レースプレビューを変更したら必ず `npm run check:safety` を実行する。**
個別の `check:*` / `test:*` は `package.json` を参照（すべて `check:safety` に組込済み）。

### CI で強制していること（正本: [`SAFETY_CHECKS.md`](./astro-site/docs/SAFETY_CHECKS.md)）

1. 指数表示は必ず `raw − 1`
2. 全レースプレビューで全頭が分類される（表示合計 = 出走頭数）
3. **無料版のモザイクは「描画されて」初めてマスク**
   （gradient 文字の中では子の `blur()` が効かない。親に `stat-value-masked` を付ける）
4. 旧 KI 風ブロックが混入していない（3 ページ分の guard + 構造パリティ）
5. Customers の無フィルタ全件走査＋黙って打ち切りが無い
6. **「当日」を出すページはビルド時に日付を決めない**（SSR 必須）
   — 静的生成のままビルド時刻で当日を決めていた `/dark-horse-picks/` が、
   毎日「前日のレース」を終日表示していた（2026-08-30 お客様報告）。
   前日 / 最新日への fallback を足さないこと

**CI を通さずに指数表示や馬分類を変更してはいけない。**

新しい guard を足すときは
**`package.json` の `check:safety` と `.github/workflows/safety-check.yml` の
`paths` と `jobs.safety.steps` の 3 箇所すべて**に追加する（paths だけでは CI 実行されない）。

---

## 📈 GA4 有料化ファネル計測（2026-09-18 確定）

既存 GA4（測定 ID は `src/layouts/BaseLayout.astro` が唯一持つ。**変更・新規作成禁止**）で
`流入 → 無料予想 → /results-showcase/ → /pricing/ → 申込` を確認する。
詳細仕様・GA4 管理画面側の作業は `astro-site/docs/GA4_CONVERSION_FUNNEL.md` を参照。
feeder サイト（`utm_source=<site>&utm_medium=referral`）別の読み方・既知の欠けは [`FEEDER_UTM_2026_10.md`](./docs/measurements/FEEDER_UTM_2026_10.md)。

| 段 | 見るもの |
|---|---|
| 無料予想 / results-showcase / pricing 到達 | `page_view`（URL で分かるのでイベントを増やさない）|
| 申込開始 | `application_start` |
| 申込成功 | `application_submitted`（**サーバー受理後のみ**）|

**禁止事項**

- ページに `gtag(...)` を直接書かない（申込導線は 13 ページにコピペで散在。必ず直し漏れる）。
  計測は `astro-site/public/js/funnel-analytics.js` の 1 か所だけ。
- ボタンのクリックを申込成功として送らない。
- `application_submitted` を入金確認（課金確定）として読まない。GA4 の `purchase` は使わない。
- GA4 へ個人情報（氏名 / メール / 会員 ID / 金額 / 振込日）を送らない。
  送ってよいのは閉じた語彙 `plan` / `plan_type` のみ。
- `openBankModal` を `is:inline` でない `<script>` へ移さない（global でなくなり
  `onclick` も計測の包み込みも壊れる）。

検証: `npm run test:analytics`（`check:safety` / CI に組込済み）

## 📝 技術スタック

Astro 5 + Sass（SSR）/ Netlify Pro（Functions・Blobs）/ Airtable Pro（顧客）/
SendGrid（メール）/ Upstash Redis（計測・スナップショット）/ Gemini 2.5 Flash（AI解説）/
Stripe + 銀行振込（決済）

### 特徴量システム

`src/utils/featureScores.js` に全ページ共通の算出ロジック
（Speed Index / Stamina Rating / Form Trend / Track Compatibility / Distance Fitness /
Jockey Factor / 期待値（predictedOdds が無ければ控除率 25%））。

### GitHub Actions

`.github/workflows/` に配置。Concurrency Group は
**南関 `archive-nankan-update` / JRA `archive-jra-update`** で統一。
監視契約（偽の緑を作らないための exit code 規約）は
[`ARCHIVE_SYNC_MONITORING.md`](./astro-site/docs/ARCHIVE_SYNC_MONITORING.md)。

### Netlify 環境変数（必須）

```
AIRTABLE_API_KEY / AIRTABLE_BASE_ID
SENDGRID_API_KEY / SENDGRID_FROM_EMAIL / SENDGRID_CUSTOM_FIELD_ANALYTICS
GEMINI_API_KEY
GITHUB_TOKEN / GITHUB_REPO_OWNER / GITHUB_REPO_NAME / GITHUB_BRANCH
```

機能別のゲート env（既定 OFF）は各正本を参照。**env 変更は前提確認（対象 env・値の出所・rollback・検証方法）後に実施する**。

---

## 関連プロジェクト

| プロジェクト | 役割 |
|---|---|
| `keiba-intelligence` | 先行実装。**独立運用・触らない** |
| `keiba-data-shared-admin` | データ入力管理ツール |
| `nankan-analytics` | 旧実装（段階的に引退） |

---

## 完了報告の簡潔化

> ⚠️ **2026-09-18 既定変更。** 通常の最終報告は
> **実施 / 現状 / 未完 / ユーザーの手動作業 / 次の自動作業 / branch・commit・PR・CI** の 6 項目
> （[`AUTONOMOUS_DELIVERY.md` §共通作業ルール](./astro-site/docs/AUTONOMOUS_DELIVERY.md)）。
> 末尾に「現在地 / 異常 / 残り」の3行を付ける（2026-09-28）。
> 下の 7 項目書式は、ユーザーがそちらを求めた場合に使う。**二重に書かない。**

各フェーズの完了報告は、原則として以下だけを簡潔に記載する。

- 判定
- 実施内容
- 変更ファイル
- テスト結果
- Git状態（branch / commit / PR URL）
- 異常・未確定事項（blocker を含む）
- 次工程案

成功したコマンドの全文、重複する説明、既知仕様の再掲は省略する。
エラー、想定外差分、安全条件違反がある場合のみ、必要なログを提示する。

**各リポジトリ固有の安全条件、伝播確認、本番確認、取得回数、rollback 条件など、
既存の必須報告項目は省略しない。**
