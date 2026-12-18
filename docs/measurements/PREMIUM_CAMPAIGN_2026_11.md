# 無料予想 → Premium 導線と特別価格（実験記録・2026-11-11 開始）

MK 2026-11-11: 無料ユーザーの満足を保ったまま、Premium の新規購入と月額継続売上を増やす。
**最優先 KPI は実購入数・月額新規契約数・翌月継続率。無料ユーザーの再訪率を維持することも評価基準。**
決定と Claude の判断の区別は `docs/decisions.md` 2026-11-11。

## 1. 問題とデータ（GA4 property 517256438・2026-10-14〜11-10 の 28 日・本番ホストのみ）

| 段 | 値 |
|---|---|
| 全ユーザー | 2,934 |
| `/free/nankan/` | 813 users・7,971 views（1 人 9.8 回・平均 3 分 34 秒）|
| `/free/jra/` | 701 users・6,226 views（1 人 8.9 回・平均 6 分 23 秒）|
| `/free/` | 670 users（平均 32 秒・入口）|
| `/free-prediction/nankan/`・`/jra/` | 184・133 users |
| `/pricing/` | 246 users |
| `card_checkout_click` → `begin_checkout` | 8 → 5 users |
| `purchase`（実購入）| **1 件（¥2,980）** |
| `application_start` → `application_submitted`（銀行振込）| 9 → 1 users |
| `free_live_board_cta_click`（/free-prediction/ の LIVE ボード）| 18 users |

⚠️ GA4 の `purchase` は同期間に 54 件・¥200,920 と出るが、**53 件は 2026-10-22 のローカル E2E**（`transaction_id` が `I-E2E…`・hostname=localhost）。
ローカルからの送信は 10/22 に止めた（BaseLayout）。今回 `begin_checkout` / `purchase` を本番ホスト以外から送らないようにした（Deploy Preview の Sandbox 購入も入らない）。
読むときは hostname=analytics.keiba.link で絞る。

### 見つかった離脱点

| # | 離脱点 | 証拠 |
|---|---|---|
| F1 | 無料予想だけで用が足りる。有料版の案内は「詳細」を開いた中と最下部だけ | 1 人 9〜10 回見るのに `/pricing/` は 1 日あたり無料予想の 1/6 程度。無料予想内の有料案内のクリックは**計測されていなかった** |
| F2 | 有料版で何が手に入るか見えない | プレビューは鍵付きカードの列。料金ページの説明は「高精度AI予想・詳細な投資戦略」 |
| F3 | 文言の食い違い | 料金 FAQ「無料でも AI指数・印・分析」→ 無料に AI 指数は無い |
| F4 | 年額カードが閉じた「銀行振込のプラン」の中 | 料金ページの年額カード払いは既定で閉じた枠の中 |

## 2. 仮説

H1: 各レースの行に Premium の 1 行（→ 見本）と、終了したレースの Premium 画面の見本を置くと、無料予想 → 料金ページの遷移が増える。
H2: 特別価格（初回だけ）と 1 日 1 回の案内で、料金ページ → カード申込 → 購入が増える。
H3: 無料予想の情報量を変えず、案内は 1 日 1 回・小型なので、無料予想の再訪率は下がらない。

## 3. 介入（PR・2026-11-11）

- 無料予想: 各レースの行に「🔒 このレースの買い目は Premium で公開 ›」（→ `/free-prediction/sample/`）。印・詳細はそのまま
- 見本 `/free-prediction/sample/?cat=`: 今日より前の直近の開催日のメインレースの Premium 画面（結果は出さない）
- 特別価格の案内カード: `/free/`・`/free/{jra,nankan}/`・`/free-prediction/{jra,nankan}/` に 1 日 1 回（18 秒後・半分まで読んだ・詳細を 2 つ開いた時点）。端末の 10% は非表示群
- 料金ページ: 1 画面目を中身と無料版との比較へ・特別価格と更新額・年額カードをカード決済の枠へ・閲覧傾向に合うプランを先頭・FAQ 修正
- 決済: Paddle の新規定期課金に初回だけの値引き（更新は通常料金）

## 4. 計測（正本 `astro-site/docs/GA4_CONVERSION_FUNNEL.md` §3-4）

| 段 | イベント |
|---|---|
| 無料予想 → Premium | `free_premium_row_click`・`free_premium_detail_click`（`category`）|
| 見本 | `premium_sample_view`・`premium_sample_cta_click` |
| 案内カード | `campaign_card_impression`・`campaign_card_click`・`campaign_card_other_click`・`campaign_card_dismiss`・`campaign_card_holdout`（`plan`・`campaign_group`）|
| 料金 → 購入 | `/pricing/` page_view → `card_checkout_click`（プラン選択）→ `begin_checkout` → `purchase`（`value` = 実際の初回請求額・`discount`）|
| 比較群 | ユーザー プロパティ `ak_cmp_group`（show / holdout）。GA4 でユーザー スコープのカスタム ディメンションに登録して購入率を群で比べる |
| 継続率・解約率 | GA4 では測らない。Paddle の購読（`custom_data.ak_cmp = special-2026-11`）を `revenueMonthly` と同じ読み取り鍵で月次に数える（初回購入の翌月に `subscription_recurring` の取引が completed になった割合）|
| 再訪率 | GA4 の `/free/{jra,nankan}/` のリピーター（returning users）比率・1 人あたり表示回数。基準は §1 |

閉じる率 = `campaign_card_dismiss` / `campaign_card_impression`。

## 5. 評価

| 項目 | 内容 |
|---|---|
| 主指標 | 実購入数（`purchase`・本番ホスト）と Paddle の新規購読数・翌月継続率 |
| 段の指標 | 無料予想 users → 行・詳細・案内カードのクリック → `/pricing/` users → `card_checkout_click` → `begin_checkout` → `purchase` |
| 比較 | `ak_cmp_group` show と holdout の購入率（holdout は 10% なので件数が少ないうちは参考） |
| 期間 | 本番反映から 28 日（中間 14 日）。翌月継続率は初回購入の 1 か月後から |
| 判断 | 件数が少ない（基準 28 日で実購入 1 件）ため、14 日の短期ノイズで仕様を変えない |
| 悪化時 | 無料予想の再訪率（returning users 比率・1 人あたり表示回数）が基準から明確に下がり、購入も増えない場合は案内カードを止める（`SUBSCRIPTION_CAMPAIGN.open=false` で特別価格ごと閉じる、またはカード部品だけ外す PR）|

## 6. rollback

- 特別価格: `subscriptionCampaign.js` の `open: false` の PR（表示・案内カード・値引きが同時に消える。既に値引きで始まった購読は更新から通常料金なので影響なし）
- 導線・見本・料金ページ: PR の revert（決済サーバー・会員データは変更なし）

## 7. 結果（評価時に追記）

| 日付 | 期間 | 値 | 判断 |
|---|---|---|---|
| 2026-11-15（途中記録）| 11/11〜11/15 | 実購入 1 件: Premium 中央版 月額・Paddle・Apple Pay・請求 ¥2,980（値引き 0）。**既存会員の再購入**（過去に Stripe のカード定期課金あり）で特別価格の対象外。11/11 以降に作られた Paddle の取引はこの 1 件だけ（決済画面まで進んで離脱した申込は 0）| 実購入数・月額新規契約数には数えるが、**特別価格（H2）の効果としては数えない**。無料予想（H1・#892）との関係は §7.2（中央の無料予想 → Premium 行 → 見本 → 料金ページ → 購入）。1 件で因果を断定しない |
| 2026-12-13（28 日評価・KAO `0b1b95ec`／中間 `c3014a37` を含む）| 介入 11/11〜12/07（27 日・12/07 23:55 JST の #976「7/31 版の販売の姿へ戻す」で `/free/`・見本・案内カードが終了）vs 基準 10/14〜11/10（28 日）・GA4 は hostname=analytics.keiba.link | 下の表 | 主指標は 1 → 2 件（¥2,980 → ¥6,960）・うち特別価格の新規 1 件。無料予想の再訪は維持（H3 成立）。介入は MK 決定の #976 で終了済みのため、§5 の「悪化時」の判断は不要。翌月継続率は特別価格の購読の初回更新（購入から 1 か月後・12/19 頃）の後に `revenue-2026-12-01.json` の Paddle `renewed` で記入 |

### 7.1 28 日評価の値（2026-12-13）

| 段 | 基準 10/14〜11/10 | 介入 11/11〜12/07 | 前半 11/11〜11/24 | 後半 11/25〜12/07 |
|---|---:|---:|---:|---:|
| 全ユーザー | 2,840 | 1,716 | 1,202 | 851 |
| `/free/{jra,nankan}/` users（合計）| 1,517 | 1,230 | 969 | 635 |
| 同 1 人あたり表示回数 | 9.36 | 9.18 | 6.6 | 7.7 |
| 同 リピーター比率（returning / (new+returning)）| 65.2% | 71.4% | 77.3% | 77.8% |
| 各レースの Premium 行のクリック（users）| — | 168 | 122 | 74 |
| 見本の表示 → 見本の申込ボタン（users）| — | 197 → 22 | 147 → 15 | 85 → 8 |
| 案内カード 表示 → クリック／他プラン（users）| — | 822 → 6 ／ 17 | 640 → 4 ／ 11 | 424 → 2 ／ 7 |
| 案内カードの閉じる率（回数）| — | 41.5%（1,473 / 3,546）| 43% | 40% |
| `/pricing/` users（全ユーザー比）| 193（6.8%）| 179（10.4%）| 124（10.3%）| 75（8.8%）|
| `card_checkout_click` → `begin_checkout`（users）| 8 → 5 | 9 → 2 | 8 → 2 | 2 → 0 |
| `purchase`（本番ホスト）| 1 件・¥2,980 | **2 件・¥6,960** | 2 件 | 0 件 |
| 銀行振込 `application_start` → `submitted`（users）| 9 → 1 | 1 → 0 | 0 → 0 | 1 → 0 |

| 項目 | 値 |
|---|---|
| 実購入（Paddle・`revenue-2026-11-01.json` と 11-24 の read-only 照合）| 2 件: 11/14 Premium 中央版 月額 ¥2,980（既存会員の再購入・値引きなし・特別価格の対象外）／11/19 Premium 中央＋南関 月額 **¥3,980（`ak_cmp=special-2026-11`・特別価格の初の実購入）**。11/21 の南関版 ¥2,480 の申込は未払いのまま（12 月の Paddle 取引も 12/13 時点で 0）|
| 月額新規契約数 | Paddle 新規購読 2（11 月）・うち特別価格 1。12/13 時点で Paddle の active 2・解約 0・MRR ¥7,960（更新は通常料金で計上）|
| 群別（`ak_cmp_group`）| show 732 users → `/pricing/` 120（16.4%）→ `card_checkout_click` 5 → `purchase` 2（0.27%）／holdout 81 users → `/pricing/` 17（21.0%）→ 0。holdout は 10% で件数が少なく、差は判断に使えない |
| 再訪率（H3）| リピーター比率 65.2% → 71.4%・1 人あたり表示回数 9.36 → 9.18（−2%）。無料予想の満足は保たれた。users の減少（−19%）はサイト全体の減少（全ユーザー −40%）より小さく、案内カードが原因ではない |
| H1（無料予想 → 料金ページ）| 料金ページへの到達率は全ユーザー比 6.8% → 10.4% に上がった（実数は 193 → 179）。行のクリック 168 users・見本 197 users が新しい入口になった |
| H2（特別価格 → 購入）| 特別価格での購入 1 件（案内カード表示 822 users 中・カードのクリックは 6 users）。購入は前半の 2 件だけで、後半は `begin_checkout` 0 |
| 翌月継続率 | 未計測（特別価格の購読の初回更新前）。KAO `0b1b95ec` を 12/21 に再開して記入 |

### 7.2 11/15 の Paddle 初購入の経路（2026-12-16 記入・KAO `2d05de6d`）

GA4 Data API（property 517256438・`purchase` を含む訪問／利用者のセグメントで、各段の有無だけを集計。個人の情報は取得していない）。

**中央の無料予想 `/free/jra/` → 各レースの Premium 行 → 見本 → 見本の申込ボタン → `/pricing/` → `card_checkout_click` → `begin_checkout` → `purchase`。1 回の訪問の中で約 3 分。**

| 見た項目 | 購入した訪問 | 11/11〜11/15 の全訪問 |
|---|---|---|
| 無料予想 `/free/` | 経由した（入口 → 中央 `/free/jra/`。南関は見ていない）| 中央・南関の両方を見ている |
| `free_premium_row_click`（中央）| あり | あり |
| `free_premium_detail_click` | なし | あり |
| `premium_sample_view` → `premium_sample_cta_click` | あり → あり | あり → あり |
| 案内カード `campaign_card_impression` | なし | 表示あり・閉じた。`campaign_card_click`・`campaign_card_other_click` はなし |
| `/pricing/` → `card_checkout_click` → `begin_checkout` | あり（各 2 回。最初の `begin_checkout` の後に料金ページへ戻り、もう一度申し込んで購入）| 同左 |
| `purchase` の `value` | 2,980（Paddle の請求 ¥2,980 と一致。`begin_checkout` も 2 回とも 2,980＝通常価格の案内を経た）| — |
| `discount` | GA4 では読めない（カスタム ディメンション未登録）。Paddle の取引で値引き 0 を確認済み | — |
| 新規／既存 | returning（既存会員の再購入と一致）| — |
| 比較群 `ak_cmp_group` | show | — |
| 参照元 | `billing.stripe.com / referral` と出るが、集客元ではない（以前の契約の管理画面から戻ったときの参照元が引き継がれた値）| — |

- H1（無料予想 → 料金ページ）: 購入は、#892 で置いた Premium 行と見本をこの順に通って成立した。新しい導線が購入まで使われた最初の実例。
- H2（特別価格・案内カード）: この購入には効いていない（特別価格の対象外・カードのクリックなし）。§7 の扱いのとおり。
- 購入 1 件の経路であり、購入率の比較には §7.1 の集計を使う。
