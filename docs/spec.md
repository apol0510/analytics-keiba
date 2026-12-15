# 定期課金の退会の案内と導線（2026-11-02 MK 確定 / 根拠 `decisions.md` 同日「退会の案内と導線」）

- 料金ページで退会方法を販売の訴求として案内しない（決済会社のメールでの解約・支払い済み期間までの利用を出さない）。購入時の料金・請求周期・自動更新条件は表示し続け、解約条件は FAQ・規約・返金規定で説明する。
- 退会の通常導線は **マイページ → 登録変更 → 退会する → 確認 → 退会を確定する**（入口は 1 つ）。確定した時点で即時終了（予約解約ではない）。
- 確認画面の文言: 「退会すると、利用期限まで日数が残っていても、即時に有料コンテンツを閲覧できなくなります。残り期間分の返金はありません。それでも退会しますか？」／ボタン「退会しない」「退会を確定する」。
- Paddle・PayPal 側で直接解約した場合の処理（支払い済み期間の終わりまで）・権限・請求・料金は変えない。

# 新規の月額・年額は Paddle の定期課金（2026-11-02 MK 確定 / 根拠 `decisions.md` 2026-11-02「Paddle へ一本化」）

- 新規の月額（Premium ¥4,980・中央版 ¥2,980・南関版 ¥2,980）・年額（¥49,800・Light 会員 ¥44,820・12 か月ごと自動更新）のカード決済は **Paddle の定期課金**。決済会社の選択 UI は置かない（入口は `monthly-create-checkout` 1 本・受付先は `cardSales.ACTIVE_SUBSCRIPTION_PROVIDER` の 1 社）。
- **既存の PayPal 定期課金の契約者は PayPal のまま**（移行・一括解約・再契約・再課金をしない）。PayPal の更新・通知・退会・権限・返金の処理は新規受付を閉じた後も続ける（settle モード）。
- 価格・商品・権限・更新条件・即時退会・Light 特典・銀行振込・買い切り（銀行振込のみ）・Stripe の新規停止は不変。購入後の自動遷移とマジックリンク認証（#848）も不変・利用開始メールは足さない。
- 切替は Paddle 定期課金の実装・Sandbox E2E・本番設定（鍵の権限・通知先の購読イベント）の成立後に、`cardSales.js` を変える PR だけで行う。それまで PayPal の新規受付を維持する（販売空白を作らない）。実装・検証・本番設定の詳細は `astro-site/docs/CARD_PAYMENT_PROVIDERS.md` §3.8。
- 上の「決済会社へ渡す名称・URL と PayPal 月額の請求」節の**新規申込先**の部分（月額は PayPal で受け付ける）は本節で更新。名称の許可リスト・中立ホスト・既存 PayPal 契約の請求と処理は引き続き有効。

# 決済会社へ渡す名称・URL と PayPal 月額の請求（2026-10-15 MK 確定 / 根拠 `decisions.md` 2026-10-15（追記 7））

**この節が、決済会社（PayPal・Paddle 等）へ渡す名称と、PayPal 月額の請求の正本**。下の「Stripe 定期購読」の商品名（`productName`）は Stripe 専用の旧名称で、PayPal には使わない。

| 項目 | 仕様 |
|---|---|
| PayPal のプラン名（**完全一致**・大文字小文字・スペースも） | 全会場 = **`Analytics Premium`**（¥4,980/月）／中央版 = **`Analytics Premium J`**（¥2,980/月）／南関版 = **`Analytics Premium N`**（¥2,980/月）。Plan の説明も同じ文字列（Claude 案）。Catalog Product は共通の `Analytics Premium`。名前に「中央＋南関」「中央版」「南関版」「月額」等を足さない |
| サイト内の表示 | 商品区分「全会場・中央版・南関版」・内部 ID（`premium` / `premium-jra` / `premium-nankan`）・`VenueAccess`（'' / jra / nankan）・閲覧権限・料金・契約期間・退会は**変えない** |
| 禁止語（決済会社へ渡すもの） | KEIBA（表記揺れ・全角を含む）・競馬・馬券・**中央・南関・JRA・NANKAN・中央競馬・地方競馬・南関東**・その他競馬や馬券を直接示す表現（Claude 案の具体化: HORSE・RACING・JOCKEY・BETTING・GAMBL・騎手・競走馬・馬単・馬連・三連単・三連複・大井・船橋・川崎・浦和）。判定は NFKC 正規化＋大文字化（`paymentDisplayNames.js` が単一源） |
| 適用範囲 | 決済会社に渡す商品名・プラン名・説明・Checkout・明細・領収書・請求通知・ブランド名・決済メタデータ（`custom_id` 等）・戻り先 / キャンセル / Webhook の URL。**対象外**: AK 自身の画面（サイト名・ドメイン・会場区分・サービス内容）。決済会社の審査で求められる事業内容の申告は事実どおり |
| PayPal へ渡す値 | `custom_id` = `会員ID:商品コード`（A=全会場・J=中央版・N=南関版。旧形式 `会員ID:premium-jra` も読む）。`brand_name` = `Analytics Premium`。本番の戻り先・キャンセルは **`https://checkout.tirol.link/r/paypal/…`**（中立ホストが会員サイトへ 302）、Live Webhook は **`https://checkout.tirol.link/hooks/paypal`**（会員サイトの Function へ 200 プロキシ）。正本 `neutralCheckoutHost.js` |
| PayPal 月額の請求 | **暦の 1 か月ごとの自動課金**（30 日間隔ではない）。`interval_unit=MONTH`・`interval_count=1`・`total_cycles=0`（無期限）・JPY・初期費用なし・`auto_bill_outstanding=true`・失敗 2 回で停止。期限 = 最後に支払われた日（JST）+ 1 か月（月末は丸める）+ 猶予 2 日。支払いが失敗した月は延ばさない |
| Stripe | **停止・不使用**（MK 確定）。新規決済は再開しない（`MONTHLY_SALES_OPEN=false`）。Stripe の決済画面・商品名・価格・アカウント設定・API は変更しない。既存契約・権限・履歴・退会の互換コードは残す |
| Paddle | 第一優先の将来の利用先として準備を維持（審査・販売可否は変えない）。同じ禁止語ルールを適用（商品名は `cardOneTime.displayName`）|
| 本番の確認 | 販売者本人の自己決済・実顧客への不要な課金はしない。初回実購入は `paypal-monthly-first-purchase-2026`、初回実更新は `paypal-monthly-first-renewal-2026`（scheduled-checks・read-only）で確認する |

# 回収率の公式算定方式は未確定（2026-11-06 MK 指示で棚卸し）

- 購入回収率の新しい算定方式は MK が決める。方式の名称と数値は、決定まで正本に書かない
- 本番は AK の回収率を出さない（2026-11-06 MK 指示・`astro-site/src/lib/results/recoveryVisibility.js` の `RECOVERY_RATE_PUBLIC=false`）。集計データは持ち続ける
- 再表示は新方式の実装と同じ PR で行う。`RECOVERY_RATE_PUBLIC` を `true` にするだけ、または #870 の revert では、非採用の値（66.8% / 76.2%・73%・173%）が公開されるので行わない
- 非採用の方式（現金回収率 66.8% / 76.2%、AI選定回収率 `ak-select-v1` 71.8% / 66.5%、固定 73%）を公式の指標・販売訴求にしない。履歴は `astro-site/docs/BET_POINT_LOGIC.md`「回収率の算定方式の状態」、棚卸しは `astro-site/docs/RECOVERY_INVENTORY_2026_11.md`
- 収支の金額など、回収率に換算できる表現も同じ扱いにする（`+87,400円` は 120 レース × 1,000 円で 173% に相当）
- 馬・騎手の条件別回収率は AK の成績ではないので対象外
- 旧 4 段階方式は内部の再計算用に復元した（`src/lib/results/legacySimulation.js`）。合算 211.5%・日別平均 193.7% は結果判明後のシミュレーション値として内部保持する。公開ページ・メールで使わない
- 合計配当は公開する。購入点数は公開ページに出さない（2026-12-02 MK・下の「実績ページの表示」）
- 事後シミュレーション算定値 v2（`ak-sim-v2`・`src/lib/results/simulatedRecoveryV2.js`）を旧 4 段階方式の構造を基礎に実装した。MK の希望水準は 150% 前後。実際の購入の回収率とは別の値で、旧方式とも別に管理する。結果を固定値へ上書きしない。定義は `astro-site/docs/BET_POINT_LOGIC.md`
- v2 の公開は、月別の「回収率」カード（`/archive/jra/` 索引・年別・月ページ、`/archive/nankan/` 年別・月ページ）を基本にする。トップの実績プレビュー、`/results-showcase/`、無料予想ページ（`/free/*`・`/free-prediction/*`）のバナー、アーカイブの索引・年別の独立ブロックには出さない（2026-11-06 MK 指示）
- 月別実績カードの表示名は**「回収率」**（2026-12-02 MK）。統計カード内に「（Sim）」「（試算）」を出さない。数値・算定ロジック・カード数は 11-06 のまま。中央・南関の月別カードと月ページの的中率の隣に、当該月の `ak-sim-v2` の値を出す。算定条件はページ下部にまとめる: 注記「※ 回収率は、過去の払戻をもとに、結果確定後に想定点数を設定して算定したシミュレーション値です。実際の購入成績とは異なります。」と「算定方法を見る」（`/archive/simulation-method/`）は、試算値のあるページの実績一覧・ナビゲーションの後、共通フッターの前に 1 回だけ出す（2026-11-06 MK 確定）。カード直下には置かない。試算値が無い旧基準のページには出さない。表示名の変更を理由に実際の購入回収率へ計算を切り替えない
- 実際の購入の回収率ではないという説明は、カードではなく同じページ下部の注記に置く（上記）。title・meta・構造化データ・メール・料金ページに数値を入れない。利益の色を付けない
- 止めるときは `SIMULATED_RATE_PUBLIC` を false にする。`RECOVERY_RATE_PUBLIC` は false のまま

---

# 実績ページの表示（2026-12-02 MK）

- 公開の実績ページ（`/archive/nankan/`・`/archive/jra/` の全階層・`/results-showcase/{nankan,jra}/`）も販売導線として、的中を主役にする（共通 A-2）
- **購入点数（日・月の合計、レースごとの点数）は公開ページに出さない**。「合計購入点数 388点」（南関 12R・1 レース平均 32 点）は、配当より多い購入額を読み取らせ、有料会員への転換を妨げる
- 月間の統計・ショーケースは **合計配当を先頭**に置き、的中レース（✅ と配当）を並べる。的中率・的中レース数はその後
- **実績アーカイブの日別カード（2026-12-08 MK 確定）**: 各日別カードの回収率は「**月間累積回収率**」＝月初からその開催日までの払戻合計 ÷ 購入金額合計（ページ上部の月間回収率と同じ計算方式。日別の率の平均にしない）。新しい開催結果を足しても、それより前の開催日の値は変わらない。最新の開催日の値＝ページ上部の月間回収率。翌月は月初から積み上げ直す。日別カードに合計配当は出さない（上部の月間合計配当は出す）。日別の的中率・的中レース数・各レースの的中配当は出す。対象は南関・中央の馬単と三連複の月ページ。単一源 `src/lib/results/recoveryMode.js` の `umatanCumulativeRecovery`。テスト `src/lib/copy/archiveDayCardCumulativeRecovery.test.mjs`
- **最新の開催日の回収率（2026-12-09 MK 指示）**: トップ「最新の的中結果」（南関・中央）・予想ページの「昨日の的中結果」・実績ショーケース・無料予想の実績バナーの回収率も「**月間累積回収率**」＝月初からその開催日までの払戻合計 ÷ 購入金額合計。実績の月ページの同じ日のカード（最新の開催日ならページ上部の月間回収率）と同じ値・同じ桁（南関は整数・中央は小数 1 桁）。的中率・合計配当・的中レースの一覧はその日の値のまま。単一源 `recoveryMode.js` の `umatanMonthToDateRecovery` / `monthToDatePercentShown`。テスト `src/lib/copy/topCumulativeRecovery.test.mjs`
- 索引ページの見出し・説明文は的中と配当を主役にし、「不的中の日も」「透明性」などの打ち消す書き方をしない（2026-12-02）
- 購入点数の算定（本線＋抑えの全組・`lib/results/aiBetPoints.js`）と archive の集計データは変えない。内部集計・管理画面では引き続き使う
- テスト: `src/lib/copy/resultsNoPurchasePoints.test.mjs`（`test:copy`・CI の safety-check）

---

# カウントダウンは投票締切まで（2026-11-06 MK 確定）

- トップ・/free/ の「次のレース」、無料予想の LIVE ボード、AI ラボのカウントダウンは、発走ではなく締切まで数える
- 締切は発走 1 分前（中央は即PAT、南関は SPAT4）。単一源は `src/lib/ailab/aiLab.js` の `BET_CUTOFF_LEAD_SEC`。発走時刻のデータは変えない
- 発走予定時刻も併記する。締切後は「締切時刻を過ぎました」で、次のレースへの切替は従来の保留（`DUE_HOLD_SEC`）のまま
- 対象外: Premium Plus の買い目公開（発走 10 分前）、AI の評価時刻、結果の案内

---

# 南関アーカイブの基準説明（2026-11-06 MK 確定）

- 索引・年別のカード上部に基準の説明を置かない。「現在の公開買い目基準による実績は…」は出さない
- 「旧基準（参考）」のバッジは維持する。旧基準の数値があるページは、最下部に「※ 2026年4月14日以前は参考実績で、実績の集計には含めていません。」を 1 回だけ出す
- 現行基準と旧基準の集計処理は変えない

---

# 固定マーケティング表示の代表値は 的中率 70%（回収率の固定表示はなし）

> 経緯は `decisions.md` 2026-10-06。テスト `astro-site/src/lib/marketing/fixedMarketingStats.test.mjs`（`npm run test:marketing-stats`・`check:safety` 組込）。

- トップ・カード・CTA・バナー・Hero・料金 / 無料 / Light / Premium 導線・ブログの CTA・共通レイアウト（既定 description）等に**ハードコードする代表値・平均値・訴求値**は、
  **的中率 70%** に統一する。回収率の固定値は置かない。小数表記にしない（カウントアップも整数で止める）
- AIモデル精度 / 総合精度の旧 87.3% も同じ旧代表値として 70%
- **日別・月別・年別・レース別など実データから都度計算する実績は書き換えない**（単一源 `src/lib/results/aiBetPoints.js`）
- 旧値（73% / 173% / 126% / 62% / 87% / 87.3% / 156% / 176% / 72% / 203% / 78% / 265% / 89% / 平均回収率 120%）を公開 UI に戻さない。実在しない期間表記（「過去1年間」）は付けない
- 対象外（数字の置換では整合しないため MK の内容判断）: 初心者講座（`/beginner/`）の分析記事内の数値、`/about` の沿革・モデル指標、
  モデル精度 89.1% の技術説明、pro-demo の平均配当、管理画面のテンプレート文言

---

# 実績の購入点数は AI レース別算定（2026-10-06 MK 確定・本番反映は Deploy Preview 目視後）

> 詳細仕様は `astro-site/docs/BET_POINT_LOGIC.md`「MK確定仕様」。経緯は `decisions.md` 2026-10-06。

- Premium の **少ない買い目・通常買い目は変更しない**。**第 3 の買い目を追加しない**
- 実績の的中 = **通常買い目で的中なら的中**。払戻 = **通常買い目で記録されたそのレースの払戻**
- AI が算定するのは **実績用の購入点数だけ**（レース別・**5 点固定ではない**）
- 2026-10-06 に確定した回収率の式は「通常買い目の記録払戻 ÷（AI 算定購入点数 × 100 円）」。#868 で計算から外れ、現在の公式指標ではない。扱いは新方式の決定時に確定する（上の「回収率の公式算定方式は未確定」）
- 実績の集計は results-showcase・archive（年・月・日）・トップ・Light の「昨日の的中結果」で同じ単一源（`src/lib/results/aiBetPoints.js`）を使う
- 補足は小さく「購入点数はAIによるレース別算定」だけ。「**厳選**」・「AI選定買い目」等の語は使わない。100% 未満を赤字で警告しない

---

# /free/・/free-prediction/・/predictions/ の役割と共通デザイン（2026-10-04 MK 確定）

| URL | 役割 |
|---|---|
| `/free/` | 無料ユーザーの日常利用（AI 印）。現行の無料 UI のまま |
| `/free-prediction/` | Premium の体験プレビュー。`/predictions/` と同一デザイン・同一コンポーネントで、違いは権限状態と CTA だけ |
| `/predictions/` | Premium 会員が 1 件ずつ取得する本番画面 |

- 完成条件: Preview と Premium が同じサービスの同じ体験に見え、Preview から契約後の利用イメージがそのまま伝わる
- Preview で有料本文（買い目・AI 総合指数・役割の分類・取得後本文）を漏らさない。詳細は `astro-site/docs/PREDICTION_ACQUISITION.md` §2-4

---

# 有料予想は 1 予想ずつ取得する ／ Premium Sanrenpuku はレース選別（2026-10-03 MK 確定）

> 対象仕様書（画面・権利・データ・テスト）は `astro-site/docs/PREDICTION_ACQUISITION.md`。経緯は `decisions.md` 2026-10-03。

| 項目 | 仕様 |
|---|---|
| 方式 | 有料予想の「全部見える方式」を廃止し、**1 予想（レース）ずつ取得**。取得前は本文を出さない。取得後は「取得済み」でいつでも再閲覧。取得数の上限は無い |
| Premium | **馬単専用**。取得後に 馬単の**通常買い目**＋**点数を絞った買い目**、印と AI 総合指数、連下／抑え／評価外、**過去走（全馬・無料ページ以上）**。**三連複の買い目は出さない**（2026-10-03 改訂 v2）。詳細画面はガラスモーフィズム |
| Premium Sanrenpuku | 「買い目を少なくする高額商品」ではなく**三連複で参加すべきレースを AI が選別する上位商品**。各レースに推奨度（A/B）／見送り判定・選別理由・通常買い目・中心買い目。一覧で「本日の推奨レース（上位 3）」と見送り候補 |
| CTA | 三連複関連は「点数を絞る／少点数」をやめ「今日、三連複で狙うべきレースを AI が選別」「買うレースを選ぶ」「推奨レースの予想を取得する」へ統一。送信済みメールは文面を変えず送信停止（再利用前に書き直す）|
| 画面（2026-10-03 追加確定）| **mobile-first**（PC の縮小版にしない）・**全要素ガラスモーフィズム**（青・紫・シアンの光）・連下／抑え／評価外は**チップ**（「/」区切り禁止）・過去走は mobile でカード。詳細は対象仕様書 §2-2 |
| 活用状況（2026-10-04 確定）| **本日の使用状況（10-04 改称）= 取得レース / その契約で本日取得できる実レース数（%は上限ではない）**・主訴求は次に取得できる予想・今月は取得レース・利用日数・内訳・**1 レースあたり実質額（定価 ÷ 取得数）**。「残り○回」表現は禁止。会場タブ（すべて/中央/南関）。詳細は対象仕様書 §2-3 |
| 取得履歴 | 本人の取得記録を保持し、マイページ等で今月の取得数・利用日数・中央/南関別・最近取得した予想を表示 |
| 変えないもの | 既存の三連複購入者の権利（買い切り含む）・Premium Plus の eligibility / override / phase / route / CTA / purchase gate・料金・的中判定とアーカイブ |

---

# 退会（月額だけ・入口はマイページ・2026-10-15 MK 確定 / 根拠 `decisions.md` 2026-10-15（追記 3・追記 4））

**この節が退会の正本**。退会は月額（PayPal・Stripe）の継続課金を止める手続きで、銀行振込には無い。下の「Stripe 定期購読」の退会条件（即時退会・確認画面）はこの節の一部として引き続き有効。

| 項目 | 仕様 |
|---|---|
| 入口 | **ログイン後のマイページ「アカウント管理」の「退会する」→ 確認画面 → 「退会を確定する」だけ**（`member-withdraw`・ak_session 必須・許可オリジン・`confirm:true`）。メールアドレスだけで退会できる経路は無い（旧 `process-withdrawal` は 410・旧 `/withdrawal-upsell/` はマイページの確認画面へ移るだけ）。`stripe-withdraw` / `paypal-withdraw` は同じ単一源の互換入口（その種類だけ受ける・画面からは呼ばない） |
| 月額（PayPal・Stripe） | 各社の購読を**即時解約**（自動課金を止める）→ 退会状態。解約に失敗したら何も書かない（退会フラグだけ立てて課金が残る状態を作らない） |
| 月額の退会で起きること | 退会状態（`有効期限` を前日へ・`WithdrawalRequested`）。**期限が残っていても月額由来の閲覧権限は即時停止**・日割り返金なし |
| 銀行振込（年払い・Light・Premium 買い切り・三連複の買い切り） | **退会の概念が無い**（2026-10-15 MK 確定「銀行振込に退会の概念はありません」）。前払いで自動更新・継続課金が無いので止める物が無く、**有効期限まで（買い切りは期限なく）使える**。マイページに退会ボタンを出さず案内だけ・`member-withdraw` は 409 `bank_transfer_no_withdrawal`（何も書かない） |
| 月額の会員が別に持つ買い切り（三連複の `LifetimeSanrenpuku`） | **退会で消さない**（列に触らない）。月額＋三連複の買い切りの会員が退会すると、月額の Premium は止まり三連複は残る |
| 退会後 | **同じアカウントでログインでき、マイページ・無料予想は使える**（`canLogin`・`canViewFree` は true、ログインは無料会員として即時）。退会 ≠ アカウント削除（レコード・プラン列は消さない）。削除の希望は問い合わせで別対応 |
| 無料会員・期限切れ | 止める契約が無いので**退会の手続きは不要**（マイページに案内だけ・`member-withdraw` は 409 `no_contract`）。メールの配信停止は退会とは別（各メール末尾） |
| 即時停止の担保 | 退会の応答でセッション Cookie を消す。古いセッション（別端末・コピー）でも有料ページ・API が通らないよう、退会時に Redis `ak:session:revoked:{recordId}`（1 時間）を置き、権利判定（`paidPageGate`・`resolveViewer`）は印のある会員だけキャッシュ（最長 10 分）を使わず読み直す。Redis を読めないときは通常判定（キャッシュは最長 10 分で切れる） |
| 二重退会・他会員 | 各社の退会処理が購読ごとのロック内で読み直し 2 回目は 409 `already_withdrawn`（書かない・メールを送らない）。操作するのはセッションの本人 1 件だけ |
| PayPal 等で直接解約 | 会員の退会ではない。以降の請求は無く、**支払い済みの月の終わりまで**使える（終了の通知で期限を縮める・退会フラグは立てない）。マイページの退会とは別の扱いとして `/refund/` に明記 |
| 販促との関係 | 退会者はログインできるが、Premium Plus・三連複の販売導線の対象にはしない（従来どおり）。退会はメール配信停止ではない（従来どおり） |
| 単一源 | 判定 `src/lib/billing/memberWithdrawal.js`（種類）／受け口 `memberWithdrawServer.js`／即時停止 `src/lib/auth/sessionRevocation.js`／権限 `resolveEntitlements.js`・`memberResolution.js`（退会後も買い切りを残す）。テスト `memberWithdrawal.test.mjs` |

# Stripe 定期購読（2026-10-02 MK 確定 / 根拠 `decisions.md` 2026-10-02）

> 🛑 **2026-10-11 MK 確定: 新規の月払い（Stripe 月額 Premium・中央版・南関版）は全面停止**。Stripe が復旧しても自動で再開しない。
> 販売導線は**銀行振込の Premium 年払い（¥49,800／Light 会員 ¥44,820）・買い切り（¥78,000）だけ**（金額・権利・販売条件は従来どおり）。
> 再開は MK の次回明示決定でのみ（コードの `MONTHLY_SALES_OPEN`。env では開かない）。サーバー側 `stripe-create-checkout` は 410 `monthly_sales_ended`。
> **既存の月額契約者**の支払い済み権利・Webhook 反映・退会・カード変更は従来どおり（下表は既存契約の仕様として残す）。
> 月額を案内する更新リマインド（Light / Premium 月払い）は月払いが閉じている間は実送信しない。（2026-10-20 PR: 「月払いが閉じている」は Stripe ではなく**実際に開いている月額の経路**で判定する＝2026-10-15〜 PayPal の定期課金。本文の支払い方法は「クレジットカード・毎月自動更新・決済代行：PayPal」。MK の確認＝その PR の merge）既存の有料 Light 会員の銀行振込更新は維持（新規ではないため）。
> 根拠 `decisions.md` 2026-10-11。

> **月額は PayPal の定期課金（2026-10-15 MK 決定）**: 月額（Premium ¥4,980・中央版 ¥2,980・南関版 ¥2,980）は **PayPal の定期課金**で受け付ける（Stripe の新規月払いは停止のまま）。年払い・買い切りは銀行振込を維持・銀行振込の 1 ヶ月プランは停止のまま。権利・期限・即時退会は本節の月額の仕様をそのまま適用（PaymentMethod=PayPal）。受ける決済会社は `cardSales.ACTIVE_SUBSCRIPTION_PROVIDER`、本番の受付は `SUBSCRIPTION_SALES_OPEN`（PR だけで開く）。実装の正本 `astro-site/docs/CARD_PAYMENT_PROVIDERS.md` §3.5。根拠 `decisions.md` 2026-10-15（追記）。
>
> **代替決済（2026-10-11 MK 確定・追記 3 で優先順位を改定）**: **Paddle（第一優先・TIROL DATA LABO 名義で新規開設）・PayPal（第二優先・新規）を並行推進、fincode byGMO は 2026-10-15 MK 決定で不使用・コードごと削除**。実装の正本 `astro-site/docs/CARD_PAYMENT_PROVIDERS.md`。会員権限の反映は決済会社共通の `entitlementLedger.js` だけ。本番受付は `cardSales.js` の `CARD_SALES_OPEN`（全社 false・env では開かない）を、各社の取扱商品承認後に MK の決定で変える PR だけで開く。売るのは一回払い（年払い・買い切り）だけ。営業商談型は候補にしない。直近の販売は銀行振込のみ・新規月払いは停止のまま（決済会社の準備で自動再開しない）。根拠 `decisions.md` 2026-10-11（追記 2・追記 3）・2026-10-15。
>
> **冗長化（2026-10-13 MK 確定）**: Paddle・PayPal は**お客様に選ばせる併設ではなく、事業継続のための冗長化**。購入導線は「カードで支払う」1 本（共通入口 `card-create-checkout`）・決済会社の選択 UI は作らない。第一 Paddle・予備 PayPal、受ける 1 社は運営が `cardSales.ACTIVE_CARD_PROVIDER`（PR）で切替。未確定の取引を別社へ自動で作り直さない・切替前の申込が残る会員は切替後の会社で申込不可（24 時間）。会員権限・料金・購入資格・完了画面は共通。根拠 `decisions.md` 2026-10-13。
>
> **決済関連名称（決済会社をまたいで共通）に競馬関連の語（KEIBA / 競馬 / 馬券）を使わない。基本名称は「Analytics Premium」**（2026-10-11 MK 確定・単一源 `paymentDisplayNames.js`・`decisions.md` 2026-10-11 追記）。サイト名・ドメイン・サービス説明・法定表示は対象外。
>
> **Stripe の顧客向け表示（Product 名・カード明細・Checkout・請求書・領収書・ポータル）に「KEIBA」を使わない。名称は「Analytics Premium」**（2026-10-11 MK 確定 / `decisions.md` 2026-10-11）。単一源 `stripePlans.js`。AK のサイト名・ドメイン・サービス内容は対象外。

> **年払い・買い切り（2026-10-20 MK 決定）**: 年払いは PayPal の年額定期課金（12 か月ごと自動更新・年払い ¥49,800／Light 会員 ¥44,820）。買い切り ¥78,000 は銀行振込だけ（カード・PayPal の入口なし・サーバーも拒否）。月額の定期課金・年払いの銀行振込は現状維持。価格・権利は不変。実装の正本 `astro-site/docs/CARD_PAYMENT_PROVIDERS.md` §3.6。

> **PayPal 決済完了後の自動遷移（2026-10-22 MK 決定）**: 利用開始メールは送らない。代わりに決済完了から Premium 利用画面まで自動で届ける。ログイン済みは戻り先でサーバーが付与を確認できたらそのまま利用画面へ（中央＋南関＝マイページの Premium 枠・中央版／南関版＝その会場の Premium 予想）。未ログインは購入完了を表示 → ログイン画面へ自動 → ログイン（マジックリンク・認証は従来どおり）後に利用画面へ（メールアプリ内ブラウザ・別端末でも届くよう、遷移先はサーバー側の購入直後の印で決める）。確認できるまでは移さない・失敗時は再決済を促さない。月額 3 プラン・年額すべて。決済・Webhook・権限・料金・更新・退会は不変。実装の正本 `astro-site/docs/CARD_PAYMENT_PROVIDERS.md` §3.7。根拠 `decisions.md` 2026-10-22。

> **決済後のログイン案内（2026-11-02 MK 確定）**: 決済しただけではメール（ログインリンク・利用開始メール）は届かない。カード申込のメール入力欄・FAQ・未ログイン購入完了の戻り先は「メールは自動では届かない／ログイン画面でお申し込みのメールアドレスを入力すると届く」と書く（自動送信と読める表現を出さない）。2026-10-22 の自動遷移・マジックリンク認証・決済・権限・退会は不変。根拠 `decisions.md` 2026-11-02。
>
> **GA4 の決済戻り参照元（2026-11-02 MK 確定）**: 既存 AK の GA4 データストリームの「除外する参照のリスト」に Stripe・PayPal の実際の戻り参照元を登録する（Paddle は本番切替時に実際の参照元を確認して追加）。GA4 の購入件数・金額は売上の正本にしない（正本は決済側の集計 `docs/measurements/revenue-*.json`）。

> ⚠️ 本節は下の「AK の商品・価格の事業境界（2026-09-28）」の「低価格・Stripe 月額へ全面転換しない」「価格変更は確定事項ではない」を**改訂**する。

| 商品 | 価格 | 決済 | 閲覧できるもの | Airtable |
|---|---|---|---|---|
| **Premium** | ¥4,980/月 | Stripe 定期購読（カード・自動更新）| 中央・南関の Premium 全部 | プラン=Premium / PlanType=Monthly / PaymentMethod=Stripe / VenueAccess 空 |
| **Premium 中央版** | ¥2,980/月 | 同上 | 中央（JRA）の Premium だけ | 同上 + VenueAccess=`jra` |
| **Premium 南関版** | ¥2,980/月 | 同上 | 南関の Premium だけ | 同上 + VenueAccess=`nankan` |
| Premium 年払い | ¥49,800/年（Light 会員 ¥44,820）| 銀行振込（`/pricing/` 下部の折りたたみ・目立たせない）| 両会場 | 従来どおり |
| Premium 買い切り | ¥78,000 | 銀行振込（同上）| 両会場・期限なし | 従来どおり |
| Light | ¥4,980/30 日 | 銀行振込 | 従来どおり | **新規募集停止**。有料 Light 会員（tier 1）の更新・再開にだけ表示 |
| ~~Premium 月払い（30 日 ¥18,000）~~ | — | — | — | **販売終了**（告知なし）。振込報告が来た場合は受理して管理者へ警告 |

- 金額の正本は **Stripe の Price**（コードは `src/lib/billing/stripePlans.js`）。Live の Price を編集しない（既存契約の価格が変わる）。変えるときは新しい Price を作る。
- **退会（2026-10-07 MK 確定・2026-10-02 の期間末解約を置き換え）**: Stripe 月額会員の退会は**即時退会**。退会確定の時点で有料権限を即時停止し、
  現在の利用期限が未来でも**残り期間は利用できない**。**期間末解約・予約停止・次回更新から停止の選択肢、解約取消は提供しない**。再利用は**新規契約**。
  **最低利用期間なし・日割り返金なし**。入口はマイページ「アカウント管理」の「退会する」→ **確認画面 → 退会確定**の 2 段階
  （確認画面で「退会すると、現在の利用期限を待たずにすぐ利用できなくなります」「残り期間の利用を希望する場合は退会せずそのまま利用してください」を表示）。
  二重退会防止・本人の契約だけ操作可能。Stripe 購読の即時解約・Customers の退会状態・サイト権限は単一の状態遷移（`stripeWithdrawal.js`）。
  Stripe Customer Portal の解約機能は使わない（無効）。カード変更・請求書閲覧はポータルを継続利用。**プラン変更は退会とは別機能**。
- 有効期限の根拠は**支払い済みの請求書だけ**: 有効中 = 支払い済み期間末 + 猶予 2 日（毎月の請求成功で延びる）／会員の退会以外の終了（決済失敗の再試行切れ・管理者の解約）後 = 支払い済み期間末まで（翌暦日）／**会員の退会 = 即時（期限を前日へ縮め退会フラグ）**。決済失敗では延びない。
- **表示方針（2026-10-02 MK 確定・2026-10-07 退会条件を即時退会へ更新）**: 上の退会条件は `/refund/`・`/terms/`・`/legal/` に正確に、FAQ に通常の説明として書く。
  `/pricing/`（カード・見出し・強調枠）と Stripe Checkout の追加文言（custom_text）では強調しない。`/pricing/` の主役は商品内容・価格・中央／南関／Premium の価値。Stripe 標準の必要表示は消さない。
- 退会の入口は 2026-10-15 からマイページだけ・退会は月額だけ（上の「退会」節。銀行振込には退会が無い）。メールアドレスだけの `process-withdrawal` は廃止（410）。
- **CTA（Light 新規募集停止・2026-10-02 MK 確定）**: 未ログイン・無料には Light の新規 CTA を出さず、中央版・南関版・Premium へ。既存の**有料** Light 会員の更新・再開は維持（/pricing/ の tier 1 だけ）。永久無料・無償 Light の権利は変えず購入導線と分離。Premium 会員には同じプランの購入 CTA を出さず三連複へ。Light 新規・Premium 月払いの銀行振込はサーバー側で 409（fail closed）。旧 /light-campaign/ は /pricing/ へ 301。詳細 `decisions.md` 2026-10-02 追記 6。
- **メール（2026-10-02 MK 確定）**: 新規・無料向けに Light を募集しない（該当 campaign は送信計画を作らない・文面は凍結）。再開時は新料金で書き直し version を上げる。有料 Light 会員へは同額 Premium ¥4,980 への変更を主に案内し Light の継続を勧めない。会場限定 Premium に三連複を売らない。Stripe live 決済が無効な間は Stripe 月額を案内するメールを送らない。詳細 `decisions.md` 2026-10-02 追記 8。
- **商品方針**: 短期解約をペナルティで抑えない。継続の理由は Premium に「履歴・継続利用で価値が蓄積する機能」を寄せて作る。**具体的な新機能は未決定（先行実装しない）**。
- 三連複買い切りの購入資格・Premium Plus は**両会場の Premium だけ**（会場版は対象外）。
- カード変更・請求書閲覧・プラン変更（会場版 ⇄ Premium）は Stripe のカスタマーポータル（マイページ「アカウント管理」）。**解約はポータルでは行わない**（ポータル設定で無効）。
- Stripe 会員には期限前・失効後リマインド（Premium 月払い）を送らない（自動更新のため）。
- 実装・運用手順の正本: `astro-site/docs/STRIPE_BILLING.md`。
- **販売開始の条件（2026-10-02 MK 確定）**: live の決済受付が可能（charges_enabled かつ card_payments=active）なこと**だけ**。Stripe の審査完了・Payout 有効化は待たない。
- **返金**: 決済完了後の返金は行わない（14 日返金保証は 2026-10-02 廃止）。例外は法令上の義務・当方の誤請求・当方の責めによる不提供のみ。


## ポイント（2026-12-02 MK 決定）

正本は [docs/POINTS_V2.md](./POINTS_V2.md)。1pt＝1円分の KEIBA OWNER 購入割引（買い切り）・無料/有料とも獲得・有効期限 365 日（期限の近い順に使う）・
ログインポイント（朝・昼・夜 各 10pt・3 回で +10・7 日連続 +100・30 日連続 +500・有料の毎月継続 1,000pt）・キャンペーン（管理画面）・
マイページの表示と「KEIBA OWNER で使う」。KI も同じ規則で台帳は独立。KO の割引コードの受け口（§7）だけ共通。
ポイントは閲覧権限・会員の判定に使わない。検証: `npm run test:points`（`check:safety`）。

## 事業サイト analytics.tirol.link（2026-10-02 MK 確定 / Stripe 登録用）

**data.tirol.link と同じ位置づけ・構成の一般的な事業者サイト（TIROL DATA LABO）**。正本は repo `apol0510/analytics-tirol-link` の `docs/SPEC.md`。

- 公開ページに競馬固有の語（競馬・KEIBA・JRA・南関・競馬場名・中央版／南関版・予想・料金表 等）を使わない（同 repo の tests が検査）
- 特商法は一般事業表現（価格は「各商品・サービスの詳細ページに表示する価格」）。返金・キャンセルは本 spec の確定仕様（14 日返金なし）
- 連絡先 analytics@tirol.link。analytics.keiba.link（サービス画面）とは役割を分離する
- Stripe 登録 URL の data.tirol.link → analytics.tirol.link 差し替えは公開確認後（MK）

# AK の商品・価格の事業境界（2026-09-28 MK 確定 / **AK と KI を混同しない**）

> 根拠・経緯は `decisions.md` 2026-09-28。**価格・販売条件はこの節では変えない**（既存の確定料金・販売条件がそのまま正本）。

| 項目 | AK（analytics-keiba）| KI（keiba-intelligence）|
|---|---|---|
| 商品構造 | **Light → Premium の既存構造を維持**（廃止しない）| 独立運用。AK の構造に拘束されない |
| 低価格・Stripe 月額を中心とする商品設計 | **全面転換しない** | **検証はこちらの役割** |
| いま AK でやること | 月払い更新導線・決済摩擦・Light→Premium 案内不足・転換履歴を計測できない問題の**是正と実測** | — |
| 価格変更・値下げ | **確定事項ではない**（行う場合は根拠・影響・具体案を示し MK が別途確定）| KI 側で判断 |

- KI の検証結果を AK へ**自動で持ち込まない**。AK へ取り込むときは AK の実測を根拠に AK 側で確定する（2026-05-23 の独立運用方針と同じ）。
- 是正作業は、価格・商品内容・会員権利・販売条件を変えない範囲で行う（案内・導線・計測・決済の手間の改善）。

## Light 会員の Premium アップグレード導線と転換履歴（2026-09-28 MK 確定）

| 項目 | 仕様 |
|---|---|
| 正規導線 | **`/pricing/`**。Light ページ（`/light-predictions/`・`/light-predictions-jra/`）の CTA「⬆️ Premiumにアップグレード」は `/pricing/` を指す |
| Light 会員の年払い価格 | **乗り換え特典 ¥44,820 に統一**（申込は `/pricing/` の `Premium Annual - Campaign`）。`/premium-upgrade/` の年払いも ¥44,820 表示で `/pricing/` へ案内 |
| 既存商品 | 廃止しない（Premium 30 日 ¥18,000・買い切り ¥78,000 などはそのまま）。目的は「Light 会員のアップグレード CTA で異なる価格を見せない」こと |
| 転換履歴 | Customers の正本に残す（Redis にしない）。`PremiumConvertedFrom`（1 行テキスト・例 `Light/Monthly`、期限切れなら `（期限切れ）`）/ `PremiumConvertedAt`（日時・PaidAt と同形式）|
| 書く条件 | 入金確認で 昇格前 Light → 昇格後 Premium、かつ `PremiumConvertedAt` が空のときだけ（最初の転換だけ・再実行や再購入で上書きしない）|
| 書き方 | `confirm-bank-payment` の昇格 PATCH 成功**後**に 2 項目だけの別 PATCH（best effort。失敗しても昇格は巻き戻さない）。単一源 `src/lib/payments/premiumConversion.js` |
| 集計 | Airtable で `PremiumConvertedAt` が入っているレコードを期間で数える（`PremiumConvertedFrom` に「Light」を含む＝Light→Premium）|

## Light 月払い会員の更新・乗り換え導線（2026-09-29 MK 確定 / 新しい販売条件）

| 状態 | /pricing/ で実行できる選択肢 | Premium 年額 |
|---|---|---|
| 有効な有料 Light 会員 | ① **Light を継続**（Light カード ¥4,980/30日）② Premium 年額へアップグレード | **¥44,820**（乗り換え特典）|
| 失効後 30 日以内の有料 Light 会員（期限日 D 当日〜 D+30 日の終わり・JST）| ① **Light を再開** ② Premium 年額へアップグレード | **¥44,820**（乗り換え特典）|
| 失効後 31 日以降 | 通常条件（全プランを通常価格で表示）| ¥49,800 |
| 無料付与だけの Light・支払い実績の無い Light | 通常条件（会員向け価格なし）| ¥49,800 |

- 「有料 Light 会員」＝ プランが Light（旧 Standard 含む）で **`PaidAt` がある**（実際に支払った）。無料付与（grant）では資格にならない。**無期限特典にはしない**。
- 価格資格の単一源は `src/lib/pricing/pricingEligibility.js`（`resolvePaidPricingTierFromFields` / `isWithinLightSwitchGrace` / `LIGHT_SWITCH_GRACE_DAYS = 30`）。
  **`/pricing/` の表示（tier）と申込時のサーバー判定（`checkMemberOnlyPricing`）は同じ関数・同じ境界**。
- 失効後の会員は無料ログインになるため、`auth-user` の無料ログイン応答に `pricingTier` を載せる。
  **契約終了を既に伝える場合（`previousPlanEnded`）だけ計算し、それ以外は常に 0**（無料ログインは本人確認なしのため新たな情報を出さない）。
- `/pricing/` は Light 会員（tier 1）に**無料カードだけ隠し、Light カードは出す**（旧仕様では Light カードも隠していて更新できなかった）。
- メールのリンクは **`/login/?next=/pricing/`**（未ログインだと会員向け価格が出ないため）。戻り先は許可リストの完全一致だけ（`src/lib/auth/loginNext.js`・オープンリダイレクトにしない）。
- 料金・既存商品（Light ¥4,980・Premium 年額 ¥49,800・30 日 ¥18,000・買い切り ¥78,000 等）は変えない。

## Premium 月払い 期限前・失効後リマインド（2026-09-29 MK 確定 / ①）

Light 月払いのリマインド（下の節）と**同じ考え方・同じ送信の流れ**を Premium 月払いへ適用する。

| 項目 | 内容 |
|---|---|
| 対象 | プランが Premium・PlanType が Monthly・**PaidAt あり**（実際に支払った人だけ）。test / pending / 停止・強制ログアウト・退会申請・配信停止・メール不正は除外 |
| 時期 | 期限の 1〜7 日前（PRE）と失効後 3〜30 日（POST）。周期（有効期限）× 段ごとに 1 回 |
| 送らない | 更新・再開（有効期限が延びた）・年払い等への切替（PlanType が変わった）・Premium 以外への変更の後（送信直前に読み直して判定）／ provider suppression・EmailBlacklist・配信停止・横断 24 時間上限 |
| 本文 | /pricing/ の **Premium 月払い ¥18,000／30日** と銀行振込の事実だけ。割引・特典は書かない。ボタンは `/login/?next=/pricing/` |
| 二重送信・冪等 | DeliveryKey（`premium-renewal:v1`・会員×周期×段）＋ Redis 予約 `ak:premium-renewal:v1:claim:*`（SET NX・結果不明なら送らない・送信失敗は予約を外して翌日再試行）|
| 実行 | `cron-premium-renewal-reminder`（毎日 JST 10:05）。env `PREMIUM_RENEWAL_REMINDER_MODE`（off / dry-run / live・**Light とは別**）|
| 計測 | 会員×周期で **期限内更新 / 失効後の復帰 / 失効 / 結論前**。更新率・復帰率（分母は結論が出た周期）。scheduled-checks `premium-renewal-first-send-2026`・`premium-renewal-outcomes-2026` が自動記録 |

- 判定の正本: `src/lib/marketing/premiumRenewal/`（policy / email / runner / report）。送信の流れは Light と共通の `runRenewalReminder`（`lightRenewalRunner.js`）。
- 料金・権利・販売条件は変えない。Customers へは書かない（書くのは CampaignDeliveries と Redis の予約だけ）。
- テスト: `premiumRenewal.test.mjs`（`test:premium-renewal` → `check:safety`）。

## Premium 年払い（銀行振込）期限前リマインド（2026-10-21 MK 決定）

銀行振込の年払い会員へ、有効期限の前に更新の方法を案内する（/pricing/ の FAQ「銀行振込の年払いは、有効期限が近づきましたらメールでお知らせいたします」の実装）。送信の流れは月払いと同じ `runRenewalReminder`。

| 項目 | 内容 |
|---|---|
| 対象 | プラン Premium・PlanType Annual・**PaymentMethod = Bank Transfer**・PaidAt あり。PayPal の年額定期課金・Stripe（自動更新）・PaymentMethod が空 / 不明は送らない（fail closed）。Premium 年払い・買い切りの振込報告が入金確認待ち（RequestedPlan / RequestedPlanType あり・PaymentConfirmed なし）・test / pending / 停止・強制ログアウト・退会申請・配信停止・メール不正も除外 |
| 時期 | **期限の 1〜7 日前（PRE）だけ**。月払いと同じ窓（年払い専用の日数は定めが無いため月払いに合わせた）。失効後は送らない。周期（有効期限）ごとに 1 回 |
| 送らない | 更新（有効期限が変わった）・申込済み・PayPal 年額 / 他プランへの変更の後（送信直前に読み直して判定）／ provider suppression・EmailBlacklist・配信停止・横断 24 時間上限 |
| 本文 | /pricing/ の **Premium 年払い ¥49,800／年・中央＋南関**、「銀行振込で申し込む」から再度お振込みで延長、銀行振込の手順（①お振込み → ②報告フォーム → ③入金確認後ご利用開始）だけ。割引・特典・月額・カード（PayPal）は書かない。ボタンは `/login/?next=/pricing/` |
| 二重送信・冪等 | DeliveryKey（`premium-annual-renewal:v1`・会員×周期×段）＋ Redis 予約 `ak:premium-annual-renewal:v1:claim:*`（月払いと同じ。結果不明なら送らない・送信失敗は予約を外して翌日再試行）|
| 実行 | `cron-premium-annual-renewal-reminder`（毎日 JST 10:10）。env `PREMIUM_ANNUAL_RENEWAL_REMINDER_MODE`（off / dry-run / live・**月払いの env とは別**・既定 off）。月額の申込経路のゲートは通さない（案内するのは常に受付中の銀行振込の年払い）|

- 判定の正本: `src/lib/marketing/premiumAnnualRenewal/`（policy / email / runner）。料金・権利・販売条件は変えない。顧客レコードへは書かない。
- テスト: `premiumAnnualRenewal.test.mjs`（`test:premium-annual-renewal` → `check:safety`）。
- 成果（更新率・復帰率）: `premiumAnnualRenewalReport.js`（判定は月払いの `premiumRenewalReport.js` と共通・会員×周期・率の分母は結論が出た周期）。管理 API `admin-premium-renewal` の `{action:'annualReport'}`（読み取り専用）と、定期確認 `premium-annual-renewal-outcomes-2027`（kind `airtable-premium-annual-renewal-outcomes`・2027-07-01〜12-31）で記録する。
- ⚠️ 銀行振込の承認は有効期限を**入金確認日 + 1 年**にする（`bankPaymentFlow.computeExpiration`・残り日数は足さない）。期限前に振り込むと残りの日数は引き継がれない（既存の仕様・本リマインドでは変えない）。

## Light 月払い 期限前・失効後リマインド（2026-09-29 MK 確定 / 1-B）

| 項目 | 仕様 |
|---|---|
| 対象 | **実際に Light 月払いを支払った人だけ**: プラン Light（旧 Standard 含む）かつ PlanType=Monthly かつ **PaidAt あり**。無料付与だけの人・Status test/pending/suspended/inactive/banned/disabled・ForceLogout・退会申請・配信停止・`PremiumConvertedAt` あり・メール不正は対象外。2026-09-29 実測 **9 名**（有効 4・失効 30 日以内 3・30 日超 2）|
| 送る時期（JST 暦日）| **期限前**: 有効期限の 1〜7 日前 / **失効後**: 有効期限の 3〜30 日後。周期（＝有効期限の日付）× 段ごとに 1 回。窓の外は送らない |
| 本文の導線（2 つに分ける）| ① Light をそのまま続ける（期限前）/ Light を再開する（失効後）② Premium 年額 **¥44,820**（Light 会員の乗り換え特典・通常 ¥49,800）。どちらも `https://analytics.keiba.link/login/?next=/pricing/`。失効後の通には特典の最終日（有効期限 + 30 日）と翌日から通常価格であることを書く |
| 二重送信防止・冪等性 | 会員 × 周期 × 段で 1 つの DeliveryKey。送る前に Redis で予約（SET NX）。予約の結果が分からなければ送らない。配信行（CampaignDeliveries・CampaignType `light-renewal:v1`・EmailType campaign・StepNumber 1=期限前/2=失効後）が sent なら送らない。送信失敗時は配信行を failed にして予約を外す（翌日再試行）|
| 更新・乗り換え後の停止 | 送信直前に Customers を読み直し、有効期限が変わった（更新）・Premium に変わった・`PremiumConvertedAt` がある・対象外になった場合は送らない |
| 配信停止・バウンス・suppression | 送信直前に `verifyBeforeSend`（provider suppression・EmailBlacklist（HARD/SOFT）・配信停止・停止アカウント・キャンペーン横断 24 時間）。provider suppression を読めなければ 1 通も送らない。配信停止リンクと List-Unsubscribe を必ず付ける |
| 実行 | `cron-light-renewal-reminder`（毎日 JST 10:00）。ゲート `LIGHT_RENEWAL_REMINDER_MODE` = 未設定/off（何もしない）・dry-run（件数だけ）・live。1 回 20 通まで。既存の自動化（cron-marketing-automation・cron-expiry-check）のゲートは使わない |
| 計測 | 会員 × 周期を 1 件。更新（有効期限が周期より後で Light のまま）/ 乗り換え（`PremiumConvertedAt` が最初の送信以降）/ 失効（失効後 30 日を過ぎた）/ 結論前。**Light 更新率・Light→Premium 転換率**＝ 各件数 ÷ 結論が出た件数。`admin-light-renewal`（action `report`）と scheduled-checks `light-renewal-outcomes-2026`（2026-11-05〜12-31・Issue に記録）|
| 単一源 | `src/lib/marketing/lightRenewal/`（policy / email / runner / report）|

## 是正の完成条件（AK）

| # | 問題 | 是正して実測すること |
|---|---|---|
| 1 | 月払い更新導線 | 期限前・失効後の案内が月払い会員へ届き、更新率（期限到来に対する再入金）を数えられる |
| 2 | 決済摩擦 | 申込開始 → 申込成功 → 入金確認を段ごとに数え、どこで止まるかを特定できる |
| 3 | Light→Premium 案内不足 | 有料 Light 会員に Premium の案内が届き、案内文がプラン名・閲覧範囲の実態と一致している |
| 4 | 転換履歴を計測できない | 昇格時に元プランが残り、Light→Premium の転換数を後から数えられる |

---

# 元々の会員への定期配信 — A を SendGrid Marketing Campaigns で実現する（2026-09-27 MK 確定）

> 「AK = 判断 / SendGrid = 配送」を維持する。**誰に送るかは AK が決め、送るのは SendGrid。**
> 根拠の実測は `docs/progress.md` の 📬 ブロック（#607 本番監査）。

## 確定した方針

| # | 方針 |
|---|---|
| 1 | **A「元々の会員への定期配信」を SendGrid Marketing Campaigns 上で実現する**（旧 AK 自作配送を強化しない）|
| 2 | **現役の Premium / Light は、無料→有料向けの週次メールから当面除外する**（送信不可の意味ではない。有料会員向けは別途）|
| 3 | **最初の実装は配信停止の橋渡し**（AK ⇄ SendGrid unsubscribe group `AK Marketing`）。正本 `astro-site/docs/UNSUBSCRIBE.md` §8 |
| 4 | unsubscribe group は**既存の `AK Marketing`（id 34108）を使う**。新規作成しない。id だけで信用せず、名前との一致を確かめてから使う |
| 5 | DRM 新規登録育成（`free-signup-onboarding`・全 6 通）の**受信中は週次から一時除外**する。判定は既存の単一源 `sequenceProgress` / `campaignSequence`。**受信歴だけで永久除外しない**（完了・停止で終わった人は次の週次から再評価）|
| 6 | 週次の宛先に複数 list（`ak-drm-engaged` と元々の会員の list）を入れる場合、**SendGrid が同一アドレスを 1 通にまとめることを未検証の安全仕様にしない**。本番有効化の完成条件に canary 実測を入れる（下）|

## 配信停止の単一源

- **AK が正本**（Customers `UnsubscribedAnalyticsKeiba` / `EmailBlacklist` / 配信基盤の停止リスト）。
- SendGrid の group suppression（`AK Marketing`）は**送信時の最後の砦**。
- SendGrid → AK は `asm_group_id` が AK Marketing のイベントだけ。KI・テスト・不明 group は AK を変えない（Customers・見込み客とも）。
- 再開は **再開の時刻 ＞ AK の停止時刻** のときだけ。時刻が無い・読めない・同時刻以前は解除しない。同時刻は停止を優先。
- AK → SendGrid は global unsubscribe ではなく **AK Marketing の group suppression** へ加える。
- 利用者が AK 側で**明示的に再開**したら（Customers が RECORDED / ALREADY）、**AK Marketing の group suppression からだけ**外す
  （34108 で停止中のときだけ。global・KI・テストは外さない。失敗しても AK 側は巻き戻さない）。

## Phase 2: 週次へ元々の会員を足す仕組み（2026-09-28 確定・実装）

| 項目 | 仕様 |
|---|---|
| 宛先 | 枠（水・土 19:00 JST）ごとの日付付き list `ak-native-weekly-YYYY-MM-DD`。週次 Single Send の `list_ids` に `ak-drm-engaged` と並べる |
| 対象 | 元々の会員 ∧ 基本的に送信可能 ∧ 現役 Premium/Light でない ∧ DRM 育成の受信中でない ∧ **これから育成が始まる新規登録でない**（自動開始の窓 14 日）∧ **`ak-drm-engaged` に居ない** |
| 判定の単一源 | `nativeWeeklyAudience` / `audienceSegments.resolveBaseExclusion` / `customerMarketingAudience` / `sequenceProgress` / `importCohort` / `sendgridContinuation.CONTINUATION_STATES` |
| 手順 | 枠の 12 時間前から: 判定 → list 作成 → upsert → **job completed かつ list 人数 = AK の判定人数** で ready → ready の枠だけ宛先へ足す |
| fail closed | 判定材料（停止リスト・進行・反応済み）が 1 つでも読めない／upsert 失敗／枠の 2 時間前までに ready でない → **native を足さずに**予約（`ak-drm-engaged` の週次は止めない）|
| 冪等 | 状態は Redis `ak:native-weekly:v1:`（件数・id・digest だけ）。同名 list が状態なしで残っていれば作り直す。Single Send は名前で 1 枠 1 通 |
| 片付け | 7 日より前の native list を削除（**contact は消さない**。予約中・下書きが参照する list は残す）|
| gate | `SENDGRID_WEEKLY_NATIVE_ENABLED=true`（既定は閉＝従来の週次と同じ）＋ 既存の `SENDGRID_WEEKLY_ENABLED=true` |
| 実行 | `cron-sendgrid-weekly` を**毎時 5 分**へ（1 枠 1 通は名前で担保）|
| 監視 | 管理画面「メール配信」タブの週次カード（AK の判定人数 / list 人数 / 一致 / 除外内訳）|
| rollback | `SENDGRID_WEEKLY_NATIVE_ENABLED` を外して redeploy（次の枠から native を足さない）。予約済みの Single Send は SendGrid で unschedule |

⚠️ `ak-drm-engaged` の人は native list へ入れないので、**SendGrid の重複排除に頼らない**。
下の canary は、それでも同じアドレスが両方の list に入ったときの**二次の安全**を実測するもの。

## 本番有効化の完成条件（週次を元々の会員へ開ける前）

1. 配信停止の橋渡しが両方向で本番確認できている（Event Webhook で `group_unsubscribe` / `group_resubscribe` を受け取れる設定を含む）
2. 週次の宛先人数が AK の判定人数と一致する（現役有料会員・受信中・基本除外が外れている）
3. **同一の運営確認用アドレスを `ak-drm-engaged` と元々の会員の list の両方へ入れた canary で、
   1 Single Send → delivered 1 件だけ**を実測する（canary 実送信は高リスク境界。承認のうえで行う）
4. 月間通数が契約枠に収まることを契約画面で確認する（Advanced 20K の送信枠は未確認）

---

# 無料導線のページ役割と現在のファネル（2026-09-27 MK 確定 / **売上・GA4・CTA・DRM の分析はこの定義を使う**）

> ⚠️ **過去のページ役割と現在の役割を混同しない。** 2026-08-20 以前は `/free-prediction/` が
> 無料予想として機能していたが、それは**過去の役割**である。現在の無料予想本体は `/free/` である。

## ページの役割（単一の定義）

| ページ | 現在の役割 | 主目的 | 置く CTA |
|---|---|---|---|
| **`/free/{jra,nankan}`** | **無料予想の本体**。新規ユーザー向けの無料予想プロダクト | **無料会員獲得の主入口**。①無料で予想価値を体験 ②答えをすぐ確認 ③必要なら詳しい分析 ④続けたい人を無料登録へ ⑤無料会員として継続接触→有料転換 | 無料登録（`/free-signup/`）。ただし**主役にしない**（価値体験 → 必要なら詳細分析 → 無料登録の順。詳細分析は登録前の必須工程ではない）|
| **`/free-prediction/{jra,nankan}`** | **有料版プレビュー** | **有料転換**。有料版で何が得られるか・無料との差・有料商品の価値を見せる | 有料（`/pricing/`）。**無料登録 CTA を強く足して有料 CTA と競合させない** |

- 無料登録 CTA・無料会員特典の説明・無料登録率を改善するときは、原則 **`/free/`** を見る。
- **`/free-prediction/` → 無料登録 を主要ファネルとして扱わない。**

## 現在の基本ファネル

```
外部流入 / 検索 / メール 等
  ↓
/free/（無料予想を体験）
  ↓
無料会員登録（/free-signup/）
  ↓
無料会員として継続利用・DRM（free-signup-onboarding ほか）
  ↓
有料商品を検討
  ↓
/free-prediction/ 等で有料版の価値を確認（/results-showcase/ /pricing/）
  ↓
Premium / Light 等への有料転換（申込開始 → 申込成功 → 入金確認）
  ↓
対象者は次段の商品へ（三連複 等）
```

## 売上・無料登録の減少を分析するときの作法

現在のファネルの段ごとに数える。**旧ページ構造との単純な時系列相関だけで原因を断定しない。**

`/free/` への流入数 → `/free/` の閲覧 → `/free/` → `/free-signup/` → 登録完了 → 登録後の継続利用 →
DRM 接触 → pricing / 有料版プレビュー到達 → application（申込）→ purchase（入金確認）

> 2026-08-20 に `/free-prediction/` から無料登録の入口が消えた時期と、その後の登録減少が重なっても、
> 「現在も `/free-prediction/` に無料登録の入口が必要」という結論にはしない。
> **当時の旧無料予想導線では影響した可能性はあるが、現在の正規の無料獲得入口は `/free/`** である。

検証: `src/lib/freeViewpoints/freeFunnelRoles.guard.test.mjs`（route と CTA の期待値）。

---

# 南関「日付 × 競馬場 × 予想・結果」恒久ページ（2026-09-28）

> 目的: 検索資産の積み上げ（新規検索流入の母数を増やす）。根拠は `progress.md` 🔎 新規検索流入（SEO）監査。

| 項目 | 仕様 |
|---|---|
| URL | `/free-prediction/nankan/YYYY-MM-DD/`（JRA の `/free-prediction/jra/YYYY-MM-DD/` と対称）／一覧 `/free-prediction/nankan/archive/` |
| 対象日 | 予想（`src/data/predictions/YYYY-MM-DD-*.json`）か結果（`archiveResults.json`）のどちらかがある日すべて。**一度出した日付は消さない（恒久 URL）** |
| 生成 | ビルド時の静的生成（`prerender = true`）。取込コミット → ビルドで翌日分が自動で増える |
| 公開範囲 | **既存の無料公開と同じ範囲だけ**: 印（◎○▲△・馬番・馬名）= `/free/` の公開 DTO（`freePublicView.js`）／着順 1〜3 着・各レースの的中 ✅✗・メインレースの買い目（抑えは伏せる）= `/results-showcase/` と同じ `buildShowcaseDay()` |
| 出さない | AI総合指数（raw も raw−1 も）・pt・役割名・特徴量・メイン以外の買い目・抑え |
| 単一源 | `src/lib/nankanDateArchive.js`（予想ロジック・抑え/不要馬判定・買い目生成を import しない）|
| SEO | canonical は自己 URL（末尾スラッシュ）・noindex なし・sitemap 掲載・パンくず（BreadcrumbList）・前後日リンク |
| 旧 URL | 旧 `/free-prediction/archive/` は一覧へ 301。旧形式 `/free-prediction/YYYY/MM/DD/` は 404（旧テンプレートは表示ルールに合わないため復活させない）|

検証: `npm run test:seo`（`check:safety` に組込）。料金・権利・販売条件には影響しない。

### 中央（JRA）も同じ水準（2026-09-28 追加確定）

南関だけに結果・導線を付け、中央を置き去りにした（中央の一覧はどこからも直接リンクされず、日付ページに結果も無かった）のを是正した。
**日付別恒久ページは中央・南関で同じ水準を保つ**（`categoryParity.test.mjs` で固定。片方だけ直すと落ちる）:
- 日付ページ: 静的生成・「AI予想と結果」の title / h1・結果（着順・的中・メインの買い目）・パンくず・前後日・一覧リンク
- 一覧: 各日付の的中数・sitemap 掲載
- 一覧への直接リンク: 有料版プレビュー（`/free-prediction/{cat}/`）・的中実績（`/archive/{cat}/`）・昨日の買い目（`/results-showcase/{cat}/`）
- 結果の組み立ては共通の単一源 `src/lib/dayResultsView.js`（表示は `DayResultsSummary.astro`）
- 中央の日付ページの予想部分（タブ構造・表示ルール）は `FREE_JRA_RULES.md` のまま変えない

---

# 有料化ファネルを GA4 で確認できる状態にする（2026-09-18 MK 確定）

既存 GA4（測定 ID は `src/layouts/BaseLayout.astro` が唯一持つ。**変更・新規作成しない**）で、

```
流入 → /free/（無料予想）→ /free-signup/（無料登録）→ …… → /free-prediction/（有料版プレビュー）・/results-showcase/ → /pricing/ → 申込開始 → 申込成功
```

（2026-09-27 訂正: 「無料予想」段は `/free/` だけを指す。`/free-prediction/` は有料版プレビューの段として別に数える。
ページの役割は本書冒頭「無料導線のページ役割と現在のファネル」が正本。）

の**各段と離脱**を運用確認できるようにする。目的はアクセス数を見ることではなく、
**どの段で離脱し、どこから有料転換につながっているか**を見ることである。

| 段 | 見るもの |
|---|---|
| 無料予想（`/free/`）/ 無料登録（`/free-signup/`）/ 有料版プレビュー（`/free-prediction/`）/ results-showcase / pricing 到達 | `page_view`（URL で判別できるのでイベントを増やさない）|
| 申込開始 | `application_start`（モーダルが開いた）|
| 申込成功 | `application_submitted`（**サーバーが受理を返した後だけ**）|

**確定した制約**

1. ボタンのクリックを申込成功にしない。
2. `application_submitted` は**入金確認（課金確定）ではない**。入金確認は Airtable の
   手作業でブラウザに届かない。だから GA4 の `purchase` は使わない。
3. GA4 へ**個人情報を送らない**。送るのは閉じた語彙 `plan` / `plan_type` だけ。
4. 計測コードを**ページへ書き足さない**（申込導線は 13 ページにコピペで散在しており、
   ページに書くと必ず直し漏れる）。既存関数を 1 か所で包む。
5. 予想ロジック・予想データ・会員権限・決済ロジックは変更しない。

詳細仕様・GA4 管理画面側の作業・確認手順・rollback は
[`astro-site/docs/GA4_CONVERSION_FUNNEL.md`](../astro-site/docs/GA4_CONVERSION_FUNNEL.md)。

---

# `/pricing/` は主要スマホ幅で横スクロールしない（2026-09-27）

`/pricing/` は 320 / 360 / 390px で横スクロールしないこと。未ログイン・プラン出し分け（`data-plan-tier` の各状態）・
銀行振込モーダル表示中のいずれでも満たす。

- プランボタン（`.plan-button`）は `width: 100%` なので **`box-sizing: border-box` を必ず持つ**。
  `<a>` で作ったボタン（無料プランの「無料会員登録」）は既定が content-box のため、これが無いと余白・枠の分だけ
  カードからはみ出す（2026-09-27 に本番で 401px まで広がった）。
- 検証: `astro-site/src/lib/pricing/pricingMobileWidth.guard.test.mjs`（`test:pricing-tiers` / `check:safety` に含まれる）。

---

# マーケティングの頭脳は AK / 大量配送は SendGrid（2026-09-18 MK 確定 / **最上位方針**）

**事業目的は「自前のメール配送基盤を完成させること」ではない。**

> **顧客・prospect の行動を把握し、適切な CTA とメールマーケティングを行い、
> 有料転換・継続売上につなげること。**

したがって **大量メール配送は自作しない**。原則として
**SendGrid Marketing Campaigns をメール配送・Automation の専門基盤として利用する**。
AK 自作の cron / queue / rotation を**主配信エンジンとして完成させ続ける方針は終了**する。

責務境界の正本は [`MARKETING_PLATFORM.md`](./MARKETING_PLATFORM.md)、
移行手順・停止境界・rollback は [`SENDGRID_MC_MIGRATION.md`](./SENDGRID_MC_MIGRATION.md)。

## 現行の構成（**これが一意の現行仕様**）

| 主体 | 役割 | 状態 |
|---|---|---|
| **AK** | マーケティングの**頭脳**（顧客・prospect・会員状態・購入・行動・CTA 段階・DRM 段階・除外状態・次の訴求・誰を SendGrid へ渡すか）| 現行・強化 |
| **SendGrid Marketing Campaigns** | **配送装置**（Contacts / List / Segment / Automation / 一斉 / drip / 配送反応）| 現行（移行中）|
| **`/admin/premium-plus-eligibility/`** | AK のマーケティング運用画面 | **維持・強化**（今回は大改修しない・URL も変えない）|
| **KMA**（`keiba-marketing-automation`）| 過去実績・照合・rollback 材料の保管 | **凍結 → 移行確認後に廃止候補**（新規機能追加 禁止 / 削除も禁止）|
| **KI** | 将来は**自分で** SendGrid MC を使う | 今回は**調査・方針整理のみ**（コード変更しない）|
| **旧 AK 自作配送** | 既送信判定・二重送信防止・突合・rollback・過去実績 | **削除禁止**・新規強化なし |

- **`AK → KMA → SendGrid` という中間層を育てない。** AK は SendGrid を直接使う
- **SendGrid へ事業ロジックを移さない。** 会員状態・購入状態・CTA 段階・DRM 判断の正本は事業 repo 側
- **取引メールは対象外**（決済確認・認証・サポート・期限通知は従来どおり AK が送る）。
  本方針が扱うのは `EmailType='campaign'` のマーケティング配信だけ

## 15,000 件の選別（AK の最優先施策）

```text
約15,000件 → 1日1通 → 最大10通 → 反応を見る
          → 10通送っても無反応なら除外 → 反応を残す → 継続DRM
```

- **原則 1 日 1 通 × 最大 10 通**（「数週間・数か月かけて 10 通」にしない）
- unsubscribe / hard bounce / spam complaint / 永久除外 / 購入済みで不要になった訴求 /
  その他 安全上送るべきでない状態は、**途中でも即除外**
- 選別後に残った見込み客（仮に約 5,000 件）へは **週 2 回程度の一斉メルマガ**を基本運用候補とする
  （約 月 8 回・月 40,000 通。頻度は将来データで調整可）
- 元 15,509 件・prospect 移行件数・既送信 step は**推測しない**。既存データから read-only で突合する

### 最重要：再送禁止

**既存の prospect を全員 step1 から開始しない。**
現行の `DeliveryKey` / prospect の `delivered` / sequence 進行を正本として、
受信者ごとに「**次に送るべき通し番号 1〜10**」を確定する。

| 通し番号 | campaignId | step |
|---|---|---|
| 1〜3 | `campaign-discount-free` | 1〜3 |
| 4〜10 | `campaign-prospect-phase2` | 1〜7 |

- 次の番号は **`highestSent + 1`**（受け取った通数では数えない）
- **穴は埋めない**（1 と 3 が届いていれば次は 4。2 を送り直さない）
- **台帳を引けなければ送らない**（「読めない」を「未送信」と読み替えない）
- SendGrid 側は **Single Sends 27 通**で配る（**開始番号ごとに list を分ける**：
  start-1 = 01〜10 / start-2 = 02〜10 / start-3 = 03〜10）。
  **Automation は使わない**（公開 API に作成経路が無く、API で作った Design も画面に出ない。
  2026-09-18 実画面で確認。目的は自動配信であって Automation 機能ではない）
- 文面・`version`・step 定義を **1 バイトも変えない**（変えると鍵が変わり再送になる）
- **メールアドレス / PII を docs・ログ・repo へ出さない**

単一源: `sendgridMessagePlan.js` / `sendgridNextMessage.js` / `sendgridMigrationScan.js` /
`sendgridContactExport.js` / `sendgridAutomationPlan.js` / `sendgridContentExport.js` /
`sendgridCutover.js` / `sendgridPlanSizing.js`

## 二重稼働を作らない

**旧 AK 自作配送と SendGrid の本番大量配送を同時に live にしない。**
`ak_live → frozen → sendgrid_live` の順にしか進めず、**`frozen` を必ず挟む**。

| `MARKETING_PROSPECT_ENGINE` | AK の挙動 |
|---|---|
| 未設定 / `ak` | 従来どおり（1 バイトも変わらない）|
| `sendgrid` | prospect を母集団に入れない / prospect 専用 campaign は 1 件も積まない |

rollback は「Automation を Disable → 送られた通を台帳へ反映 → **進みが合ってから** AK 再開」。
**同じメールを二重送信する rollback は禁止。**

## 費用

**月額およそ 1〜2 万円程度（目安 1.6 万円）の外部配送費は事業コストとして許容する**
（開発時間と事故リスクの削減と引き換え）。そのうえで、
**必要要件を満たす範囲で常に最小プラン**を選び、上位プランを先回り契約しない。
選別終了後は要件を満たす最小プランへダウングレードする。

⚠️ **価格・プラン名称・送信上限・Automation 条件を不変の仕様として固定しない**（変動する）。
**契約直前に必ず SendGrid 公式の現行条件を確認する。** 判定は `sendgridPlanSizing.js`
（**コードに金額を持たない**／未確認の枠を「収まる」と言わない）。

毎月確認する: active contact 数 / 月間予定送信数 / Automation 利用の有無 / 超過料金 /
1 段階下げられるか。

⚠️ **コスト削減のために配信安全性を落とさない。** 二重送信防止 / unsubscribe /
bounce・suppression / 1 日 1 通 / 最大 10 通 / delivered 10 無反応で除外 / 反応者を DRM へ /
既送 step の再送禁止は**どれも削らない**。送信頻度や必要な選別処理を減らして費用を下げない。

## Build vs Buy（原則）

大量メール配送のように**成熟した専門サービスが存在する機能**は、着手前に必ず
**Build vs Buy を比較する**。自前 queue / 自前 cron / 自前 dispatcher / 独自冪等性 /
独自 retry / 独自 batch 制御 / 独自配信 Automation を作り込み、
**本来の売上施策が止まる**状態を再発させない。
差別化にならない基盤は外部サービスを使い、差別化になるもの（予想ロジック・顧客状態・
CTA 判断・DRM）は自前で持つ。

## 停止境界（**この手前で必ず止まる**）

- **課金変更のすべて**（契約 / アップグレード / ダウングレード）
- production contacts の一括 import / 本番 Automation の Set Live / production 大量配信
- **旧 AK 本番配送の停止**（`MARKETING_PROSPECT_ENGINE` の設定）
- production env の変更 / production データの補正 / schema 変更
- **KMA の削除** / **KI のコード変更** / PR merge / production deploy

## 完成条件

SendGrid 上で実 prospect が **1 日 1 通 → 最大 10 通 → 反応者は退出して DRM へ →
delivered 10 無反応で除外**を本番で満たし、**旧 AK 配送と二重稼働していない**ことを確認し、
かつ**反応が AK の顧客状態・管理画面へ戻っている**ところまでを完成とする。
その後に旧配送基盤の廃止 Phase・KMA の廃止判断へ進む。

# 配信停止は無人で完結する（2026-09-16 MK 確定）

## 完成条件

**Unsubscribe は 1 件ごとの人手対応を要求しない。**
利用者がメールクライアントで「配信停止」を実行 → AK へ自動反映 → 以後のマーケティング
メールから自動除外、までが**無人で完結**すること。**MK の日常作業は 0**。

**完成形として認めないもの**:

- `unsubscribe@keiba.link` の受信箱を人が見る
- MK が Airtable / EmailBlacklist を手編集する
- Claude へ 1 件ずつ依頼する

## 満たすべき条件

1. 配信停止操作をした利用者は**自動で**配信停止状態になる
2. MK が Gmail を見る必要がない
3. Claude へ 1 件ずつ依頼する必要がない
4. Airtable を手編集しない
5. newsletter / DRM / campaign / sequence **すべて**から除外される
6. retry / re-enrollment でも復活しない
7. 二重処理は冪等
8. 会員契約・Premium/Light 権限・退会と**混同しない**
9. transactional / 必須通知まで誤停止しない
10. 不正リクエストで他人を unsubscribe できない
11. **fail-open でマーケ配信を続けない**
12. 重要仕様をテストで固定する

## 経路は HTTPS ワンクリックに寄せる

`List-Unsubscribe` に **mailto を併記しない**。併記すると Apple Mail が mailto を選び、
受信箱へメールが届くだけで状態が変わらず、**人手運用が必要になる**（2026-09-16 に発生）。

新しい受信メール解析基盤（Gmail 監視等）は、**既存 HTTPS 経路で解決できない場合だけ**検討する。

## URL は署名する（他人を止められないようにする）

受信者ごとの配信停止 URL に **HMAC 署名**を付け、`email` / `brand` の改ざんを検出する。
署名が無い・合わないリクエストでは **Airtable / Redis へ一切触れず拒否**する。
POST body の値（email / sig とも）は信用しない。

鍵は **新しい production env を増やさず**、既存の `PROMO_OFFER_SECRET`（受信者ごとの
メールリンク署名用・production 設定済み）から**用途分離して派生**する。
専用鍵 `UNSUBSCRIBE_LINK_SECRET` を後から足しても既存リンクは壊れない（検証は全鍵で行う）。

既に送信済みの署名なしリンクは、既定では**拒否**する。
救済が要るときだけ `UNSUBSCRIBE_ALLOW_UNSIGNED=1` を期間限定で開ける。

## 記録先は 2 つ

配信対象は `Customers`（会員・登録者）と Redis の見込み客プールに分かれている。
**両方へ書きにいき、どちらかに記録できれば成功**とする。
**どこにも記録できなかったときに 2xx を返さない**（2xx は「止まった」の意味）。

正本: [`astro-site/docs/UNSUBSCRIBE.md`](../astro-site/docs/UNSUBSCRIBE.md)

# 運営者による代理入金連絡（2026-09-16 MK 確定）

## 目的

入金済みの顧客が、

- 高齢で PC・スマートフォン操作が苦手
- ログインや入金連絡フォームの操作ができない
- メールや問い合わせ等で本人・入金内容を運営者が確認できている
- その他、通常の入金連絡操作を顧客自身に求めることが現実的でない

といった場合に**限り**、運営者が顧客本人に代わって「入金連絡」を登録できるようにする。
これは**通常の申込経路ではなく、運営者による応急・例外対応**とする。

**Airtable 直接編集を通常の解決方法にしない。**

## 意味論（誤解を作らない）

これは「顧客としてログインしてなりすます」機能では**ない**。
**運営者が顧客本人の代わりに申請情報を登録する正式な運営操作**として実装する。

通常フォームの「ログインセッションのメールアドレス固定」を**緩めない**。
一般ユーザーへ開放しない。代理登録は別経路・別認可で提供する。

## 既存フローの再利用（第二の昇格処理を作らない）

代理登録後に別系統の会員昇格ロジックを**新設しない**。
`RequestedPlan` / `RequestedPlanType` / `RequestedAmount` / `Status='pending'` /
`PaymentConfirmed` / `buildConfirmationFields` / 有効期限計算 / `PaidAt` /
利用開始メール処理は**すべて既存の正規経路**を通す。

二重昇格・二重メール・二重処理を防ぐため、
**昇格の入口は `PaymentConfirmed` ただ 1 つ**という現行の設計を変えない。

## 実入金額

サイト掲載価格と実際の入金額が一致しないケースでも、運営者が**実際の着金額**を
登録できるようにする（例: 掲載 ¥44,820 / 着金 ¥44,800）。

**入金額を掲載価格へ捏造しない。**
`RequestedAmount` は通常フォームでも「その申込の金額」であり、キャンペーン・
クーポンが無ければ顧客申告の振込額そのものなので、代理登録でも実入金額を入れる。

昇格後も実入金額を残すには Airtable の列追加が要る。**本番 schema 変更は行わない**。
列が用意されたときだけ書けるよう env gate（`PROXY_PAYMENT_NOTICE_FIELDS_READY=1`）で
分岐し、列が無い間は構造化ログに残す。

## 監査

後から「顧客本人が送信したのか / 運営者が代理登録したのか」を区別できるようにする。
既存 schema に適切な列が無いため、

- 列が作成済み（env gate ON）… `ApplicationSource='admin_proxy'` / `ApplicationProxyBy` /
  `ApplicationProxyAt` / `ReceivedAmount` / `ApplicationProxyReason`
- 列が未作成（既定）… Function の構造化ログ `event: 'admin_proxy_payment_notice'`

列の作成は**本番 schema 変更＝高リスク操作**なので、承認境界で止める。

## 認可（fail closed）

admin 以外・未認証・URL 直打ち・直接 POST のいずれでも通らないこと。
判定は既存の `decideAdminWrite`（POST 限定 / secret timing-safe 一致 / 本番 context /
Origin 完全一致）を使い、代理登録専用の認可を新しく書かない。

secret は **`PROXY_NOTICE_ADMIN_SECRET` 専用とし、他の管理 secret へ fallback しない**。
fallback があると、本番に既存の管理 secret が入っているだけで
**deploy した瞬間からこの経路が有効**になり、「専用 secret を入れるまで不活性」という
前提が崩れる（2026-09-16 に実際に発生）。

## 対象外

- **Premium Plus**（対象日・クーポン・会員別の販売停止をサーバーで確定させる商品）
- **会員レコードの新規作成**（未登録アドレスは拒否）
- **顧客宛メールの送信**（`PaymentConfirmed` より前に利用開始メールを出さない）

## 完成条件

運営者が管理画面で「顧客メール / プラン / 契約種別 / 実入金額」を入れて確認・登録でき、
そのあと Airtable で `PaymentConfirmed` にチェックを入れるだけで、
**既存経路がそのまま昇格とメール送信を行う**こと。

正本: [`astro-site/docs/BANK_TRANSFER_FLOW.md`](../astro-site/docs/BANK_TRANSFER_FLOW.md)
の「運営者による代理入金連絡」節。

# マーケティングメールは完全自動運用（2026-09-14 MK 確定 / 旧「毎回承認」運用を上書き）

> ⚠️ **2026-09-18 に一部 superseded。** 「**AK 自作 cron / queue / rotation を主配信エンジンとして
> 完成させる**」という前提は終了し、大量配送は **SendGrid Marketing Campaigns** が担う
> （正本は本ファイル先頭 ＋ [`MARKETING_PLATFORM.md`](./MARKETING_PLATFORM.md)）。
> **本節のうち有効なのは運用原則**（配信ごと・step ごと・毎日の承認や env 開閉を通常運用に
> 要求しない／止めるのは異常時の例外運用／自動化しても安全条件は緩めない）で、
> これは **SendGrid 移行後も同じ**。以下の AK 自作経路の記述は、
> **切替が済むまでの現行実装の説明**として読むこと（新規強化はしない）。

AK のマーケティングメールは、**一度有効化したらその状態を維持**し、cron が

```
対象判定 → due step 判定 → 除外判定 → enqueue → dispatcher → 送信
        → 台帳記録 → 次 step 待機 → 次 step 送信
```

まで**人を挟まずに**進める。

## 通常運用に要求してはいけないもの

- 配信ごと / step ごと / 毎日の承認
- 毎日の env 変更（`MARKETING_SEQUENCE_ARMED=<今日の日付>` の貼り替え）
- 配信前の env 開放と、配信後の再閉鎖
- 配信ごとの redeploy
- step2 / step3 を管理画面から手で enqueue すること

> **「自動送信を実装したが、env が閉じているので実際には送信されていない」は未完成とする。**

## 役割（単一源）

| 役割 | 単一源 | 間隔 |
|---|---|---|
| 積む（enqueue）| `netlify/functions/cron-campaign-sequence.js` | 10 分 |
| 送る（dispatch 起動）| `netlify/functions/cron-marketing-dispatch.js` | 5 分 |
| 起動するジョブの選定 | `src/lib/marketing/autoDispatchPlan.js` | — |
| 展開（体験→Premium 24 接点）| `netlify/functions/cron-marketing-rollout.js` | 5 分 |
| 「送れる置き場所か」の判定 | `src/lib/marketing/dispatchableLedger.js` | — |

## 通常運用で開けたままにする env

`MARKETING_SEQUENCE_SCHEDULER_ENABLED` / `MARKETING_CAMPAIGN_ENABLED` /
`MARKETING_CAMPAIGN_DISPATCH_ENABLED` / `MARKETING_ROLLOUT_ENABLED`

- `MARKETING_SEQUENCE_ARMED` は**置かない**（未設定＝常時武装）
- `MARKETING_SEQUENCE_CAMPAIGN_ID` も**置かない**（未設定＝有効な連続配信を全部進める）
- 割引 3 本（`campaign-discount-free` / `-light` / `-premium`）は**すべて自動進行**。
  人数が少ないことを理由に手動 enqueue を残さない

## 自動化しても絶対に維持するもの

- `DeliveryKey` による冪等性 / 二重送信防止
- 購入済み除外 / unsubscribe 除外 / bounce・complaint・provider suppression 除外
- engagement による除外
- 契約状態が分からない相手は **fail closed**
- campaign 期間外は送らない（`getCampaign()` が null を返す）
- 1 tick で同じ人へ複数 step を送らない
- 上限超過ぶんは切り捨てず次 tick へ継続
- 走査カーソル失効からの自動復帰
- **メール送信処理は Customers / 課金 / Premium 権限を書かない**

## 止め方は例外運用

通常状態は「自動送信 ON」。止めるのは異常時だけで、手段は
`rolloutPause` / `rolloutKill` / dispatch gate の停止 / `cancelJob`。
**「安全のため毎回 OFF に戻す」は禁止。**

## キュー登録は「書けたつもり」で終わらせない

1. 配信行の upsert は**応答を見る**
2. 書いたあと**読み戻して確かめる**
3. 確かめられなければ、その tick で作ったジョブを**取り消す**（prospect の予約も戻す）
4. 積む前に**名指しで**既存の配信行（`queued` / `sent`）を突き合わせる

検証: `npm run test:marketing`
（`fullAutoOperation.test.mjs` / `autoDispatchPlan.test.mjs` /
`dispatchableLedger.test.mjs` / `sequenceQueueIntegrity.guard.test.mjs`）

## これは 1 本のキャンペーンを配り切る話ではない（**選別基盤**）

最優先の目的は「CSV 由来を中心とする約 15,000 件へ通常マーケティングメールを自動配信し、
**delivered 10 通で open / click / 購入 / ログインの反応が一度も無い宛先を、
以後の通常マーケティング配信から自動で除外する**」こと。

**個別キャンペーンの 2 通・3 通を完走しただけでは完成ではない。**
複数キャンペーンを通じて選別が続く状態が完成条件（閾値・状態は
[`ENGAGEMENT_SUPPRESSION.md`](../astro-site/docs/ENGAGEMENT_SUPPRESSION.md) が単一源）。

| 受信者 | delivered の数え方 | 除外の効き方 |
|---|---|---|
| Customers 由来 | `CampaignDeliveries`（`Status='sent'`）を宛先ぶん名指しで数える | `engagementGuard.js` → `INACTIVE`（10 delivered 無反応）で送信対象から外す |
| **prospect（CSV 取り込み）** | **prospect レコードの `delivered`**（webhook の `delivered` イベントで +1） | `applyDelivered()` が閾値で **EXHAUSTED** にし、以後の配信対象から構造的に外れる |

どちらも **1 人あたりの累計**で、キャンペーンをまたいで積み上がる。

## prospect の選別は 2 期・合計 10 通（2026-09-15 確定）

打ち切りの分母は **delivered 10 通**で、**キャンペーン単位ではなく「その人」に積む**。
prospect が 10 に届くための構成を次で固定する。

| 期 | campaignId | 通数 | audience | 役割 |
|---|---|---|---|---|
| 第 1 期 | `campaign-discount-free` | 3 | `all` | 割引の案内（既存・変更しない）|
| 第 2 期 | `campaign-prospect-phase2` | **7** | **`prospect`** | 無料で見られる範囲・読み方・実績・使い方・有料との違い・再訪・最終案内 |

- **目的は 10 通送ることではない。** 10 通まで無反応だった prospect を `EXHAUSTED` にし、
  以後の通常マーケティングから自動で外すこと
- 反応があった prospect は `ENGAGED` として保持し、**それ以上の打ち切り対象にしない**
- 第 2 期は第 1 期の**後段**。第 1 期の文面・`version`・既送 step は**変更しない**

### ⚠️ 「7 通を足したので 3 + 7 = 10」では完成ではない

第 2 期は**別 campaignId** なので進行はまっさらで、最初の 1 通は step1 になる。
共有 cron は既定で step1 を撃たない（`first_step_is_manual`）ため、
catalog へ足しただけでは **第 2 期は 1 通も積まれない**。

**完成条件は「自動的に第 1 期 → 第 2 期へ遷移できること」**。そのために
`sequence.autoStart: { kind: 'prior_sequence_done', afterCampaignId: 'campaign-discount-free' }`
を宣言する。

| 決めごと | 内容 |
|---|---|
| 入口の条件 | **その prospect について第 1 期の全 step が配り終わっている**こと |
| 判定材料 | **第 1 期固有の `DeliveryKey`**（`campaignId × version × step × 受信者`）|
| 使わない判定 | **`delivered` の累計**（過去キャンペーンぶんを含むため、第 1 期完了の証拠にならない）|
| ゲート | 「配り終えた人が居ること」そのもの。**DRM の `MARKETING_DRM_AUTOSTART_ENABLED` とは無関係** |
| 台帳を読めないとき | **1 人も入口へ入れない**（0 件と混同しない）|
| 対象外 | ENGAGED / SUPPRESSED / EXHAUSTED / PROMOTED / 第 2 期が既に始まっている人 |
| 上限 | `autoStart.maxPerTick`（既定 50）。残りは次の tick へ |

⚠️ 他 campaign の「step1 は手動」契約は**広げない**。第 2 期だけの明示的な後段接続。
- 第 2 期は `sequence.audienceSource: 'prospect'` で**構造的に** prospect 限定
- `runner` は既定（`campaign-sequence`）。**`MARKETING_SEQUENCE_CAMPAIGN_ID` は未設定が正**で、
  `resolveTickCampaignIds()` が有効な campaign を自動選択する。env へ名指し追加する運用にしない

⚠️ 第 2 期の文面で**価格・割引・商品条件を新しく決めない**。最終回だけ既存の導出値を使う。
⚠️ `click` は現状ゼロ。有効なシグナルとして当てにせず、購入・ログインで補う（既存方針のまま）。

## prospect にも実際に送る（2026-09-14 解決）

prospect は Airtable に配信行を作らない（2026-08-27 確定 / レコード上限対策）。
送信側はその前提になっておらず、`custom_args` を Airtable の行からしか作れなかったため、
**prospect には 1 通も送れていなかった**。次の 3 つで解決した。

| 何 | 単一源 |
|---|---|
| 1 通の `DeliveryKey` を enqueue 時の値のまま持ち回る（**再計算しない**）| `prospectDeliveryDescriptor.js`（jobId ごとの対応表 / Redis）|
| Airtable の行が無くても `custom_args` を組む（`audience=prospect` の印を付ける）| `campaignCustomArgs.js` |
| 送信直前の再検証に要る材料を prospect プールから復元する | `prospectDispatchContext.js` |

- **二重送信の防止**: prospect には配信行が無いので、job ごとの「送信済み集合」を Redis に持つ。
  **送る前に記録し、記録できなければ送らない**（`markSent`）
- **delivered の計上**: `classifyEvent('delivered')` → `prospectStore.recordDelivered()`。
  ここを `ignore` に戻すと**打ち切りの分母が 0 のまま**になり、誰も除外されない
- 生アドレスは `ak:prospect:` の外に置かない（対応表は `emailHash → DeliveryKey`）

---

# Premium Plus 管理画面と販売停止（2026-09-09 確定 / 一部は旧決定を上書き）

運営者が対象会員を開いたら、**まず「今どういう状態か」**が分かり、**次に押せる操作**が
1〜数個のボタンで決まる。内部用語（phase / override / eligibility）を主役にしない。

| 役割 | 単一源 |
|---|---|
| 状態の要約・次の操作 | `astro-site/src/lib/premiumPlus/premiumPlusAdminStatusSummary.js` |
| 販売可否・段階公開 | `premiumPlusRelease.js`（**再実装しない**）|
| 停止フラグの読み | `premiumPlusMember.js` → `resolveUpsellForCustomer()` |
| クーポン期間の開始 | `premiumPlusReopenLaunch.js` / `premiumPlusReopenStartStore.js` |

検証: `npm run test:premium-plus-admin`（`check:safety` に組込）

## 0. 最優先の完成条件 — 細かい文章を読まなくても運営できる（2026-09-09 追加）

**眼精疲労を抑える。** 運営者が細かい文字を追わないと判断できない状態は**未完成**とする。

| 要件 | 具体 |
|---|---|
| 状態は**大きく 1 行** | 会員ごとに現在状態を 1 行で断定（例「購入可能（9/4 から）」）|
| **色**で判別 | 販売中 / 停止中 / 段階表示中 / 購入可能 を色分け |
| **短文** | 状態バッジは 10 文字前後。長文の説明を主表示にしない |
| **大きなボタン** | 次に可能な操作だけを大きく出す（小さなリンクにしない）|
| 上部に集約 | 残日数・何日目・購入可否は**上部だけ**で完結して読める |
| 詳細は**折りたたみ** | 従来の全項目は削除せず、下部の折りたたみへ移動 |
| 内部用語は主表示にしない | phase / override / eligibility を前面に出さない（折りたたみ内で参照可）|
| 数秒で完了 | 状態確認と操作が**長文を読まずに**終わる |
| 押した結果が即反映 | 操作後に状態表示が即座に更新される（誤操作防止）|

## 0-b. 一覧画面（2026-09-09 追加固定）

詳細パネルと**同じ思想**を一覧へ広げる。日常運用で見るのは
「**誰が今どの状態か**」「**次に何を押せるか**」だけ。

単一源: `astro-site/src/lib/premiumPlus/premiumPlusAdminListView.js`

### 主状態は 4 分類だけ

| key | 表示 | 意味 |
|---|---|---|
| `sale` | **購入可能** | いま買える（**override でも段階公開でも同じ扱い**）|
| `paused` | **販売停止中** | その会員だけ止めている（最優先で判定）|
| `staged` | **段階表示中** | 資格はあるが、まだ買えない |
| `out` | **対象外** | 販売対象外 / 資格保留（**理由を一覧に短く添える**）|

- **「購入可能」は `purchaseEnabled`（サーバー解決値）だけで決める。**
  override / PHASE を見て分岐すると片方が漏れる（odamoto を取り逃した原因）
- **停止は最優先。** 停止中を「購入可能」「段階表示中」に混ぜない
- `即時販売` / `override` / `PHASE` は**主表示・主フィルタに出さない**
  （`即時販売` は override **操作の名前**であって状態ではない）

### 一覧の要件

| 要件 | 実装 |
|---|---|
| 上部に運営サマリー | 「購入可能 N 名 / 販売停止中 N 名 / 段階表示中 N 名 / 対象外 N 名」。押すと絞り込む |
| 状態は**大きな色バッジ** | 顧客セルの隣。緑 / 赤 / 黄 / 灰 |
| 「対象外」の理由 | バッジの下に**短く**添える（`販売対象外` / `資格保留`）。詳細を開かないと区別できない状態を作らない |
| 次の操作は**1 個** | 販売中→「販売を停止」/ 停止中→「販売を再開」。**結果が名前で分かる** |
| 押すとどうなるか | ボタン内に短く併記（長文は置かない）|
| 各行に「詳細・操作」 | 1 クリックで詳細パネル（§1 の構成）を開く |
| **メール完全一致 1 件** | その会員の詳細・操作パネルを**自動で開く**（一覧から再度探させない）|
| 危険な操作だけ確認 | 「販売を停止」だけ確認ダイアログ。再開では増やさない |
| 操作後 | 一覧へ戻さず、その場で状態・ボタン・日時を更新 |
| 警告 | **異常・矛盾のある会員だけ**。正常な会員に注意文を並べない |
| 要対応 | 「販売可なのに未案内」は数字で終わらせず、**対象会員を開けるボタン**を出す |
| 効果測定 | 表示→クリック→到達→決済開始は**既定で閉じた折りたたみ**（「効果測定を開く」）|
| 横スクロール | 日常運用で要求しない。一覧の列は 顧客 / 状態 / プラン / 販売許可日 / 最終更新 / 操作 の 6 列 |

一覧から外した列（Route / 区分 / 販売CTA / 表示判定 / 実閲覧 / 案内 / PHASE）は
**削除ではなく**、詳細パネルと「効果測定」で見る。

### 一覧の追加要件（2026-09-10 確定）

| 要件 | 具体 |
|---|---|
| 上部は**大きな 4 カード** | 購入可能 / 販売停止中 / 段階表示中 / 対象外。件数を大きく出し、押すとその状態だけに絞り込む |
| 意味不明な数字を出さない | 件数は**ラベルと別要素**で出す（文言に混ぜて「購入可能 4名 0」になっていた）。別指標なら必ず意味の分かるラベルを付け、不要なら表示しない |
| 会員行は**どこを押しても**詳細・操作を開く | メールアドレス・状態バッジ・行全体。キーボード（Enter / Space）でも開く。右端の「詳細・操作」ボタンは**残す** |
| 行内のボタンは行クリックとして扱わない | `button / a / input / select` を押したときは行のクリックにしない（誤操作防止）|
| 検索は**日常運用の主入口** | 折りたたまず常時展開。完全一致 1 件で詳細を自動で開く。部分一致は該当者だけ一覧表示 |
| 細かい条件は**「詳細条件を開く」** | Route / 区分 / 販売CTA / 実閲覧 / クーポン / 停止 / 並び は折りたたみ（既定は閉じる）。**削除はしない** |
| 通常運用の主表示 | **検索** と **状態** だけ |

### 文字・視認性（2026-09-10 確定）

**眼精疲労を増やさない。下記より小さくしないこと。**

| 対象 | 最低ライン |
|---|---|
| 管理画面の本文 | **16px** / 行間 1.75 |
| 一覧の表 | **1rem**（メールは 1.05rem・太字）|
| フィルタ・検索入力 | **1rem** |
| 4 カードの件数 | **2.1rem** 太字 |
| 一覧の状態バッジ | 0.95rem 太字 |
| 薄い文字 | `muted` を `#a9b6c9` まで明るくする |

長文の説明を主操作領域に置かない。詳細情報は**削除せず**折りたたみへ。

### 重要な管理操作は「ロジックテスト＋実 DOM E2E」の両方で守る（2026-09-10 確定）

**片方だけにしない。** 実際に起きた 2 件はどちらもロジックテストが全部通っていた。

| 層 | 守るもの | 単一源 |
|---|---|---|
| ロジックテスト | 判定・文言・組み合わせの矛盾 | `test:premium-plus-admin` |
| **実 DOM E2E** | **要素が DOM にあるか / 押せるか / 表示と実状態が一致するか** | `npm run e2e:admin-plus` |

E2E は **CI で必須実行**（`.github/workflows/safety-check.yml`）。
ubuntu ランナー同梱の Chrome を使うので**依存パッケージは追加しない**。
実行できない環境では**勝手に依存を足さず**、理由を出して失敗させる。

#### E2E が最低限確認すること（減らさないこと）

1. メール完全一致検索 → 対象会員の詳細が開く（部分一致は該当者だけ一覧）
2. 行クリック / メール / 状態バッジ / 「詳細・操作」の **4 経路**から詳細へ進める
3. 購入可能 / 販売停止中 / 段階表示中 / 対象外 が実状態と一致
4. 販売停止 → 表示と操作が「販売停止中 / 販売を再開」へ切り替わる
5. 販売再開 → 「購入可能 / 販売を停止」へ復帰し、購入可否も戻る
6. 今すぐ販売可 → **未来の購入可能日を出さない**
7. クーポン 14 日の開始で**販売可否が変わらない**（混同しない）
8. 上部 4 カードの件数が一覧と一致し、押すと正しく絞り込む
9. 要対応 N 名 → 対象会員だけ表示し、そこから 1 クリックで詳細へ
10. 操作後に**古い状態・古いボタンが残らない**（カードの件数も更新）
11. 対象外に**無意味な販売操作を出さない**
12. 見えるのに押せない要素が無い（押せないなら理由がある）
13. 全行に「詳細・操作」が **DOM にある**（生成しただけで append 漏れを検出）
14. 未認証では admin 画面 / 実績画像 API に到達できない

⚠️ **14 は dev サーバーが要る**（Edge の Basic 認証と Functions は `dist` の静的配信では動かない）。

- **ブラウザプロファイルを repo の中に作らないこと。** OS の一時ディレクトリ
  （`mkdtemp`）に作り、**finally / exit で必ず削除**する。
  2026-09-10 に `astro-site/.e2e-profile/` を repo 内へ作り、Chromium 内部ファイル
  **316 件を PR に混入**させた（changed files 321 件）。保険として `.gitignore` にも入れてある。
- **疎通確認は `public/` の静的ファイル**（`robots.txt`）へ投げる。`/` は SSR が走り、
  CI では返ってこないことがある。
- **待ちには必ず時間制限を付ける。** `fetch` の 1 回ごとにも付ける
  （付けないとループが 1 周目から進まず、上限に到達しない）。WebSocket の open も CDP の各呼び出しも、
  応答が来ないと永久に待つ。2026-09-10 に CI で **10 分無出力のままタイムアウト**した。
- **各フェーズで進捗を出す。** 無出力のまま固まると、どこで止まったか分からない。
- CI（GitHub Actions の runner）ではサンドボックスが使えないので
  `--no-sandbox --disable-setuid-sandbox` を付ける。
- dev サーバーの**起動と停止は E2E スクリプトの中で完結**させる。
  **CI の step でバックグラウンド起動してはいけない** — 子プロセスのために
  Actions の step が終了できず **hang する**（2026-09-10 に実際に起きた）。
- admin の認証情報は渡さない（未設定なら fail closed で 401 になるのが正しい挙動で、それを検証する）。
- 未認証チェックの **2 観点（admin 画面 / 実績画像 API）は環境に関わらず必ず実行する**。
  黙ってスキップしない（PR 時 56 項目 / CI 54 項目という、観点が減るズレが実際に起きたため）。
- ただし**確認手段は環境で替える**。この repo の `astro dev` は edge function
  (`netlify/edge-functions/admin-auth.ts`) を必ずローカル実行しようとし、それには **Deno** が要る。
  Deno は初回に netlify のキャッシュへ落ちるためローカルでは動くが、
  **GitHub Actions の runner には Deno が無く**、edge-functions-dev の待ち時間（3 秒固定）に
  cold start が間に合わず **dev サーバーが 1 リクエストも返さない**（2026-09-10 に CI で 3 回再現）。
  「実行不能なら依存を勝手に追加しない」方針に従い、**Deno のセットアップは CI へ足さない**。
  - Deno が**ある**（ローカル）… `astro dev` を起動して **HTTP で 401 / 404** を確認する
  - Deno が**無い**（CI）… **本物の判定モジュール／本物のハンドラを直接呼んで**同じ観点を確認する
    （`/admin/*` への edge 認証の配線・env 未設定でも通さない fail closed・`handleMediaGet` が
    セッション無しで 404 を返すこと）
  - 起動しても無駄と分かっている環境では **dev サーバーを起動しない**（Deno の有無を先に見る）
- 実行サマリに「未認証チェックを HTTP で実施 / ハンドラ直呼びで実施」を必ず出す。

停止中に商品内容・実績画像を URL 直打ちで見せないことは、
サーバー側のガード（`pausedHidesContent.guard.test.mjs`）と
本番の read-only 確認で担保する（E2E では未認証到達不可までを見る）。

### なぜ E2E が要るか（実例）

**ユニットテストだけでは足りない。** 実際に起きた 2 件はどちらも
ユニットテストが全部通っている状態で本番へ出た。

| 起きたこと | ユニットで捕まらなかった理由 |
|---|---|
| 「今すぐ販売可」なのに「9/19 から購入可」と出る | 判定は正しく `purchaseEnabled: true`。**見出しの文言**が間違っていた |
| 全行から「詳細・操作」ボタンが消えていた | ボタンを**生成する行はある**が `appendChild` が抜けていた。ソース検査では通る |

→ `astro-site/scripts/e2e-admin-plus.mjs`（`npm run e2e:admin-plus`）で
**実ページを Chromium で開いて DOM を検証**する。

- 管理 API はブラウザ側の `fetch` 差し替えで合成データを返す。**本番へは触れない**
- 検証項目: 4 カードの有無と並び / バッジ / 行の操作名（販売を停止・販売を再開）/
  **「詳細・操作」ボタンが行にある** / 詳細の見出しに**未来日を出さない** /
  すでに買えるなら「今すぐ販売可」を出さない / 詳細の折りたたみが閉じている
- `/admin/*` は Edge の Basic 認証の背後。ローカルで開けないときは認証情報を与えるか、
  **検証中だけ** edge function を退避する（**必ず戻す**。戻したことを差分で確認する）

### 完成基準

**メールアドレスを入力 → 対象会員が出る → 現在状態が分かる → 必要なボタンを押す**
までを、細かい説明を読まず数秒で完了できること。
運営者が細かい文字を追わないと判断できない状態は**未完成**。

検証: `npm run test:premium-plus-admin`

## 1. 画面の構成（上から順に固定）

1. **現在の状態**… 大きな 1 行 + 色 + 短いバッジ
   （購入可否 / 販売停止 / 段階表示の現在地と残日数 / クーポン取得 / クーポン期間の開始）
2. **次に可能な操作**… その状態で意味のある操作**だけ**を大きなボタンで出す
3. **詳細情報**… 従来の全項目を**削除せず**、下部の**折りたたみ**（既定は閉じる）に入れる
4. 従来の操作セクション（通常操作 / 強い操作 / クーポン）も折りたたみ内

## 2. 段階表示は人間向けに書く

`PHASE 3` だけを見せて判断させない。会員ごとに現在地と残りを日本語で出す。

| 状態 | 表示 |
|---|---|
| 資格確定当日〜2日目 | 段階表示 N 日目 ・ あと N 日で予告開始 |
| 予告のみ | 予告のみ表示中 ・ あと N 日で商品ページ表示 |
| 商品ページ閲覧可 | 商品ページ閲覧可・購入はまだ不可 ・ あと N 日で購入可能 |
| 購入解禁 | 購入可能（YYYY-MM-DD から）|
| 即時販売 | 購入可能（待機日数を飛ばして販売中）|
| 停止中 | 販売停止中（購入も閲覧もできません）|

残日数は**表示のためだけ**に資格確定日から計算する。段階そのものの判定は
`premiumPlusRelease.js` の値をそのまま使い、画面や要約で作り直さない。

## 3. 販売状態のボタン（トグル 1 つ / **2026-09-10 に文言を修正**）

**ボタンには「押すと起こること」を書く。状態名をボタンにしない。**
いまの状態は上の要約（バッジ・大きな 1 行）が伝える。

| いまの状態 | 出すボタン | 押すと |
|---|---|---|
| 販売中 | **「販売を停止」** | その会員だけ販売停止 |
| 販売停止中 | **「販売を再開」** | その会員だけ販売再開 |

### ⚠️ 停止中は必ず再開できること（2026-09-10 の不具合修正）

旧実装は「未開始 + 停止中」で再開スイッチを隠していた
（当時は「クーポン期間の開始」が同時に再開する設計だったため）。
2026-09-09 に販売の切替をトグル 1 つへ集約した結果、
**止めた会員を戻す手段が画面から消えていた。**

- **停止中は、クーポン期間がどの状態（未開始 / 開始済み / 途中 / 確認不能）でも
  「販売を再開」を出す。**
- クーポン期間を確認できない（Redis 不通）ことを理由に**再開を塞がない**。
  販売の停止/再開は Airtable だけの操作で、クーポン期間の保存先とは無関係
- 停止と再開を同時に出さない（常にどちらか 1 つ）
- 停止 ⇄ 再開が往復できることを**テストで固定**する（UI とサーバー実効状態の両方）

- 2 つを並べない。**いまの状態を表すボタン 1 つ**で切り替える
- 書込 gate（`PREMIUM_PLUS_SALE_PAUSE_READY`）が無ければ押せない（**fail closed**）
- **他会員には影響しない**（Airtable の当該レコード 1 行だけを更新）

## 4. 販売停止の意味（**2026-09-09 で拡張**）

停止は「購入 CTA を止める」だけではない。**その会員に Premium Plus の
結果・商品内容を再開まで見せない**状態とする。

| 面 | 停止中の扱い |
|---|---|
| 商品ページ `/premium-plus-v2/` | 商品内容を出さない（受付休止の案内のみ）|
| 実績画像 `premium-plus-media`（GET）| **404**（会員本人でも取得させない）|
| 予告枠 `/api/premium-plus-stage.json` | 案内とクーポン導線のみ。**商品内容・実績は出さない** |
| クーポンページ `/premium-plus-coupon/` | **見せる**（停止中こそクーポンを配る相手）|
| お知らせ（ベル） | Premium Plus のお知らせを出さない |

- **UI だけでなくサーバー側の実効状態も同じ判定**にする。
  URL 直打ち・API 直叩きで迂回できないこと（各面が停止を読んで 404 にする）
- 判定は既存の単一源のみ（`resolveUpsellForCustomer()` の `salePaused`）。
  面ごとに独自の停止判定を書かない

### ⚠️ 旧決定の上書き

2026-08-22 に「停止中も予告枠は**通常と同じ見た目**で出す」と決めていた
（クーポン導線へ到達させるため）。2026-09-09 の指示により、
**結果・商品内容は停止中は出さない**へ変更する。
**クーポン導線は維持**する（停止中こそ配る相手なので、ここを閉じると当時の
「クーポンへ到達できない」問題が再発する）。

## 5. 意味のないボタンは出さない／押させない

| 操作 | 出さない・押させない条件 | 理由 |
|---|---|---|
| 今すぐ販売可 | **すでに購入できる** | 飛ばす待機日数が無い（結果が変わらない）|
| 今すぐ販売可 | 販売停止中 | 停止の解除が先 |
| 販売を停止 | **対象外（資格なし）で停止していない** | 商品ページ自体が出ないので結果が変わらない |
| 販売を再開 | — | **停止中は資格に関係なく必ず出す**（止めたまま戻せない状態を作らない）|
| クーポン期間の開始 | すでに開始済み | 期間は延長しない（first-write-wins）|
| 販売停止/再開 | 書込 gate 未設定 | fail closed |

判定は `describeActionConflicts()` / `describeNextActions()` の単一源。
画面側で条件を作らない。

## 6. 名称（誤読を作らない）

| 旧 | 新 | なぜ |
|---|---|---|
| この会員の再募集を開始する | **クーポンの利用期間（14日）を開始する** | 「再募集」が販売再開と誤読される。実際に始まるのはクーポン期間 |

クーポンの話と販売状態の話を同じ欄・同じ語で混ぜない。

## 7. 完成条件（これが満たされていないものは未完成）

1. 対象会員を開くと、まず「今どういう状態か」が**大きな 1 行と色**で分かる
2. 次に押せる操作が 1〜数個の**大きなボタン**で明確
3. 押した結果がその場で状態表示へ反映される
3-b. **長文を読まずに**状態確認と操作が数秒で終わる（詳細は折りたたみの中）
4. 販売中 ⇄ 販売停止を admin から安全に切替できる
5. 停止中は Premium Plus の結果・商品内容が本人に見えない（**サーバー側も**）
6. 段階表示の現在地・残日数・購入可否が明確
7. **状態とボタンが矛盾する組み合わせが 1 件も無い**ことをテストで固定
8. 他会員へ影響しない / URL 直打ちで迂回できない / fail closed / rollback 手順あり

## 8. rollback

| 変更 | 戻し方 |
|---|---|
| 画面・文言・要約 | `git revert`（表示のみ。データは触らない）|
| 停止フラグ | admin のトグルを押し戻す（Airtable 1 行）|
| クーポン期間の開始 | `HDEL ak:pp:reopen:v1:members <recordId>`（既存手順）|

# 顧客向け画面に内部運用を出さない（2026-09-09 確定）

お客様の画面に出るのは**お客様に必要な情報だけ**。社内の事情・社内の言葉・社内ツールへの
導線を出さない。強制は guard テスト（CI）で行う。

単一源: `astro-site/src/lib/copy/customerFacingInternalWording.guard.test.mjs`
検証: `npm run test:copy`（`check:safety` に組込済み）

## きっかけ（2026-09-09 MK 報告）

> 内部情報が堂々とユーザーに公開されてしまってます

`/premium-plus-v2/` の注記が、社内の事情をそのまま書いていた。

| 出ていた文 | 何が問題か |
|---|---|
| 当時は不的中の日の控えを保存していなかったため | **運用の不備をこちらから明かしている** |
| （画像の「集計外」表記が該当分です）| 社内の集計用語。お客様には意味が伝わらない |
| 記録を開始した以降の実データのみで自動集計しています | 社内の処理手順の説明 |

横断監査で同種の露出が他にもあった（下表）。

## 禁止するもの（guard が検知する）

画面に出る文字だけを見る（コメント・style・script・frontmatter は対象外。`{...}` の中は
変数の値が出るので識別子名として数えない）。

| 種類 | 例 |
|---|---|
| 管理画面への導線 | `href="/admin...` |
| 内部の集計用語 | 集計外 / 旧集計基準 / 現在基準集計 / 内部ルール |
| 内部処理の語 | 取込 |
| 内部の識別子 | `AI_SANRENPUKU_AXIS_V1` のような SCREAMING_SNAKE の直書き |
| インフラ・サービス名 | Airtable / SendGrid / Redis / localStorage |
| 運用不備の告白 | 保存していなかった / 暫定 / 仮実装 / 未対応 |

## 誤検知させない（消してはいけない言葉）

競馬の言葉と社内用語は別物。**禁止語に入れない**:
ゲート（発馬機）・フルゲート・ゲート練習 / 資金運用・運用 / 投票控え /
「不具合を報告したい」（お問い合わせの選択肢）

guard 自身にこの回帰テストを持たせている（禁止語が競馬用語を誤検知しないことを固定）。

## 直した箇所（2026-09-09）

| ページ | 直した内容 |
|---|---|
| `premium-plus-v2.astro` | 注記から運用不備の告白と社内用語を削除 |
| `archive-sanrenpuku-all/index.astro` | `AI_SANRENPUKU_AXIS_V1` の直書きを削除 |
| `archive/jra/[year]/[month]/index.astro` | 「内部ルールに基づき調整」→ 「当社の予想ロジックに基づいて構成」 |
| `premium-prediction/jra.astro` | **有料会員のエラー画面にあった管理画面ボタンを削除** |
| `archive/nankan/` 3 ページ | 「旧集計基準 / 現在基準集計」→ 「参考実績」 |
| `free/jra.astro` / `free/nankan.astro` | 「取込が終わり次第」→ 「準備が整い次第」 |

## 例外（allowlist・理由必須）

guard の `ALLOW` に理由付きで置く。**黙って足さないこと**（直すべきものを黙らせる場所ではない）。

| ページ | 例外 | 理由 |
|---|---|---|
| `about.astro` | Airtable / Netlify | 技術スタックの紹介として意図的に出している（MK 判断待ち）|
| `service-description.astro` | Netlify | 同上 |
| `pro-demo.astro` | 管理画面 | 商品デモとして管理画面の例を見せている（MK 判断待ち）|

管理用ページ（`/admin/` 配下・`admin-*.astro`）は顧客向けでないため監査対象外。

## 4 領域横断の確認

表示文言の修正なので CLAUDE.md の 4 領域ルールに従い、
`free-prediction/{jra,nankan}` / `premium-prediction/{jra,nankan}` を横断確認した。
管理画面リンクは **premium-prediction/jra.astro のみ**に存在し、他 3 領域には無かった。

## 仕組みの説明も出さない（2026-09-10 追加・認証まわりで確定）

> 今後、ユーザー向け画面・メールには、token消費、ブラウザ差、長押し、先読み、セッション等の
> 内部事情を原則出さず、「ユーザーが今すること／結果」だけを表示する方針として正本にも固定
> — MK

社内の事情（前段）だけでなく、**動作の仕組み**もお客様には書かない。
「なぜそうなるか」を説明するほど、読み手は**自分が何をすればいいか**が分からなくなる。

| 出さない（内部事情）| 出す（今すること／結果）|
|---|---|
| リンクを開いただけでは使われません（確認画面で押したときに使われます）| ログインするには、下のボタンを押してください。 |
| このブラウザへのログインが完了しました。次回から同じブラウザのブックマークから… | ログインしました。まもなくマイページへ移動します。 |
| メールアプリ内のブラウザで開くと、別のブラウザでは再度ログインが必要になる場合があります | （出さない）|
| トークンを確認しています / 無効なトークンです | そのままお待ちください。 / このリンクは使用できません。 |

**理由の説明はソースのコメントと docs に置く**（消さない。将来の担当者には必要）。

禁止語（ユーザーに出る文字列のみ・コメントは対象外）:
`トークン` `token` `セッション` `Cookie` `クッキー` `localStorage` `HttpOnly`
`長押し` `先読み` `プレビュー` `キャッシュ` `WKWebView`
`メールアプリ内のブラウザ` `別のブラウザでは再度ログイン` `同じブラウザ`

| 何で守るか | 対象 |
|---|---|
| `src/lib/auth/userFacingNoInternals.guard.test.mjs` | `/auth/verify` の表示文言 / `/login` の理由表示 / ログインメール本文 |
| `scripts/e2e-magic-link-verify.mjs`（実ブラウザ）| **実際に描画された文字**（確認 / 成功 / 失敗の 3 画面）|

新しい画面・メールを足すときも、**画面に出る文だけ**を同じ観点で見る。
`/auth/verify` の「押すまでリンクは使われません」のような**善意の補足**が典型的な違反例で、
書いた本人には親切に見えるが、読み手には内部の話でしかない。

# 会員ランク別の常設お知らせ（2026-09-08 確定）

マイページ・ナビのベルに出す「お知らせ」の土台。**クーポンや割引のお知らせが 0 件に
なったときだけ**出るフォールバックで、具体的な行動があるお知らせと並べない。

単一源: `astro-site/src/lib/promotions/rankNotice.js`（純粋・I/O なし）
まとめ役: `astro-site/src/lib/premiumPlus/couponNotice.js` の `describeAllNotices()`
組み立て: `astro-site/src/pages/api/upsell.json.js`（サーバーが文言まで確定させる）

## 出し分け（確定・変更するときはここと実装を必ず両方直す）

| いまのご契約 | お知らせ | 案内先 |
|---|---|---|
| 無料 | 有料プランのご案内 | `/pricing/` |
| Light | Premium のご案内 | `/pricing/` |
| Premium（三連複なし）| 三連複のご案内 | `/sanrenpuku-demo/` |
| 三連複あり・**販売停止中** | **出さない** | — |
| 三連複あり・**販売中** | Premium Plus の募集を再開しました | `/premium-plus-v2/` |
| 三連複あり・Plus 対象外 | **出さない**（存在秘匿）| — |

## 確定事項（2026-09-08 MK）

1. **無料 / Light / Premium は現状維持**。上表のまま常設する
2. **一度見たら赤い点だけ消し、お知らせ自体はナビに残す**
   （`describeAllNotices()` の `count`=未読 / `total`=既読を含む全件）
3. **販売停止中は Premium Plus のお知らせを出さない。**
   「募集再開をお待ちください」を常設しない。お客様にできることが何も無いお知らせを
   ベルに残さないため。**停止中はお知らせ 0 件でよい**（無理に埋めない）
4. **募集を再開したら自動で**「Premium Plus の募集を再開しました」→ `/premium-plus-v2/`
5. **存在秘匿・販売資格・停止判定に独自判定を追加しない。** すべて既存の単一源を使う

## 独自判定を作らない（この 3 つは呼び出し側が解決して渡す）

| 渡す値 | 単一源 |
|---|---|
| `plusAllowed`（案内してよい相手か＝存在秘匿）| `resolveUpsellForCustomer().channel === UPSELL_CHANNEL.PLUS` |
| `plusPurchasable`（いま買えるか＝停止判定）| `resolveUpsellForCustomer().plus.purchaseEnabled` |
| `reopenStartsAt`（会員ごとの再募集開始日時）| `loadReopenStart().startsAtIso` |

`rankNotice.js` の中で日付を比べたり販売可否を再計算したりしないこと。
三連複というランクだけで Premium Plus に触れないこと（管理画面で対象外にした会員がいる）。

## 「再開したら自動で表示」が 2 回目以降も働く理由

signature に**会員ごとの再募集開始日時**を含める（`rank:plus_reopened:<startsAtIso>`）。
含めないと 2 回目の再開が既読扱いになり、赤い点が出ない。
クーポンのお知らせが取得日時を含めているのと同じ考え方。

## 金額を持たない

価格・割引額は `promotionOfferCatalog.js` と各商品ページが単一源。
`rankNotice.js` は**案内先の URL と文言だけ**を持ち、金額を書き写さない。

検証: `npm run test:promotions`（`check:safety` に組込済み）

# 連続配信の責務境界（2026-09-08 確定）

> 🚚 **2026-09-18 以降、これは「AK 自作経路の現行実装」**（切替までの説明）。
> prospect 選別の実行は **SendGrid Marketing Campaigns** へ移す（本ファイル先頭 /
> [`MARKETING_PLATFORM.md`](./MARKETING_PLATFORM.md)）。**この表を根拠に自作経路を拡張しない。**
> ⚠️ 下表の「本番は割引 3 本を指定」は**古い**。`MARKETING_SEQUENCE_CAMPAIGN_ID` は
> **未設定が正**（2026-09-15 に本番も未設定へ戻した）。

**「誰がどのシーケンスを進めるか」を取り違えると、動いているのに進まない状態になる。**
詳細な仕様は `astro-site/docs/CAMPAIGN_SEQUENCE.md` §11 が正本。ここでは境界だけを固定する。

| シーケンス | 進める Function | 間隔 | 停止の握り |
|---|---|---|---|
| `campaign-discount-free` / `-light` / `-premium` | `cron-campaign-sequence` | 10 分 | env 3 種 + キャンペーン期間（`enabled`）|
| `free-signup-onboarding`（無料登録者 育成 6 通 / **DRM の入口**）| `cron-campaign-sequence` | 10 分 | 既存 4 ゲート ＋ `MARKETING_DRM_AUTOSTART_ENABLED`（入口）|
| `light-trial-to-premium-sequence`（体験中 6 通）| `cron-marketing-rollout` | 5 分 | 展開状態（Redis）の `stage` / `killed` |
| `light-trial-post-expiry-sequence`（終了後 18 通）| `cron-marketing-rollout` | 5 分 | 同上 |

- `MARKETING_SEQUENCE_CAMPAIGN_ID` に値があると **`cron-campaign-sequence` はその campaign しか進めない**
  （本番は割引 3 本を指定）。体験シーケンスをここへ足しても rollout と二重に進めることになるので**足さない**。
  ⚠️ 一方で **`free-signup-onboarding` はこの Function が担当**するため、
  env に値がある限り**足さないと 1 通も進まない**（`cron-marketing-rollout` は担当しない）
- **判定は 1 か所**: 誰が次に何通目かは `sequenceProgress.js` だけが決める。
  cron・管理画面・dry-run はすべて同じ関数を通る
- **送信経路も 1 本**: 実送信は `marketing-campaign-dispatch` のみ。
  cron はどちらも ScheduledEmails / CampaignDeliveries に積むだけ
- 連続配信が無言で止まる 4 つの原因と、その不変条件は `CAMPAIGN_SEQUENCE.md` §11

# 🚧 DRM（無料登録者 → 有料転換）— **事業目的・ファネル・完成条件（クローズ禁止・常設）**

> **ここが DRM の完成条件の正本。** 他の文書は役割が違う:
>
> | 文書 | 役割 |
> |---|---|
> | **`docs/spec.md`（ここ）** | **事業目的・ファネル・完成条件**（何をもって完成とするか）|
> | `docs/progress.md` 先頭の常設ブロック | **現在地と残作業**（いまどこまで出来ているか）|
> | `docs/decisions.md` | **決定の経緯**（いつ誰が何を決めたか）|
> | `astro-site/docs/DRM_FOUNDATION.md` | **部品の技術仕様**（各モジュールの契約と禁止事項）|
>
> 同じ内容を 2 か所に書かない。完成条件を他の文書へ写した場合は、写した側を消す。

## 1. 事業目的

**メルマガ無料登録者を起点に自動で育成し、段階的に有料へ転換させること。**

> メルマガ無料登録者に対して自動 DRM を実運用し、反応に応じて Light または Premium への
> 有料転換を促し、**Premium 転換後はさらに三連複への次段 DRM まで自動で進む**ことを、
> **実配信で確認できる状態**を完成とする。（2026-09-14 MK 確定）

「一斉に送る仕組みを持つこと」は目的ではない。**反応を見て次の訴求を変えること**が目的。

## 2. ファネル（段は最低でもこの 3 つ）

宣言の単一源は **`astro-site/src/lib/drm/drmFunnel.js`**。
ここの表とコードが食い違ったら、**コードとこの表の両方を直す**（片方だけ直さない）。

各段は **育成（常時稼働・分岐する）** と **オファー（期間限定）** を区別する。
オファーがあるだけでは育成にならない（期間が閉じれば止まるため）。

| 段 | 入口（誰が居るか） | 到達目標（卒業条件） | 育成（常時・分岐する） | オファー |
|---|---|---|---|---|
| 1 | 無料登録者・有料の閲覧権が無い方（`plan:free` / `contract:none` `expired`） | Light / Premium / 三連複のいずれかを購入 | **`free-signup-onboarding`**（6 通・入口自動） | `campaign-discount-free` / `premium-renewal` |
| 2 | Light ご利用中（`plan:light` / 契約有効） | Premium または三連複を購入 | **`light-to-premium-sequence`**（4 通） | `campaign-discount-light` |
| 3 | Premium ご利用中（`plan:premium` / 契約有効） | 三連複（買い切り）を購入 | **`sanrenpuku-upsell-sequence`**（4 通） | `sanrenpuku-offer` / `campaign-discount-premium` |
| — | 三連複まで到達 | **終点。販促しない** | なし | なし |

### 育成に求めるもの（1 つでも欠ければその段は未完成）

1. **連続配信**であること
2. **反応で次の訴求が分岐すること**（`responseRoutes` の宣言 ＋ 分岐が起こり得る構造）
3. **常時稼働**（キャンペーン期間に依存しない）
4. **入口が自動で開く**こと — ⚠️ **これを求めるのは第 1 段だけ**。
   確定仕様は「メルマガ無料登録を起点に DRM が自動開始する」であり、
   後段は**段の遷移**（`drmAutoStart.resolveStageEntry`）で入る

⚠️ **「何通以上」という閾値を仕様として固定しない。** 完成条件は分岐することであって
通数ではない。分岐が起こり得るかは `drmFunnel.canBranch()` が構造から導く
（2 通しかない campaign は、未送信の行き先が線形の次と必ず一致するので分岐できない）。

### 反応層の「購入済み」は campaign ごとに違う

⚠️ 上位商品を案内する段（2・3）では、**宛先そのものが有料会員**である。
「Light か Premium が有効なら購入済み」という既定のままだと、
**宛先全員が反応層 `purchased` に落ちて routing が行き先を作らない**（＝永久に線形）。
反応層の購入判定も停止判定と**同じ単一源**（`sequencePurchaseStop.js`）を使い、
campaign の `stopOnPurchase` 宣言に従う。

### 入口の自動開始（段 1）

`auth-user` が作る無料会員のうち **登録から 14 日以内**の人が `free-signup-onboarding` の
step1 の対象になる。`cron-campaign-sequence` は既定では step1 を自動で撃たないが、
**`sequence.autoStart` を宣言した campaign かつ `MARKETING_DRM_AUTOSTART_ENABLED=true`**
のときだけ、上限つき（1 回 50 名）で入口を開ける。

- **遡って一斉に撃たない**（窓の外は `outside_window` として数える）
- 登録時刻が読めない人は**入れない**（推測しない）
- すでに 1 通でも受け取っている人は**入口に入れない**（二重開始を作らない）
- 既存の 4 ゲートは**そのまま必要**。入口のゲート 1 枚では 1 通も出ない

- **1 人は同時に 1 段にしか居ない**（`resolveFunnelStage` が排他に決める）
- 段が進んだら次段の育成へ繋ぐ（`drmAutoStart.resolveStageEntry`）。
  **期間限定のオファーを自動の入口に代用しない**
- 入口のプランを購入停止シグナルに入れない（段 2 は `light` で止めない / 段 3 は `premium` で止めない）
- 段が判定できない人（`contract: unknown` 等）は**どの段にも入れない**（推測しない）
- 入口のプランを**購入停止シグナルに入れてはいけない**。入れると宛先条件と停止条件が
  一致し、1 通目の直後に全員が恒久停止して 2 通目が永久に出ない（2026-09-08 の障害）

## 3. 完成条件（**実運用**。これ以外を完成と呼ばない）

**次の 6 つがすべて実配信で確認できたときに限り「完成」とする。**

| # | 完成条件 |
|---|---|
| 1 | **無料登録した実アドレス**に対して、実 campaign が**自動で開始**する |
| 2 | 実際にメール配信が**進む**（1 通目だけでなく次の touch まで） |
| 3 | `opened` / `delivered` / `purchased` / `suppressed` / `unknown` 等の**実反応を取得**できる |
| 4 | その反応に応じて**次の touch・訴求が分岐**することを実運用で確認できる |
| 5 | **購入が発生したとき**に段が正しく進む（前段が止まり、次段の育成の対象になる）ことを実運用で確認できる |
| 6 | 上記が**購入停止・配信停止・重複防止・帰属の契約を守ったまま**成立している |

⚠️ **実顧客が実際に購入すること自体は完成条件ではない**（2026-09-14 MK 確定）。
売上や成約件数は事業の成果であって、DRM の実装完成の判定基準にしない。
5 と帰属で見るのは **購入が起きたときに処理が正しいか**であり、
購入が起きるまで「未完成」として保留するものではない。

### 完成条件に**含めないもの**（非ブロッカー）

| 項目 | 扱い |
|---|---|
| **A/B（`variant`）の実運用** | **将来課題・非ブロッカー**（2026-09-14 MK 確定）。`DeliveryKey` は campaign × version × step × 受信者で variant を含まないため、送り分け・帰属・重複防止の設計判断が別途要る。**DRM 完成の残件に数えない** |
| 実顧客の購入件数・売上 | 事業の成果であって実装完成の判定基準にしない（上記） |

### 完成と呼んではいけないもの（過去に取り違えた）

- ❌ 「基盤（純粋関数）がある」
- ❌ 「テストが通る」
- ❌ 「管理画面がある」
- ❌ 「テスト専用のオーバーレイ（合成 campaign）で分岐する」
- ❌ 「実 campaign に宣言を書いた」（**書いただけでは 1 通も出ない**）

⚠️ **2026-08-19 の「DRM 完成・残件なし・クローズ」は、基盤完成のみを意味していた。**
実 campaign による**実運用の完成条件は未達**だった。2026-09-14 にクローズを取り消し、
本節の 6 条件を正本として再定義した。経緯は `docs/decisions.md` の同日分。

## 4. 安全の不変条件（DRM が進んでも 1 つも緩めない）

| 条件 | 単一源 |
|---|---|
| **購入後は販促を止める**（不要な販促を続けない） | `marketing/sequencePurchaseStop.js`（段ごとに「何を買ったら卒業か」を宣言） |
| **配信停止 / ハードバウンス / 苦情 / provider suppression へは送らない** | `resolveSendability` / `providerSuppressed` / `softBounced` |
| **`unknown` を推測で分岐させない** | `drm/drmResponseState.js` → 読めなければ線形（`drm/drmRouting.js`） |
| **`sent` と `delivered` を区別する** | `crm/deliveryMeasurement.js`（3 状態）/ `webhooks/deliveryEventIndex.js` |
| **duplicate send を作らない** | `DeliveryKey`（campaign × version × step × 受信者）＋ 既送 step へは routing しない |
| **帰属は既存契約どおり**（`direct` / `correlated` / `unattributed`） | `drm/drmAttribution.js`・送信経路は決済フィールドへ触れない |
| **DRM に prospect を混ぜない**（相手は無料登録した実 Customers だけ） | `campaign.sequence.audienceSource`（catalog の宣言）→ `campaignSequence.resolveAudienceSource()`。宣言は**狭める方向にしか効かない**（違う出所を求められたら `audience_source_conflict` で 1 件も積まない）|
| **step1 の入口と step2 以降を混ぜない** | 入口は `MARKETING_DRM_AUTOSTART_ENABLED`（**step1 専用**）／step2 以降は共有シーケンスの通常経路。`allowFirstStep` が左右するのは step1 を選べるかだけ |

⚠️ **click は provider 側 tracking が OFF**（有効化するとアカウント全体に掛かり
マジックリンクが壊れる）。したがって `clicked` は**常に未計測**であり `false` ではない。
成立しない条件を route に宣言することは禁止（`validateResponseRoutes` が落とす）。

## 5. 進捗の見かた

- 宣言と実装の整合は `drmFunnel.assessFunnel()` が機械的に答える
  （管理画面 `action:'drm'` の `businessFunnel`）
- ⚠️ `declarationsReady` は**宣言と実装の整合だけ**。本節 3 の 6 条件（実配信の実績）は含まない。
  **`declarationsReady: true` を「完成」と読まない**

# 🚧 メール配信基盤の是正 — **完了条件（クローズ禁止・常設）**

> 🚚 **2026-09-18 で位置づけを更新。** 大量配送は SendGrid へ移すため、
> 完了条件 ①②（自作キューの取りこぼし / 積みかけジョブ）は
> **新規開発の対象ではなく、切替までの安全維持**（不具合修正と安全側の停止）に限る。
> **③（`EmailEvents` に配送イベントが記録されること）は移行後も必要**なので、
> 引き続きこの任務の完了条件として残す（SendGrid Automation からの
> delivered / open / bounce / unsubscribe を AK が受け取れることが前提）。

> **2026-08-28 に完成条件を変更。** 下の 3 つが**すべて**満たされるまで、この任務は
> 「完了」でも「クローズ」でもない。**キュー不具合が直っただけでは完了にしない。**

| # | 完了条件 | 状態 |
|---|---|---|
| 1 | キュー登録が 1 ジョブぶんを取りこぼさない（`50/50` で `queue:unverified` が付かない）| **未達**（実証待ち）|
| 2 | 積みかけジョブ `64230bf3` を 3 段階（repair → preview → promote）で完了させ、送信結果を確認 | **未達** |
| 3 | **`EmailEvents = 0` の原因特定 → 恒久修正 → 本番でイベントが記録されることの確認** | **未達** |

⚠️ **3 を「別件」として先送りしない。** 2026-08-28 の指示で**この任務の完了条件に含めた**。
原因が分かっただけ・修正しただけでは足りず、**本番で実際に行が増えることまで**確認する。

## 3 の現時点の観測（read-only・2026-08-28）

「未有効化」ではなく「**本来有効なのに 0 件**」＝ 異常。

| 項目 | 実測 |
|---|---|
| `EMAIL_EVENT_LEDGER_ENABLED` | **`'true'`**（Phase 1b の gate は開いている）|
| SendGrid Event Webhook | **`enabled: true`** / url = `…/.netlify/functions/sendgrid-webhook` |
| 有効イベント | delivered / open / bounce / dropped / spam_report / unsubscribe = ON |
| `SENDGRID_WEBHOOK_VERIFICATION_KEY` | **設定あり**（`sendgrid-webhook.js` が読むのはこの名前。`SENDGRID_WEBHOOK_PUBLIC_KEY` は未使用）|
| Phase 1c / 1d の実装 | **main に存在**（`custom_args` 刻印 / `emailEventDeliveryIndex.js`）|
| 署名なし POST | **403**（fail closed は生きている）|
| **`EmailEvents` 行数** | **0** |

最有力の仮説は**署名検証 NG で全イベントが 403**（SendGrid 側の鍵と env の値が食い違っている）。
⚠️ `EMAIL_EVENT_LEDGER.md` の「**1b 未実施**」は**古い記述**（env は既に `true`）。正本の更新が要る。

## 別件として残す（この任務の完了条件ではない）

- `campaign-discount-free` の queued 1 件（`recbJkJhUaZM2YMif`）… ジョブは SENT 完了済みで
  送信経路が無い取り残し。**現状維持**

---


---

## ⚠️ 積みかけジョブの 3 段階（2026-08-27 の自動送信事故の恒久対策）

**事故**: `campaignJobRepair` が不足行を補完したうえ **`queue:unverified` まで外した**ところ、
`cron-marketing-rollout`（`schedule '*/5 * * * *'`）が dry-run で `willSend > 0` を見て
`marketing-campaign-dispatch-background` を起動し、**100 通が自動送信**された。
provider 実績も 100 件すべて `delivered`。

**原因**: 「行を揃える」と「送ってよい状態にする」を **1 操作にまとめていた**。
`queue:unverified` は dispatcher が送信前に見る**最後の栓**で、外す＝5 分以内に送られる。

### 安全境界（この順序を崩さない）

| 段 | 操作 | すること | 自動 dispatch |
|---|---|---|---|
| ① | `campaignJobRepair` | 不足行の補完**だけ**。**印は絶対に外さない** | **不能** |
| ② | `marketing-campaign-dispatch`（`dryRun:true`）| 印を保持したまま `preview` を返す | **不能** |
| ③ | `campaignJobPromote` | **印を外すだけ**（＝送ってよいと決める操作）| 以降は通常どおり |

- ①は `promoteVerifiedJobs` / `clearUnverified` を**呼べない**（guard テストで固定）
- ②の `preview` は `dryRun` のときだけ。**`willSend` は 0 のまま**なので
  cron（`readWillSend`）の判断は 1 ミリも変わらない。`wouldSend` / `wouldSkip` /
  `skipByReason` / `previewFingerprint` を別フィールドで返す
- ③は **jobId ＋ expectedWillSend ＋ previewFingerprint ＋ 確認文字列**を必須にし、
  直前に同じ dispatcher で preview を取り直して**件数と指紋の両方**を突き合わせる。
  どちらか違えば **409 で何も変更しない**

### なぜ件数だけでは足りないか

`expectedWillSend` の一致だけでは「**誰に**送るか」の変化を検出できない。
100 → 100 のまま**中身が 1 人入れ替わる**（配信停止した人が抜け、別の人が入る）ケースを通す。
`previewFingerprint` は **送信候補の `DeliveryKey` 集合 ＋ 除外理由**から作るので、
件数が同じでも中身が違えば変わる。**材料にアドレスは使わない**。

### promote の前提（1 つでも欠けたら何もしない）

配信行が **100/100 揃っている** / ジョブが **PENDING** / **`queue:unverified` が付いている** /
**1 通も送信済みでない**。

### 解除後に何が起きるかを必ず見せる

`campaignJobPromote` の応答には `rollout.rolloutEnabled` / `dispatchEnabled` /
`autoSendPossible` と「**解除すると cron により自動送信され得ます**」を含める。
`rollout`（read-only）にも **`killed` / `stage` / `alwaysArmed` / `armedFor` / `pendingJobIds`**
と env ゲートの boolean を出す（今回、これらを事前に確認する経路が無かった）。

⚠️ **通常の rollout 自動配信仕様・live dispatcher の契約は一切変えていない。**


---

# Project Specification

本書は `analytics-keiba` リポジトリの **仕様の正本（canonical）** である。

**正本の役割分担（重要）**

| 文書 | 役割 | 正本の範囲 |
|---|---|---|
| `docs/spec.md`（本書） | 仕様の正本 | リポジトリ全体の責務境界・アーキテクチャ・完成条件・禁止事項 |
| `CLAUDE.md` | 運用ルールの正本 | AI 作業ルール・恒久ルール・安全条件。本書と重複する箇所は **CLAUDE.md の記述が優先** |
| `astro-site/docs/*.md` | 各ドメイン詳細仕様の正本 | 予想ロジック / 認証 / 決済メール / Premium Plus / safety checks 等の詳細 |
| `docs/*.md`（既存） | 個別方針・履歴 | UI 横断ポリシー、会員階層、決済手段、保守履歴、穴馬抽出タスク計画 |
| `docs/progress.md` | 進捗の正本 | 現在地・残作業 |
| `docs/decisions.md` | 設計判断の正本 | 採用済み判断とその根拠 |

本書は既存文書を **置き換えない**。詳細は各ドメイン文書を参照し、本書は境界と全体像のみを定義する。

> **重要**: `docs/spec.md` / `docs/progress.md` / `docs/decisions.md` の 3 文書は PR #143 で新設された、
> それぞれ仕様 / 進捗 / 設計判断のリポジトリ正本である。
> `CLAUDE.md`（運用ルールの正本）と `astro-site/docs/*.md`（各ドメイン詳細仕様の正本）は
> それ以前から存在する既存の正本であり、本 3 文書はこれらを置き換えない。

---

## 1. Purpose

南関競馬（NANKAN）と中央競馬（JRA）を統合した **AI 予想コンテンツの Web 配信＋会員課金プラットフォーム**。

- 本番 URL: `https://analytics.keiba.link/`（`CLAUDE.md` §本番 URL ルール）
- 旧ドメインからの移行途上（`README.md` は「移行中」表記のまま。301 切替の完了状況は 未確認）

このリポジトリは **予想データの「消費側・表示側・課金側」** である。予想データの生成・入力そのものは行わない（§3 参照）。

## 2. Responsibilities

証拠に基づき、本リポジトリが担う責務は以下。

1. **予想データの取込（consumer）**
   - `keiba-data-shared-admin` からの `repository_dispatch`（`prediction-updated` / `prediction-jra-updated` / `nankan-results-updated` / `jra-results-updated`）を受け、GitHub Actions で取込む。
   - 取込スクリプト: `astro-site/scripts/importPrediction{,Jra}.js` / `importResults{,Jra}.js` / `importResultsJraSanrenpuku.js` / `importHorseHistoriesJra.js` / `importRecentHorseHistoriesNankan.js` / `importEntriesNankan.js` / `importFeatureScores.js` / `importComputer.js`
   - 出力先: `astro-site/src/data/archive{,Jra}.json` / `archiveResults{,Jra}.json` 等（リポジトリへ自動 commit / push）
2. **予想の加工・役割決定・買い目生成**
   - `analyticsScore = computerIndex×0.5 + featureScore×0.3 + markScore×0.2` によるデータ主導の本命/対抗/単穴決定（詳細正本: `astro-site/docs/PREDICTION_LOGIC.md`）
   - メインレース買い目は **一方向馬単「本命→相手5頭」= 最大5点**（`astro-site/src/utils/mainRaceBetting.js`）
   - 抑え/不要馬判定の単一源: `astro-site/src/utils/osaeClassification.js`
   - 特徴量算出: `astro-site/src/utils/featureScores.js`
3. **Web 配信（Astro 5 SSR / Netlify）**
   - 4 領域（JRA free / JRA premium / NANKAN free / NANKAN premium）＋ light 系を含む計 6 経路（`docs/ui-cross-plan-regression-policy.md`）
   - アーカイブ / 実績ショーケース / 穴馬抽出 / Premium Plus 等の周辺ページ
4. **会員認証・アクセス制御**
   - マジックリンク方式ログイン（`/login` → SendGrid → `/auth/verify`）。詳細正本: `astro-site/docs/AUTH_LOGIN.md` / `AUTH_SESSION_DESIGN.md`
   - `AccessControl.astro` によるプラン別出し分け
5. **課金・入金確認フロー**
   - 現行の主導線は **銀行振込**（`docs/PAYMENT_SYSTEM.md`）。判定の単一源は `astro-site/src/lib/payments/bankPaymentFlow.js`
   - 入金確認メール v2（状態機械 + worker + reconciler）を設計・実装中。詳細正本: `astro-site/docs/PAYMENT_EMAIL_V2.md`
6. **恒久ルールの CI 強制（safety check）**
   - `.github/workflows/safety-check.yml` と `npm run check:safety`。詳細正本: `astro-site/docs/SAFETY_CHECKS.md`

## 3. Non-responsibilities

以下は **本リポジトリの責務ではない**。混同して実装を持ち込んではならない。

- **予想データの入力・管理 UI**: `keiba-data-shared-admin`（`/admin/computer-manager` = 予想本体、`/admin/race-data-importer` = 補完情報）が担う。
- **共有データストアの管理**: `keiba-data-shared`（`{cat}/predictions/computer/...` / `{cat}/racebook/...` の格納先）。本リポジトリは読み取り consumer。
- **`keiba-intelligence` の実装・修正**: 2026-05-23 以降 **別サービスとして独立運用**。本リポジトリのロジック修正を自動横展開しない（`CLAUDE.md` §keiba-intelligence との関係）。
- **予想ロジックの ML モデル学習・推論基盤**: 本リポジトリの予想は取込済みコンピ指数＋特徴量スコアの決定論的合成であり、モデル学習は行わない。
- **dispatch の発火判断**: ペア揃いガードは入力側（admin）の `netlify/lib/pair-guard.mjs` が担う。本リポジトリ側は取込側の追加防御のみ。
- **メルマガ配信基盤そのもの**: SendGrid Marketing Campaigns が担う（本リポジトリは連携のみ）。

## 4. Current Architecture

```
keiba-data-shared-admin（入力 UI）
  │ [ペア揃いガード] racebook + computer 両方が揃ったときのみ発火
  ↓ repository_dispatch
.github/workflows/import-*.yml（本リポジトリ）
  │ [中身 date 検証ガード] ファイル名日付ではなく中身 date が一致するもののみ採用
  ↓
astro-site/scripts/import*.js
  ↓
astro-site/src/data/archive{,Jra}.json ほか（自動 commit / push）
  ↓
Netlify 自動ビルド → https://analytics.keiba.link/
```

### ディレクトリ構成

| パス | 内容 |
|---|---|
| `astro-site/` | メインサイト（Astro 5 SSR + Netlify adapter）。ビルド base |
| `astro-site/src/pages/` | ページ（free/light/premium × JRA/NANKAN、archive、premium-plus 等） |
| `astro-site/src/lib/` | 純粋ロジック層（auth / payments / entitlements / darkHorse / sanrenpuku / pricing / premiumPlus 等） |
| `astro-site/src/utils/` | 予想ロジック（featureScores / osaeClassification / mainRaceBetting / adjustPrediction） |
| `astro-site/src/data/` | 取込済み予想・結果 JSON |
| `astro-site/netlify/functions/` | Netlify Functions（認証・決済・admin・canary 等） |
| `astro-site/scripts/` | 取込スクリプト・検証スクリプト（`check-*` / `verify-*`） |
| `nankan-stripe-integration/` | 決済連携（Stripe / Supabase）。仕様は `nankan-stripe-integration/docs/stripe-spec.md` |
| `.github/workflows/` | 取込・検証・安全チェックの自動化 |

### ビルド・デプロイ

- `netlify.toml`: base `astro-site` / publish `dist` / command `npm run build` / `NODE_VERSION=22`
- `npm run build` = `validate:archive` → `astro build` → `scripts/prune-ssr-function-data.mjs`（SSR Function 250MB 上限対策）
- `netlify.toml` に旧 URL → 新 URL の 301 リダイレクト群（予想ページ再編・アーカイブ階層統一）

### GitHub Actions（`.github/workflows/`）

`import-on-dispatch.yml` / `import-results-on-dispatch.yml` / `import-computer-on-dispatch.yml` / `import-entries-nankan-on-dispatch.yml` / `import-feature-scores-on-dispatch.yml` / `import-horse-histories-on-dispatch.yml` / `import-horse-stats-nankan-on-dispatch.yml` / `import-recent-horse-histories-nankan-on-dispatch.yml` / `import-prediction-daily.yml` / `import-results-jra{,-daily}.yml` / `import-results-nankan-daily.yml` / `archive-sync.yml` / `auto-sync-check.yml` / `check-publish-drift.yml` / `safety-check.yml`（`disabled/` 配下に無効化済みのものあり）

> **`verify-archive-sync.yml` は 2026-08-31 に `disabled/` へ退避した。** この監視の正本は
> keiba-intelligence 側で、本リポジトリのものは初期化コミット `6a7906ce`（2026-04-12）で入った
> コピー。送信スクリプトも SendGrid secret も本リポジトリに無く、アラートを一度も送れていなかった
> （96 success / 4 failure、failure 4 件はすべてアラート条件が立った回）。
> shared の結果欠落は KI 側が検出・通知し、本リポジトリ自身の archive 未反映は
> `archive-sync.yml`（Self-healing）と `auto-sync-check.yml`（Fallback）が自己修復する。
> `astro-site/scripts/checkArchiveCoverage.mjs` とそのテストは残置。

Concurrency Group: 南関 `archive-nankan-update` / JRA `archive-jra-update`。

## 無料コンテンツの 2 層構造（2026-08-19 確定 / 実装未着手）

無料ユーザー向けのコンテンツは **目的の異なる 2 層**に分ける。1 ページに両方を担わせない。

| 層 | ページ | 目的 | 買い目 |
|---|---|---|---|
| **第 1 層: プレビュー** | `/free-prediction/{jra,nankan}`（既存） | **有料版の内容・価値を見せる**サンプル | 出さない（ダミーのモザイク表示のみ）|
| **第 2 層: 日常利用** | **新規ページ（URL・名称 未確定）** | 無料ユーザーが**毎日訪れて実際に使う** | **出さない**（無料専用の買い目も作らない）|

### 第 1 層 `/free-prediction/` = **有料版のプレビュー**（2026-08-20 位置づけ変更）

> 2026-09-27 MK 確定: 主目的は**有料転換**。無料会員獲得の主入口ではない（主入口は `/free/`）。
> 無料登録 CTA を強く足して有料 CTA と競合させない。役割の正本は本書冒頭の節。

**2026-08-20 に MK が位置づけを変更した。** `/free-prediction/` は「無料予想」ではなく
**有料版のプレビュー**である。これに伴い次を確定した。

- **無料登録による全頭解放 CTA を撤廃**した（`locked-free` / 「無料登録で全頭を見る」）
- **解放ゲート自体も撤廃**し、**未登録でも出走全頭と ○▲△ が見える**
- 残る CTA は**有料 1 枚のみ**。2 枚並び前提のレイアウトをやめ、1 枚を主役に据えた
- **ページ上部にプレビューバナー**を置く（`header-section` 直後・会場タブより前）。
  CTA まで読まないと位置づけが分からない状態にしない。各レースの CTA 横の注記も残す
- **有料項目のマスクは従来どおり維持**（`pt` / AI総合指数 / 役割 / 買い目）

> ⚠️ CTA だけを消してゲートを残すと、**未登録は◎ 1 頭しか見えないのに解除手段が無い**
> 壊れた状態になる。**CTA とゲートは必ずセットで扱う**こと。

対象は `/free-prediction/{nankan,jra}` の 2 ページ。旧レイアウトの
`free-prediction-urawa` / `free-prediction-funabashi` / `free-prediction/jra/[date]` /
`JraVenuePanel.astro` は**今回の対象外**（現行導線から外れているため）。

検証: `npm run test:free-viewpoints`（`freePreviewCta.guard.test.mjs`）。

無料へ渡してよい範囲の単一源は `astro-site/src/lib/freePublicView.js` の
`buildFreePublicRows()`。この DTO には **pt / AI総合指数 / 役割 / 特徴量重要度 /
評価ポイント / 買い目を入れない**（静的 HTML に実値を焼き込まないため）。

| 無料へ出している（公開事実 + 上位 4 頭の印）| 有料限定（DTO に含めない）|
|---|---|
| 馬番 / 馬名 / 騎手 / 厩舎 / 斤量 / 枠 / 父 / 性齢 / 過去走 / 通算成績 | `pt`（累積スコア）|
| 印 ◎本命 / ○対抗 / ▲単穴 / △連下最上位（上位 4 頭のみ）| AI総合指数（`computerIndex` / `sourceComputerIndex` 由来）|
| レース詳細（距離 / 頭数 / 発走時刻）| 特徴量重要度・評価ポイント |
| | ▲単穴 / △連下 / 抑え / 不要馬 の役割 |
| | 買い目（`bettingLines`）|

**2026-08-20 以降は登録の有無にかかわらず ○▲△ と全出走馬が見える**（ゲート撤廃）。
**買い目は誰にも解放しない。**

### 第 2 層（新規・未実装）の確定条件

1. `/free-prediction/` とは**別の新規ページ**として作る（既存ページの改修ではない）。
   `/free-prediction/` は有料版プレビューとして維持し、第 2 層と**分離する**。
2. **買い目を表示・返却しない。** 無料専用の 5 点買い目を新設する案も**不採用**。
3. 対象は **全レース**。「買い目以外で無料でも実際に役立ち、毎日見に来る価値がある情報」を出す。
4. **独立した新しい未検証の予想モデルを勝手に作らない。**
   既存の `pt` / 指数 / 役割 / 特徴量を**複合的に使った派生指標・分類・説明文は禁止しない**
   （具体的な算式・表示項目は未確定）。
5. **`/free-prediction/` のプレビュー価値を毀損しない。**
6. **Light / Premium の有料価値を毀損しない。**
7. URL・名称・具体的な公開項目・計算式は **未確定**（調査 → 比較 → MK 決定）。
   **調査段階で新しい表示項目・計算式を確定仕様にしない。**

### 有料情報の扱い（**直接公開は禁止 / 非公開入力としての利用は検討可能**）

`pt`（累積スコア）/ AI総合指数 / 役割 / 特徴量 は **第 2 層でも公開しない**。
ただし **利用そのものを禁止するものではない**。

| | 可否 |
|---|---|
| これらの値を**そのまま画面・API へ出す** | **禁止** |
| 名称変更・数値の丸め・ランク化など、**元の有料情報を実質そのまま開示するだけ**の加工 | **禁止** |
| これらを**非公開の内部入力**として使い、無料ユーザーに役立つ**別の情報へ加工・変換**して出す | **検討可能**（採否は MK 決定）|

「別の情報」と言えるかの判定は、**元の値を推測・復元できないこと**を条件とする
（1 対 1 対応・単調変換・順位そのものの開示は「実質そのまま」に当たる）。
本節は**方針のみ**を定め、**具体的な表示項目・計算式は確定仕様にしない**。

### 却下済みの案（**再提案しない**）

| 案 | 判定 |
|---|---|
| **前日の答え合わせ（AI印 × 実着順）** | **却下**（2026-08-19 MK 決定）。第 2 層の候補から外す |
| 無料専用の 5 点買い目を新設 | 不採用 |
| `/free-prediction/` の解放範囲を広げて第 2 層を兼ねる | 不採用 |

### 第 2 層の無料会員特典（2026-08-20 確定）

**登録特典＝拡張版 `/race-viewpoints/`**（自動付与）。開くのは**公開事実だけ**で、
買い目 / `pt` / AI総合指数 / 役割 / 特徴量は**登録しても出さない**。

| 特典 | 単一源 |
|---|---|
| 出走間隔 / 馬体重の増減 / 条件変化の履歴 / 同条件馬の横比較 | `src/lib/freeViewpoints/memberExtras.js` |

**守ること**:

- **いま公開しているものを引っ込めてゲートにしない**（追加分だけをゲートにする）
- `/free-prediction/` と重複する情報を特典にしない（未登録から迂回できるため）
- ゲートは**クライアント側の soft gate**。公開事実にのみ使い、**有料情報には使わない**
- 「登録すれば買い目が見える」と読める文言を書かない

検証: `npm run test:free-viewpoints`（`memberExtras.test.mjs` / `memberGate.guard.test.mjs`）。

#### 休み明け / 叩き◯戦目 の定義（2026-09-01 改定）

単一源は `src/lib/freeViewpoints/memberExtras.js` の 2 定数。**ここ以外に閾値を持たない。**

| 定数 | 値 | 意味 |
|---|---|---|
| `LAYOFF_DAYS` | **60**（= 2ヶ月） | この日数以上空いたら「長い休み」 |
| `CAMPAIGN_MAX_GAP_DAYS` | **42**（= 中6週） | 「続けて使っている」と言える間隔の上限 |

判定（`calcLayoffRun`）:

1. **今日 ← 前走 が `LAYOFF_DAYS` 以上** → 🏖 **休み明け**（＝復帰初戦 / `nth: 1`）
2. それより前に長い休みがあり、**その休み以降の各間隔がすべて `CAMPAIGN_MAX_GAP_DAYS` 以内**
   → 🔁 **叩き◯戦目**（`nth` = 休み明けから数えた走目）
3. 長い休み以降に `CAMPAIGN_MAX_GAP_DAYS` を超える間隔が 1 本でもある → **`null`（チップを出さない）**
4. 持っている過去走（最大 5 走）の範囲に長い休みが無い / 日付欠け / 並び破綻 → **`null`**

**なぜ 3 が要るか（2026-09-01 の実例）**: 2026-09-02 大井 11R ③ティントレットは
1/14 →(91日)→ 4/15 →(70日)→ 6/24 →(70日)→ 9/2 というローテーション。
旧実装（`LAYOFF_DAYS = 84`・間隔を見ない）では**「叩き3戦目」**と表示されたが、
各走 70 日ずつ空いており「続けて使って仕上げている」実態ではない。
新実装では **今日の 70 日が 60 日以上なので「休み明け」**になる。
仮に閾値だけ下げて 3 を入れないと、「70 日おきに走る馬が叩き2戦目」という同型の誤表示が残る。

**`null` は「休みではない」ではなく「判定しない」。** 断定できないときは何も出さない（fail-closed）。
`calcInterval` の `休養明け（中◯週）` ラベルも同じ `LAYOFF_DAYS` を使うので、
2 つのチップの意味は常に一致する。

回帰テストでティントレットの実データ（`nankan/horseStats` 2026-09-02 OOI R11 の実日付）を固定している。

判断の根拠と不採用案は `docs/decisions.md` §2026-08-19（無料コンテンツを 2 層に分ける）が正本。
進捗・残作業は `docs/progress.md` の該当ブロックが正本。

### 第 2 層の実装（2026-08-19 / 仮 URL・仮名称のまま実装）

> 2026-09-27 MK 確定: `/free/` は**現在の無料予想本体であり、無料会員獲得の主入口**（本書冒頭の節が正本）。
> 一般ユーザー向けの UI は 2026-09-27 に確定・実装（PR #600）。下の「`/free/` の初期表示 = 全レースの予想一覧」が正本（PR #597・#598 は MK 目視で不採用）。

無料ユーザー向けに、**全レース一覧＋各レースの短い見どころ**を出す。
出すのは**出走馬の近走（前走の会場・距離・騎手）から数えたレース単位の傾向**だけで、
買い目・`pt`・AI総合指数・役割・特徴量は**出力にも入力にも使っていない**。

| | |
|---|---|
| URL | `/race-viewpoints/{jra,nankan}/`（**2026-08-20 に nav 掲載・`noindex` 解除**。nav / フッター / トップページでの呼び名は「**無料予想**」。URL 名称そのものは未確定で、変更する場合は 301 リダイレクトが要る）|
| 判定の単一源 | `astro-site/src/lib/freeViewpoints/raceViewpoints.js`（純粋・I/O なし）|
| しきい値の単一源 | `astro-site/src/lib/freeViewpoints/thresholds.js`（**凍結値**）|
| 文言の単一源 | `astro-site/src/lib/freeViewpoints/copy.js`（**仮文言**・有限集合）|
| データ源 | 南関 = `horseStats/nankan`（**馬番**結合）／ JRA = `horseHistories/jra`（**馬名**結合・`lib/jra/horseHistoryJoin.js`）|
| 検証 | `npm run test:free-viewpoints`（`check:safety` と CI 個別 step に組込済み）|

#### 2 つのレイヤーを混同しない

- **絶対タグ**: JRA / 南関それぞれの**カテゴリ全体の分布**が基準。意味が日替わりしない
- **当日相対**: **その会場のその日**の中での順位。意味はその日限り。3 つだけ出す

#### しきい値（凍結値 / 変更は測り直し＋テスト更新＋docs 更新が必須）

母集団は「通常タグ判定に進めるレース」＝**全頭照合できて過去走があるレース**。
南関 660 レース（2026-06〜08）／ JRA 753 レース（2026-05〜08・`(地)`/`(外)` 照合修正後）。

| 指標 | 南関 `[p20, p80]` | JRA `[p20, p80]` |
|---|---|---|
| 距離替わり | `[0.14, 0.57]` | `[0.19, 0.62]` |
| 初コース | `[0.00, 0.15]` | `[0.25, 0.79]` |
| 乗り替わり | `[0.25, 0.56]` | `[0.44, 0.79]` |
| 近走の比べやすさ | `[0.33, 0.78]` | `[0.00, 0.43]` |

- **`MIN_HORSES = 3`**（全次元共通）。1〜2 頭でタグが立つのは**南関の初コースだけ**で、
  3 頭を課すと該当 134→60 件・**−1 頭で判定が変わる率 57% → 3%**
- **`REQUIRED_COVERAGE = 1.0`**（JRA は全頭照合できたレースだけ通常判定）。
  実測で全頭照合が **98.6%** あり、しきい値を下げる動機が無い
- p85 / p90 は**安定性を改善しなかった**ためタグ数を確保できる p20/p80 を採る

#### レースの状態は 4 つ（混同しない）

| 状態 | 意味 |
|---|---|
| `tagged` | 通常判定できて突出があった |
| `neutral` | 通常判定できたが突出なし → **中立文（1 つの意味に固定）**。弱いシグナルを別文言にしない |
| `no-history` | **全頭照合済みで**近走が 1 頭も無い（新馬戦など）|
| `unmatched` | 近走を照合しきれていない（**準備中**。未出走とは別物）|

個別フィールド（今日の距離など）だけ欠けた場合は、**そのフィールドに依存するタグだけ**落とす（縮退）。

#### 2026-08-19 ユーザー目視で新たに確定した仕様

初回 Preview を MK が目視した結果、**修正前は NG**。以下を確定仕様とする。

1. **単調な青＋白の UI をやめ、意味別の多色 UI にする。**
   **タグ種別 / 当日相対 / 中立 / データなし・準備中**を視覚的に区別する
   （グリーン・レッド・パープル・イエロー等。**exact な色番号は未確定**）。
   **色だけに依存せず、文字とアイコンでも意味が分かること。** contrast / accessibility を確保する。
2. **`<details>` を開いた状態が一目で分かること。** 背景・border・summary アイコン等を
   開閉で変化させ、**開いていることが識別できる class / 状態**を持たせる。
3. **別ページへ誘導するだけの薄いページにしない。**
   各レース詳細の中に**そのレースの出走馬と無料公開可能な印**を直接出す。
   さらに各馬について、このページで使っている**公開事実由来の条件変化**
   （距離替わり / 初コース / 乗り替わり / 前走と近い条件）を**馬単位**で示し、
   「**なぜこのレースが◯◯多めなのか**」を出走馬レベルまで辿れるようにする。
4. **買い目はこのページに出さない。`pt` / AI総合指数 / 役割 / 特徴量も公開しない。**
   **有料専用情報の逆算につながる表示も追加しない。**（3 を満たすために緩めない）
5. **`/free-prediction/` への CTA の役割を変える。**
   「出走馬・印を見る →」ではなく、`/free-prediction/` が**有料版プレビュー**である性質を活かし、
   **買い目は有料版で確認できる**ことを伝える導線にする（最終コピーは未確定）。
6. **このページ単体で「今日の全レースを眺める価値がある」情報密度にする。**
   1 文の説明だけで終わらせない。

**無料公開してよい範囲は変えない。** 出せる印は
`src/lib/freePublicView.js` の `buildFreePublicRows()` が返す範囲＝
**上位 4 頭の印（◎本命 / ○対抗 / ▲単穴 / △連下最上位）と公開事実**のみ。
DTO に `pt` / AI総合指数 / 役割 / 特徴量 / 買い目は含まれない。

> ⚠️ **未決**: `/free-prediction/` は ○▲△ を**無料登録後**に開く導線を持つ。
> 本ページは認証を持たないため、同じ印を**未登録でも見せる**ことになる。
> 無料登録の動機に影響しうるため、**印の出し方（◎のみ / 上位4頭）は MK 判断事項**として残す。

#### 未確定（MK 目視確認が必要）

**ページ名称・最終コピー**は未確定（実装は仮文言）。
2026-08-20 に MK 判断で **nav 掲載（独立トップ項目「🔍 レースの見どころ」）と `noindex` 解除**を実施した。
URL を変える場合は **301 リダイレクトが必要**になる点に注意。

### `/free/` の初期表示 = 全レースの予想一覧（2026-09-27 MK 確定）

判断の根拠は `docs/decisions.md` 2026-09-27。上から次の順に並べる。

| 位置 | 出すもの |
|---|---|
| 上部（最小・**囲まれた 1 枚のカード**）| 無料予想 / 対象 / 日付 / 今日ぶんでない場合だけ鮮度注記 / 「印は無料・買い目は有料版」。副題「今日のレースの見どころ」は出さない（2026-09-27 MK で不採用）|
| 全レース一覧（主役）| 会場見出しは会場名＋範囲（例「阪神 1R〜12R」。「阪神 12R」のように最終レース番号に見える書き方をしない）。各行 = 発走時刻・R・レース名・`[メイン]`・◎馬番＋馬名・○▲△馬番・`詳細 ▾`（開いている間は「閉じる」）。**行全体が `<summary>`**。行はネイビー／シアン系のガラス調カードで、開閉とも同じ色相（開いた状態は輪郭を少し明るく・背景を少し濃く）。**左端の強い色帯は付けない** |
| 「詳細」の中 | 距離・頭数、条件タグとその説明、見どころの文、照合注記、出走馬と条件変化・前走、無料会員の追加情報、有料版の案内、閉じるボタン |
| 各会場の一覧の後 | 会場内の見くらべ（折りたたみ）|
| 一覧の後 | 無料登録の案内 1 つ（未登録のみ）→ 見どころの読み方（説明・使い方・かんたん表示・凡例／折りたたみ）→ 有料版の実績バナー |

**見た目（2026-09-27 MK 確定）: ページ全体をガラスモーフィズムで統一する。** 上部カード・会場タブ・会場見出し・
レースカード（閉／開）・詳細内のブロック・折りたたみ・登録案内・有料案内・印・ラベル・文字まで同じデザイン言語
（深いネイビー〜ブルーの半透明・ガラスの境界線・軽いぼかし・控えめな shadow）。開閉差は色相でなく強弱で表す。
可読性を優先し、◎○▲△ と操作文字（詳細／閉じる）は埋もれさせない。意味別のタグ色は色相として残す。
共通トークンは `RaceViewpointsBoard.astro` の `.rvb` に置いた `--g-*` 変数（単一源）。
**文字・印・ラベルも同じ色設計（2026-09-27 MK 確定）**: 純白主体をやめ、階層別パレット `--t-*`（単一源・同じ `.rvb`）を使う。
見出し＝明るいアイスブルー / 馬名・レース名＝frost の青白 / 時刻・補助＝ブルーグレー / 日付・注記＝淡いブルーグレー /
操作文字＝シアン寄り。◎○▲△ は小さなガラスのチップ（◎は赤系＋淡い glow、○▲△ はシアン〜ブルー）。
小さい文字は透明度ではなく色味でガラス感を出し、コントラストを落とさない。

| 守ること | 単一源 / 検証 |
|---|---|
| 上部にメインレース専用枠を作らない。メインは一覧の `[メイン]` だけ | `listFirst.guard.test.mjs` |
| 印は公開 DTO の `headlineMark` だけ。○▲△ は馬番のみ・馬名は ◎ だけ | `src/lib/freeViewpoints/listView.js` / `listView.test.mjs` |
| メインレース判定は会場ごとのレース数（`race-config.js` の `getMainRaceNumber`、無ければ最終レース）| `listView.js` |
| 初期表示に条件タグ・説明・記号を出さない。分析は削除せず「詳細」の中 | `listFirst.guard.test.mjs` |
| 登録 CTA（`/free-signup/`）はページに 1 つ、一覧の後ろ。詳細内は短い案内だけ | `listFirst.guard.test.mjs` / `memberGateStrength.guard.test.mjs` |
| 長いレース名でもスマホ幅を超えない（一覧 grid の列は `minmax(0, 1fr)`、行の子に `min-width:0`、レース名は 1 行で「…」省略）| `listOverflow.guard.test.mjs` |
| 行の開閉は details / summary の既定動作（`preventDefault` しない・`:focus-visible` を出す）| `listFirst.guard.test.mjs` / `accordionClose.guard.test.mjs` |

### `/results-showcase/` との関係（既存の例外を変えない）

`/results-showcase/{jra,nankan}` は **前日確定分**のメインレース 5 点を無料公開している
（詳細正本: `astro-site/docs/RESULTS_SHOWCASE.md`）。これは既存の意図的な例外であり、
本節はこれを変更しない。**当日分の買い目を無料へ出さない**という区別を維持する。

## マーケティング配信の運用（admin / 2026-08-02 完成）

管理画面 `/admin/premium-plus-eligibility` の「顧客マーケティング」タブだけで、
**対象選択 → 確認 → キュー登録 → 状況確認 → 取消**まで完結する。
送信経路は `marketing-campaign-dispatch` の **1 系統のみ**。

### 操作の流れ

| # | 操作 | 画面 | 副作用 |
|---|---|---|---|
| 1 | 顧客を選択（segment / checkbox）| 顧客マーケティング | なし |
| 2 | キャンペーンを選び **dry-run** | 施策パネル | **なし**（対象・除外・除外理由・planFingerprint を確認）|
| 3 | 最終確認 → **送信キューへ登録** | 確認モーダル | `ScheduledEmails`(PENDING) + `CampaignDeliveries`(queued)。**メールは出ない** |
| 4 | **送信状況・取消** で状態を確認 | 送信状況モーダル | なし |
| 5 | 必要なら **PENDING を取消** | 同上 | `ScheduledEmails`→CANCELLED / **queued の配信行だけ** →cancelled |
| 6 | dispatcher を実行（人が叩く）| API | **実メール送信**（gate が両方 true のときだけ）|

### 画面の操作順（Step 1〜6 / 2026-08-02）

管理画面は**押せる順にしか進めない**。判定は単一源 `src/lib/marketing/marketingConsoleFlow.js`。

| Step | 内容 | 次へ進む条件 |
|---|---|---|
| 1 | 対象顧客を絞り込む（常時 4 条件 + 詳細条件は折りたたみ・適用中件数とクリアつき）| 取得済み顧客がいる |
| 2 | 顧客を選択（**表示中を全選択**が主操作／全顧客選択は控えめ／送信不可は選択不可＋理由）| 1 名以上 |
| 3 | キャンペーンを選ぶ（**通常配信と運用テスト専用を分離**・カードに version / 対象条件 / 実績 / 再送可否）| 選択済み |
| 4 | 送信対象を確認（dry-run）| 送信対象 ≥ 1 |
| 5 | キュー登録 → 送信直前の確認 → 最終送信 | 各段の確認が最新であること |
| 6 | 送信状況・取消・結果確認 | — |

- **dry-run の結果は、選択・条件・キャンペーンのどれかが変われば失効**する（指紋で判定）。
  失効したらキュー登録は押せず、再確認が必須。
- 追従バーに「選択人数 / キャンペーン / 確認状態 / gate / 次の操作」を常時表示する。
- 最終送信は**二段階確認**（内容ダイアログ ＋ 送信予定人数の入力）。
  確認内容には campaign/version・対象人数・除外人数・gate・取消できる段階・
  送信後は取消不可・二重送信防止・**実メールが届くこと**・一般顧客かテスト受信者かを必ず含める。
- 送信後は直前確認を破棄する（もう一度確認しない限り再送ボタンは開かない）。
- 通知は内容別（成功 / 注意 / エラー）で、エラー時は「何が起きたか」と「次に何をするか」を出す。

### 管理画面の配色ルール（2026-08-02）

暗い画面の中で「次に押すもの」「危ないもの」を一目で分けるため、**色の意味を固定**する。
色は CSS 変数（`--action-*` / `--surface-*` / `--focus-ring`）にまとめ、直書きを増やさない。
**色だけに頼らず、アイコン・文言・枠でも区別する。**

| 色 | 意味 | 例 |
|---|---|---|
| 青 | 通常の取得・詳細・戻る | 対象候補を表示 / この条件で取得 |
| 緑 | 安全に完了できる確定操作・成功 | 付与内容を確認 / 送信対象を確認 |
| 黄 | 現在の段階・次の主要操作・確認待ち | 表示中を全選択 / 現在 Step |
| オレンジ | 実行前の強い注意・失効・危険設定 | 現有効会員を含める / dry-run 失効 |
| 赤 | **本番データが変わる操作**・不可逆・エラー | 無料特典を付与する / 今すぐ送信 |
| 紫 | 上位プラン・特典設定 | Premium 特典 / Step 3 |
| 灰 | 未到達・無効・参照のみ | 前の Step を完了してください |

- 主要ボタン（`btn-lg`）は高さ 50px・16px・太字・アイコンつき。補助は `btn-md`
- 危険操作は赤系 + ⚠️ + `aria-disabled`、二段階確認は維持
- Step ナビは丸番号（30px）+ アイコン + 補足の 72px カード。現在＝黄 / 完了＝緑 / 未到達＝灰
- 追従バーは上辺に黄ライン、次の操作 1 つだけを 52px で段階別の色に
- 通知は 成功（緑）/ 情報（青）/ 注意（黄）/ 強い注意（オレンジ）/ エラー（赤）の 5 種
- `focus-visible` は 3px の枠、無効ボタンは `cursor: not-allowed` と理由表示
- **モバイルで横スクロールさせない**（Step ナビは折り返す）

### カムバック特典タブの操作順（Step 1〜5 / 2026-08-02）

判定の単一源は `src/lib/entitlements/comebackConsoleFlow.js`。**前の段階が終わるまで次へ進めない。**

| Step | 内容 | 次へ進む条件 |
|---|---|---|
| 1 | 対象者を探す（**カムバックの言葉**で区分を選ぶ）| 「対象候補を表示」で取得 |
| 2 | 対象者を選ぶ（現有効会員・状態不明は**選択不可**・理由表示）| 1 名以上 |
| 3 | 付与する特典を決める（平文で要約）| Light / Premium のどちらかを選ぶ |
| 4 | 変更内容を確認する（付与内容を確認）| 付与人数 ≥ 1 かつ**現有効会員 0 名** |
| 5 | 特典を付与する | 人数入力つき二段階確認 |

- 契約状態の選択肢は **カムバック候補すべて / 期限切れ / 退会済み / 休眠・長期未ログイン /
  無料会員・契約なし / 状態不明**、区切り線の下に**現在有効な会員（通常は選択しない・警告色）**。
  「カムバック候補すべて」に**現有効会員は含まない**
- **条件・選択・特典のいずれかが変われば確認結果は失効**する
- 実行は dry-run と**同じ operationId**（冪等）。画面には
  「プラン・課金状態・入金状態・Premium Plus 販売資格・メール設定は変更しません」と
  「実行すると閲覧権限が変わる／メールは送信されない」を必ず出す
- 追従バーに 候補・選択・特典・確認状態と**次の操作 1 つ**を表示

### 無料付与の絞り込み（「いま」と「これまで」/ 2026-08-03）

判定の単一源は `src/lib/entitlements/freeGrantStatus.js`（純粋・I/O なし）。
**画面・API・集計がすべて同じ関数を通る**（表示と検索結果を食い違わせない）。

| 絞り込み | 区分 |
|---|---|
| **現在の無料付与** | 現在は無料付与なし / Light 無料期間中 / Light 永久無料 / Premium 無料期間中 / Premium 永久無料 / Light・Premium 両方が有効 / 要確認（データ不整合） |
| **無料付与履歴** | 付与の記録なし / Light の付与歴あり / Premium の付与歴あり / 両方の付与歴あり / 無料期間が終了済み / 取消・失効の記録あり / 要確認（記録が矛盾）/ 履歴不明（記録が不完全） |

- 同じ項目内は **OR**、異なる項目間は **AND**、未選択（空配列）は**条件なし**
- API は配列で受け、**許可値以外は 400**。旧 `promo`（現在の特典）は後方互換で受け付ける
- **`付与の記録なし` は「一度も付与していない」ではない**（台帳に記録が無いだけ）。
  Customers はティアごとに最新 1 回分しか持たないため、付与回数・過去の履歴は証明できない
- 不整合は**自動修復せず**「要確認」と理由を表示し、選択・付与は fail closed のまま
- 「特典」という語は、フィルター・チップ・条件要約・追従バー・一覧・顧客カルテから外した

### 「今すぐ送信」に到達できる唯一の順序（2026-08-02）

判定の単一源は `src/lib/marketing/marketingSendNow.js`。**すべて満たすまでボタンは押せない。**

| # | 条件 | 満たさない場合 |
|---|---|---|
| 1 | dry-run 実施済み・**失効していない** | `no_dry_run` / `dry_run_stale` |
| 2 | キュー登録済み | `not_enqueued` |
| 3 | dispatcher `dryRun:true` が成功し、**送信待ちジョブが 1 件に特定できる** | `no_preflight` / `job_not_unique` |
| 4 | 送信対象 ≥ 1 通 | `no_recipients` |
| 5 | 実配信 gate が有効 | `gate_closed` |
| 6 | 実行中でない・未送信 | `busy` / `already_sent` |

**送信の直前にもう一度 `dryRun:true` を取り**、確認したときと
**同じ jobId・同じ内容（willSend / willSkip / total）**であることを検証する。
違えば `job_mismatch` / `state_changed` で中止する（409 相当）。

- 実送信は **確認したジョブ 1 件だけ**を対象にする（dispatcher の `jobId` 指定）
- 通常配信は**実送信予定人数の入力一致**を必須にする（テスト専用は 1 通なので省略可）
- 二重クリックは `busy` フラグで 1 回だけ実行。応答待ち中は全送信操作を無効化
- 送信後は直前確認を破棄し、**同じ画面から二度押せない**

### 送信結果の表示

sent（＝provider 受理）/ skipped / failed / ジョブ状態（SENT / PARTIAL / FAILED）/
除外理由 / 完了時刻 /「送信済みのため取消不可」を画面内に出す。
**部分成功は巻き戻さず、再送ボタンを自動表示しない。**

### 送信ゲート（2 段・独立）

| env | 役割 | 閉じているときの挙動 |
|---|---|---|
| `MARKETING_CAMPAIGN_ENABLED` | **キュー登録**の解禁 | 送信ボタンが無効化され、理由を画面に表示。API は 503 |
| `MARKETING_CAMPAIGN_DISPATCH_ENABLED` | **実送信**の解禁 | キューは作れるが 1 通も出ない。dispatcher は 503 |

- **`NEWSLETTER_AUTOMATION_ENABLED` は無関係**（マーケ配信のために ON にしない）
- **ゲートが両方 true でも、人が dispatcher を実行しない限り送られない**
  （定期実行に登録していない。guard テストで固定）

### 二重送信・誤送信を防ぐ構造

| 防壁 | 内容 |
|---|---|
| `DeliveryKey` | campaignId × version × email × from の sha256。**同一版は 1 行**。再登録は `already_delivered` で除外 |
| `planFingerprint` | dry-run で確定した母集団と違えば send が 409。**確認した対象以外へ送れない** |
| 送信直前の再検証 | provider suppression / blacklist / 配信停止 / 退会 / 頻度キャップを 1 通ごとに再判定 |
| custom_args 3 点 | 揃わなければ**送らない**（Phase 1c）。台帳と噛み合わない配信を作らない |
| 経路の単一化 | 共有 executor は `canSharedExecutorSend` が **env 非依存で常時 skip** |
| PENDING 限定 | dispatcher は PENDING のジョブしか処理しない。SENT は再送対象にならない |

### 取消の原則

- **PENDING のジョブだけ**取り消せる。**SENT / FAILED は取消不可**（送った事実は消さない）
- 取り消すのは `ScheduledEmails.Status` と **`queued` の配信行だけ**。`sent` の行には触れない
- `operationId` 必須。同じ取消を 2 回実行しても 2 重に書かない（冪等）
- 書き込み列は allow-list（`Status` / `CompletedAt` / `Notes` / `SkippedAt` / `ErrorMessage`）に限定
- 画面は **二段階確認**（内容確認ダイアログ ＋ `CANCEL` の文字入力）

### 画面に出す情報

- キャンペーン名 / version、対象人数、除外人数と理由、送信予定時刻
- ゲート状態（両方）と、閉じている場合の**理由**
- ジョブごとの 送信待ち / 送信済 / 失敗 / スキップ / 取消 の件数と**失敗理由の分類**
- 取消可否と、不可の場合の理由
- 顧客カルテ ⑥-2: 台帳由来の反応（`resolved` のみ本人の反応として集計）＋
  **未確定（unresolved / conflict）の全体件数**（顧客には紐付けない参考値）

### Function に action を追加するときの必須手順（2026-08-02 の 500 を受けて）

ソース文字列を検査する guard は「何が書かれているか」しか見ない。**import 漏れ・引数不一致は
実行して初めて落ちる**（実際に `jobs` が本番 500 になった）。新しい action を足すときは
**ハンドラを起動する煙試験を必ず 1 本足す**こと（`adminMarketingHandler.smoke.test.mjs`）。

- `fetch` を差し替えてネットワークなしで `handler()` を呼ぶ
- 200 が返ること、応答に**アドレスを載せないこと**、
  書き込み系は**検証段階で PATCH を 1 回も出さないこと**を固定する

⚠️ **「送信済み」は配信基盤が受理した状態**で、実配信（`delivered`）とは別。
実配信は `EmailEvents` の台帳で確認する。

### 関連ファイル

| 目的 | ファイル |
|---|---|
| 対象・除外・DeliveryKey の単一源 | `src/lib/marketing/campaignSend.js` |
| ゲート判定・送信直前再検証の単一源 | `src/lib/marketing/marketingDispatchGate.js` |
| **ジョブ状況・取消の単一源** | `src/lib/marketing/marketingJobs.js` |
| custom_args（刻印）の単一源 | `src/lib/marketing/campaignCustomArgs.js` |
| admin API | `netlify/functions/admin-marketing.js` |
| 送信経路（唯一） | `netlify/functions/marketing-campaign-dispatch.js` |
| 画面 | `src/pages/admin/premium-plus-eligibility.astro` |

## メルマガ自動化の Redis 不変条件（2026-08-06）

| 不変条件 | どう守るか |
|---|---|
| `index:active` は **`status === 'ACTIVE'` と一致する** | `saveDefinition` が **CAS と索引を 1 回の Lua**（KEYS 2 本）で更新する。tick の先頭で `reconcileActiveIndex()` が古い不整合を収束させる（**外す方向だけ**） |
| 同じ `runId` を**二度開始しない** | `run-mark:<runId>` の `SET NX`（**TTL 無し**）。run 本体の TTL 切れに依存しない |
| run の保持期間 | `RUN_TTL_SEC = 120 日`。履歴表示（既定 30 日 / 最大 90 日）より長い |
| TTL の大小 | `lock 300 秒 < recipient claim 7 日 < run 120 日 < 墓標（無期限）` |
| PII | Redis に保存するアドレスは **`ak:prospect:` 配下だけ**。`run-mark` は `runId`（automationId + 暦日）のみ |

## 管理操作の完成条件（2026-08-07 恒久ルール）

管理画面から**本番の顧客体験を変える操作**（販売状態・送信・特典付与・昇格）は、
**文言と公開側の最終挙動が一致して初めて完成**とする。実装・テスト・CI が green でも、
**運用者が通常理解する意味と挙動がズレていれば未完成**。

### 検証は一連で行う（画面の状態だけを見ない）

```
管理操作 → 保存値 → 公開判定 → 商品ページの可否 → purchaseEnabled
```

**強い操作語**（「即時販売」「送信」「昇格」「販売可」）は、この全段を **E2E で確認**する。
保存値が正しいことや、管理一覧の表示が変わったことをもって完成としない。

### dry-run / preview の要件

本番書き込み前の確認画面は、**「この操作後に顧客から何が見えるか」を明示**できること。
保存されるフィールド値の羅列で終わらせない。

### 再発防止

この種のズレは**運用者の手動監査を前提にせず、自動テストと仕様で検知**する。
恒久的な回帰条件は `src/lib/premiumPlus/premiumPlusImmediateSale.test.mjs`:

管理画面で「今すぐ販売可」を確定 → `PremiumPlusReleaseOverride = 'phase4'` →
   公開判定 `phase = 4` → `showProductPage = true` → `purchaseEnabled = true` →
   **本人が `/premium-plus/` で購入できる**

`showPurchaseCta` は公開判定の値として確認してよいが、
**「三連複ページに強い CTA が即座に出ること」は完成条件にしない**。

## Premium Plus の販売対象は三連複会員だけ（2026-09-29 MK 確定 A）

| 会員 | 予告・商品ページ・購入 CTA・案内メール・申込 |
|---|---|
| 三連複の権利あり（`canViewSanrenpuku`）＋ 販売資格・段階公開・受付の条件を満たす | 出す・売る（ROUTE A） |
| 三連複の権利なし（Premium・Premium 買い切り・Light 永久無料 など）| **出さない・売らない**。eligible / 今すぐ販売可 / `UpsellTarget=plus` でも同じ |

- 判定の入口: `resolvePlusRoute`（三連複なしは常に `none`）。ROUTE B / C は廃止（定数は過去データの説明用に残す）。
- 申込 Function のゲート: `bank-transfer-application.js` が商品ページと同じ `resolveUpsellForCustomer().plus.purchaseEnabled` で判定し、副作用の前に 403（`plus_not_purchasable`）。
- 管理一覧: 三連複なしは候補にしない。販売資格が設定済みの人だけ「三連複の権利が無いため売れない」と出して残す。
- テスト: `src/lib/premiumPlus/plusSanrenpukuOnly.test.mjs` ほか（`check:safety`）。

## Premium Plus 購入件数の系列（2026-09-29 MK 確定）

| 系列 | 期間 | 何を数えたか | 扱い |
|---|---|---|---|
| 旧系列 `ak:pp:funnel:v1:purchase` / 日次 `purchase` | 2026-08-13〜09-28 | **全商品**の入金確認（Light / Premium / 三連複 が混入・Plus は 0 件）| **他商品混入の参考値**。読まない・書かない・消さない。KPI にしない |
| 新系列 `ak:pp:funnel:v1:purchase:s2` / 日次 `purchase_plus` | 2026-09-29〜 | `RequestedPlan` が Premium Plus の入金確認だけ | Plus 購入件数の正本 |

- 判定の単一源: `isPlusPurchaseProduct`（`src/lib/premiumPlus/premiumPlusFunnelServer.js`）。商品不明は数えない。
- 二重計上防止: `orderKey = recordId:premium-plus:対象日（SaleTargetDate。無ければ PaidAt）`。
- 新旧を足した数字を出さない。管理画面は新系列だけを表示し、系列の注記を常設する。
- テスト: `src/lib/premiumPlus/premiumPlusPurchaseSeries.test.mjs`（`test:premium-plus-media` → `check:safety`）。

## Premium Plus の入金確認（Plus 専用の注文 / 2026-09-29 MK 確定 B）

| 段 | どこで | 何が起きるか |
|---|---|---|
| 振込完了の報告 | `bank-transfer-application.js` | 会員を特定できたら注文 `recordId:対象日` を作る（状態 `awaiting_payment`）。再送は同じ注文にまとめ、金額・クーポン・状態は最初の受理のまま |
| 入金確認 | Plus 管理画面「🧾 Premium Plus 注文」→「入金確認」（2 段階ボタン）| ロック → 読み直して判定 → `confirmed` を保存（確定）→ 新系列の購入 1 件 → クーポン使用済み |
| 修復 | 同「修復」| 確定済みで計測／クーポンが未完了のものだけ再実行（冪等）|
| 取消 | 同「取消」| 未確認の注文だけ（未入金・誤申込）。理由必須。クーポン予約を解除（取得済みは残るので申し込み直せる）|
| 訂正 | 同「確認を取消」| 確認済みだけ（誤って確定）。理由必須。購入件数から外す。**使用済みクーポンは自動で戻さない**（戻すならクーポン管理の訂正で）|

- 判定の単一源: `src/lib/premiumPlus/premiumPlusOrders.js`（純粋）／I/O と順番: `premiumPlusOrderService.js`／外部 I/O: `premiumPlusOrderDeps.js`。
- fail closed: 注文が無い・会員が一致しない・操作者名なし・処理中（ロック）・台帳を読めない → 何もしない。
- 二重計上しない: 注文の状態（`confirmed` 以降は確定不可）＋ ロック（`SET NX EX 120`）＋ 計測の orderKey（1 注文 1 回）。
- 管理操作の計測待ちは 8 秒（`ORDER_METRIC_TIMEOUT_MS`）。顧客ページ用の 700ms では本番で必ず要修復になった（2026-09-29 実操作確認）。途中で関数が止まっても確定は保存済みで、「修復」で再実行できる。
- 影響範囲: Customers・プラン・tier・権利・`PaymentConfirmed` / `Requested*` には書かない。クーポン予約台帳（`PromotionalOffers` の Plus 予約行）だけを更新する。
- 注文台帳ができる前（〜2026-09-29 反映前）の申込には注文が無い＝この画面では確定できない（推測で作らない）。
- rollback: 機能ごと戻すなら PR を revert。個々の誤操作は「取消」「確認を取消」で戻す（履歴は注文に残る）。Redis の `ak:pp:orders:v1` は Plus 専用で他機能は読まない。
- 本番の実操作確認用のテスト注文: env `PP_ORDER_CANARY_ENABLED=1` のときだけ action `plusOrderCanaryCreate` で作れる（対象日 `2000-01-01` 固定・金額なし・クーポンなし・【テスト】表示）。
  確認後は「確認を取消」で購入件数から外し、`plusOrderCanaryDelete` で削除（テスト注文かつ取消・訂正済みで計上から外れたものだけ消せる。実注文は消せない）。**使い終わったら env を外して redeploy**。
- テスト: `src/lib/premiumPlus/premiumPlusOrders.test.mjs`（`test:premium-plus-media` → `check:safety`）。

### 未確認注文の見落とし防止と、最初の本物の注文の自動確認（2026-09-29）

- **毎時の監視** `.github/workflows/premium-plus-order-monitor.yml`: 未確認・要修復・注文と新系列の購入の不一致・テスト注文の残りがあれば
  Issue「[Plus 注文] 要対応」（label `plus-order-alert`）を 1 つだけ開き、**状態が変わったときだけ**コメントで通知。解消すれば自動でクローズ。
  読み取りに失敗したら「[Plus 注文] 監視できません」を 1 つ開く（初回だけ job 赤）。
- **自動確認** scheduled-checks `premium-plus-first-order-2026`（毎日・〜2027-03-31）: 最初の本物の注文が入金確認で新系列にちょうど 1 件入り、
  二重計上・計上漏れ・混入が無いことを確かめて完了。注文が来るまでは待機中のまま（**確認のために販売状態・案内を変えない**）。
- どちらも読むのは `admin-payment-funnel` の `plusOrdersSummary`（件数だけ・識別子なし・読み取り専用鍵 `PAYMENT_FUNNEL_READ_SECRET`）。
- 判定の単一源: `src/lib/premiumPlus/premiumPlusOrderMonitor.js`（突き合わせ）／`src/lib/ops/plusOrderCheck.js`（自動確認）。

## Premium Plus の「即時販売」（2026-08-07 明文化）

管理画面の**「今すぐ販売可」＝即時販売**は、**その会員だけ段階公開の待機日数を飛ばして
PHASE 4（販売中）にする**操作。単に `PremiumPlusEligibility = eligible` にするのとは違う。

| 操作 | 書く値 | 会員に起きること |
|---|---|---|
| 段階公開で販売可（staged） | `eligible` + override **解除** | 販売資格は付くが、**PHASE 1→4 の待機日数が経過するまで買えない** |
| **今すぐ販売可（immediate）** | `eligible` + **`PremiumPlusReleaseOverride = 'phase4'`** | **即座に** PHASE 4。`/premium-plus/` を開けて**購入できる**（`showProductPage` / `purchaseEnabled` が true） |
| 保留（review）/ 販売対象外（blocked） | 該当状態 + override **必ず解除** | 売らない。override を残すと再 eligible 化で即時販売が復活するため |

### 守るべき性質

- **route は本人本来のもの**を保つ（三連複会員は `sanrenpuku` のまま。Premium は `premium_admin`）
- **override は待機より優先**（`PremiumPlusEligibleAt` / `PaidAt` からの日数計算を飛ばす）
- **売ってはいけない状態は override でも売らない**（review / blocked / 契約無効）
- **受付時間帯は変えない**（16:30 以降は `purchaseEnabled=false`）
- **冪等**（同じ操作を繰り返しても結果が同じ。2 回目は override を PATCH に含めない）
- **他会員に波及しない**（判定は 1 レコードだけを見る）
- **同義の新規フィールドを増やさない**（既存 `PremiumPlusReleaseOverride` が正本）

### 三連複ページの販売導線は段階公開設計のまま（即時販売はこれを変えない）

`PremiumPlusCta.astro` は **2026-07-15 から `premium-sanrenpuku.astro` でコメントアウト**されている
（prerender + クライアント AccessControl のため、置くと商品名とリンクが未ログイン者の HTML に載る＝存在秘匿が破れる）。

PHASE 4 の会員に実際に見えるのは:

1. `/premium-plus/` が開ける（価格・申込ボタンあり）
2. 三連複ページの **`PremiumPlusStageTeaser`（予告枠リンク）**のみ（SSR API 経由で会員だけに描画）

即時販売が保証するのは **商品ページのアクセスと購入可否**であって、
**三連複ページに新しい強い CTA を出すことではない**（導線は既存設計を維持する）。
管理画面はこの実態を操作前に表示する（文言と実動作を食い違わせない）。

### 単一源

| 目的 | ファイル |
|---|---|
| 公開判定 | `src/lib/premiumPlus/premiumPlusRelease.js` |
| 管理操作 → 書く値 | `src/lib/premiumPlus/premiumPlusEligibility.js`（`buildAdminActionFields`） |
| 顧客に見えるものの再現 | `src/lib/premiumPlus/premiumPlusPreview.js`（`buildPreviewSnapshot`） |
| 規約の固定 | `src/lib/premiumPlus/premiumPlusImmediateSale.test.mjs` |

## Premium Plus の再募集は**会員ごと**（2026-08-22 確定）

優待クーポンの有効期限は「**再募集の開始日時 + 14 日**」。その **`reopenStartsAt` は
会員ごとに持つ**（サイト全体で 1 個ではない）。

| 項目 | 確定内容 |
|---|---|
| 単位 | **会員単位**。admin で対象顧客を選んで開始する |
| 操作 | `/admin/premium-plus-eligibility/` の**各顧客詳細**「再募集（この会員）」 |
| 粒度 | **1 操作**。「販売再開」と「再募集期間の開始」を**同時に**行う（2 段階運用は廃止）|
| 値 | **押下時のサーバー時刻**が、その会員の `reopenStartsAt` |
| client 指定日時 | **信用しない**（要求 body の時刻は 1 つも読まない）|
| 期限 | その会員の `reopenStartsAt + 14 日` を既存の単一源から導出 |
| 二重押下・並行要求 | **上書きしない**（`HSETNX` の first-write-wins）|
| 未開始の会員 | **fail closed**（販売も予約も開かない・期限を出さない）|
| 他会員 | **影響しない** |
| 保存先 | Upstash Redis の HASH `ak:pp:reopen:v1:members`（field = recordId）。**本番 schema を増やさない** |

### 「販売再開 + 再募集期間開始」は 1 つの業務操作（2026-08-22 確定）

> **Superseded**: 「再募集の開始は販売を開ける操作ではない」「販売再開と再募集開始は
> 運営上別操作」という **2026-08-22 午前までの記述は無効**。

「この会員の再募集を開始する」の 1 操作で、同時に:

1. その会員の **`PremiumPlusSalePaused` を解除**する
2. その会員の **`reopenStartsAt` を押下時のサーバー時刻で初回確定**する
3. その時刻から **14 日間**のクーポン期限が開始する

**「販売を再開する」を通常の再募集フローで単独に押させない。**
ただし開始後の緊急停止用に「**販売を一時停止する**」は**独立した安全スイッチ**として残す
（停止しても開始日時と期限は変わらない）。緊急停止の解除だけは明示的な
「販売を再開する」で行い、**再募集の開始操作では自動解除しない**。

#### 2 つの保存先にまたがる（順序と失敗の意味を固定）

`reopenStartsAt` は Redis、`salePaused` は Airtable。分散トランザクションは無いので:

- **前提（gate / 両方の read / 排他）が 1 つでも欠けたら何も書かない**
- **Redis → Airtable の順**（⑥ が落ちても「販売は閉じたまま」＝ fail closed に倒れる）
- 途中成功は `startWritten` / `saleResumed` を**別々に**返し、`incomplete` として
  admin に出す。復旧は**同じボタンの再送**（開始日時は変わらない）
- 「途中成功」と「開始後の緊急停止」は**停止時刻**で区別する
  （`pausedAt < startsAt` なら途中成功。判別できないときは自動再開しない）

### クーポンを「取得できるか」と「いま購入できるか」は**別軸**（2026-08-22 整合修正）

> **Superseded**: 「クーポン取得 CTA は販売一時停止中の会員にだけ出す」という記述は**無効**。
> 再募集の開始が販売停止の解除を含む 1 操作になったため、停止を条件にすると
> **開始した瞬間に取得できなくなる**（実際に本番で発生した不整合）。
> **「販売再開前に先に取得させる」を通常運用にはしない。**

| 軸 | 何が決めるか | 単一源 |
|---|---|---|
| **クーポンを取得できるか** | Plus の対象会員 ＋ **いま購入できない（販売停止中）** ＋ 未取得 | `premiumPlusCouponAccess.js` |
| **クーポンを使えるか** | 取得済み ＋ **その会員の再募集が開始済みで期限内** | `premiumPlusCouponAccess.js` |
| **いま購入できるか** | `salePaused` / 資格 / PHASE / route（**従来どおり**）| `premiumPlusRelease.js` |

#### この機能の目的（**ここを取り違えない**）

> **Premium Plus を買おうとした → いまは売っていない → 代わりにクーポンをどうぞ**

クーポンは**買えなかった人への埋め合わせ**。したがって**配る相手は「いま購入できない会員」**。

> ⚠️ **禁止**: 取得条件に「その会員の再募集が開始済み」を入れないこと。
> 再募集の開始＝販売再開なので、**「買える人だけが取得できる」＝目的と正反対**になる。
> 2026-08-22 に一度この実装を入れて本番で壊した。

#### 取得できる条件（すべて満たすこと）

1. **Plus の対象会員**（`plusAudience.isPlusAudience`＝**販売停止を外したら**商品ページを見られる人）
2. **いま販売を停止している**（`plusRelease.salePaused`）＝買えない
3. まだ取得していない
4. 取得の記録を本番へ保存できる（gate 有効）

#### 使える条件（割引が乗る）

1. 取得済み
2. **その会員の再募集が開始済み**（`reopenStartsAt` が確定）
3. **その会員の期限内**（`reopenStartsAt + 14 日`）

⚠️ **未開始のうちは「使えない」**（予約 write も申込への適用も fail closed）。
   未開始の会員に 58,000円 の申込を作らせないため。
⚠️ **既に取得済みのクーポンは保持する**（未開始・期限切れでも保有の事実は消えない）。

#### 通常フロー

1. 会員が Premium Plus を買おうとする → **販売停止中で買えない**
2. 受付休止ページ / クーポンページ / マイページで **クーポンを受け取る**
3. admin で対象会員の「▶ この会員の再募集を開始する」
   → その会員だけ販売が再開し、`reopenStartsAt` が確定して 14 日が始まる
4. 取得済みのクーポンが**使えるようになり**、**58,000円**で申し込める
5. 開始後に緊急停止しても **`reopenStartsAt` と 14 日の期限は変えない**
   （購入だけが止まる。停止中は取得もまたできる）

#### 取得できる場所（4 面）

`/dashboard/`（マイページ）／ `/premium-plus-coupon/`（クーポンページ）／
`/premium-plus/`（販売停止中の受付休止ページ）／
**三連複会員ページの導線を押したその場**（下記）。**判定はすべて同じ単一源**で、
URL 直打ち・API 直呼びでもサーバーが再検証する。

#### 販売停止中の導線（2026-08-22）— **入口を塞がない**

停止すると `resolveUpsellForCustomer` の channel が `none` になり、三連複会員ページの
導線（`PremiumPlusStageTeaser`）ごと消えていた。**買おうとすることすらできず**、
「代わりにクーポン」に到達できない。したがって:

| いつ | 何が起きるか |
|---|---|
| 押す前 | **販売中とまったく同じ見た目**（`plusAudience.resumed` の文言・ラベル） |
| 押した瞬間 | **遷移しない**。「お申し込みが殺到しており、ただいまご案内できません」＋クーポンのご案内 |

- `/api/premium-plus-stage.json` は停止中でも **200**（`paused: true` ＋ `pausedNotice`）
- **存在秘匿は不変**。Plus の対象外・非会員には**停止中でも 404**
- 文言・停止判定・取得可否は**すべてサーバー**が返す。導線の script は `is:inline` で
  未ログイン者の HTML にも載るため、**コメントを含め**商品名・状態・条件を書かない
- `plusAudience.resumed` は**表示にだけ**使う。購入可否は従来どおり `release`

#### 管理画面との整合

管理画面の「いま受け取れるか」は**顧客側と同じ `resolveCouponAccess`** で解く。
`adminCouponConsistency.smoke.test.mjs` が**同一会員**に対して管理 Function の判定と
本物の取得 API の実挙動を**両方動かして一致を検査**する。

### 別軸であるもの（開始しても 1 バイトも変えない）

`PremiumPlusEligibility` / `PremiumPlusReleaseOverride` / PHASE / route /
販売 CTA / クーポン保有（3 列）/ プラン / 会員権 / 決済。
（`PremiumPlusSalePaused` は上記のとおり**この操作が解除する**唯一の例外）

### 参照の単一源

`loadReopenStart({ recordId })` → `withReopenStart()` の 2 段だけ。
顧客画面（受付休止 / クーポンページ / マイページ）・申込画面・申込受付・admin が
**同じ経路**で、**その会員の** recordId を渡して読む。
URL 直打ち・API 直呼び・古いタブでも、サーバーが recordId を検証してから
保存先を読み直すので判定は一致する。

### やってはいけないこと

- **サイト全体で 1 個の開始日時を復活させない**（旧 `ak:pp:reopen:v1:start` は廃止済み・本番未使用）
- admin に**一括開始ボタン・取消ボタンを置かない**（rollback は Upstash の `HDEL` のみ）
- **「販売を再開する」と「再募集を開始する」を並べて出さない**（主操作は状態ごとに 1 つだけ）
- 緊急停止（開始後の停止）を**再募集の開始操作で自動解除しない**
- 期限日数（14）を `premiumPlusReopenCoupon.js` 以外に書かない
- 「読めない」を「未開始」に丸めない（`unknown` として理由を出す）

単一源: `src/lib/premiumPlus/premiumPlusReopenStart.js`（開始日時の判定・純粋）/
`premiumPlusReopenStartStore.js`（保存・Redis）/
**`premiumPlusReopenLaunch.js`（1 操作の計画・状態分類・admin の主操作決定・純粋）**。
詳細は `astro-site/docs/PREMIUM_PLUS_STAGED_RELEASE.md`、判断の記録は `docs/decisions.md` §2026-08-22。

## 見込み客プール（外部リスト・2026-08-06）

外部 CSV の 1 万数千件は **Airtable Customers へ入れない**。Redis の見込み客プールで扱い、
**1 回でも open / click した人だけ**を Customers へ昇格させる。
反応が無いまま 3 回送ったら**登録せず、以後の配信対象から永久に外す**。

### 状態機械（単一源 `src/lib/marketing/prospectPolicy.js`）

```
NEW ──送信──▶ SENDING ──反応──▶ ENGAGED ──登録──▶ PROMOTED
                │
                ├─ 3 回 無反応 ─────────────▶ EXHAUSTED（登録しない）
                └─ bounce / 苦情 / 配信停止 ─▶ SUPPRESSED（即時）
```

- 反応とみなすのは **open / click だけ**（`delivered` は反応ではない）
- 同一相手への最小間隔 **3 日**
- **除外は反応より優先**。苦情の後に開封しても戻さない

### ⚠️ 永続抑止台帳（TTL を付けない）

`ak:prospect:blocked:<sha256>` に **TTL なし**で `hash` / `kind` / `reason` / `at` / `sends` を残す。
**TTL で消すと CSV を入れ直したときに配信対象として復活する。**
台帳は**アドレスを持たない**。生アドレスを持つのは `ak:prospect:p:` の**配信中のレコードだけ**で、
抑止後は `purge()` で削除してよい（台帳が残るので復活しない）。取り込みは **hash で台帳と突合**する。

### 反応者は自動で登録される

`netlify/functions/cron-prospect-worker.js`（**10 分ごとの Scheduled Function**）が、
ENGAGED を Customers へ **CREATE 1 件**する。

| 仕組み | 目的 |
|---|---|
| `promo-lock:<hash>` の `SET NX` | 自動と手動（管理画面）の**二重登録を防ぐ** |
| **CREATE 成功時だけ** PROMOTED | 作られていないのに完了扱いにしない |
| 失敗時は **ENGAGED 維持 + claim 解放** | 次の tick で**再試行**する |
| 写しが使えなければ**登録しない** | 既存顧客との重複を判定できないため |

書く列は取り込みと**同じ allow-list**（`Email` / `プラン=Free` / `ポイント` / `Source`）。
課金・権利・配信停止の列は 1 つも書かない。`PATCH` / `DELETE` の経路を持たない。

### 顧客一覧の写し（同期 Function をタイムアウトさせない）

dry-run と ACTIVE 化が Customers を全件・逐次取ると、**約 4,000 件でタイムアウト域**、
15,800 件では確実に失敗する。走査は **Scheduled Function だけ**が行い、
同期側は Redis の写し（`ak:customer-snapshot:`）を読む。

- **公開 URL から走査を起動できない**（scheduled function への HTTP は Netlify が 403）
- 管理画面の「写しを更新」は **認証済み管理 API が Redis に依頼札を立てるだけ**。
  次の tick が拾う（管理 API は自分で走査しない）
- 写しが**無い / 古い（6 時間）/ 壊れている**ときは **fail-closed**

### 単一源

| 目的 | ファイル |
|---|---|
| 状態機械・判定 | `src/lib/marketing/prospectPolicy.js` |
| 保存（Redis / 台帳 / claim） | `src/lib/marketing/prospectStore.js` |
| 配信対象・昇格計画・イベント反映 | `src/lib/marketing/prospectPipeline.js` |
| 顧客一覧の写し | `src/lib/marketing/customerSnapshotCache.js` |
| 管理 API の中身 | `src/lib/marketing/prospectAdminApi.js` |
| 管理 API | `netlify/functions/admin-marketing-prospect.js` |
| 自動処理（昇格・写し更新） | `netlify/functions/cron-prospect-worker.js` |
| 配信計画（customer + prospect） | `src/lib/marketing/automationTickPlan.js` |
| 画面 | `src/pages/admin/premium-plus-eligibility.astro` |

### ゲート（いずれも production 未設定）

`MARKETING_PROSPECT_WRITE_ENABLED`（取込・手動昇格・除外・削除）/
`MARKETING_PROSPECT_AUTO_PROMOTE_ENABLED`（**自動登録**）/
`MARKETING_PROSPECT_EVENTS_ENABLED`（webhook からの反映）/
`MARKETING_AUTOMATION_ENQUEUE_ENABLED`（cron からの enqueue）

## AK 専用 CRM の責務（2026-08-04 / 大規模化の土台）

`/admin/premium-plus-eligibility/` は **AK 専用の「顧客販売・マーケティング管理」**。
将来の大規模配信に耐えるため、責務を 5 つに分けて扱う。

### 母集団は 3 つある（混同しない）

| # | 母集団 | 件数 | 状態 |
|---|---|---|---|
| 1 | **AK に登録済みの顧客** | 1,464 件（うち無料 1,374）| 本番 Airtable にある |
| 2 | **外部保有の無料ユーザーリスト** | **約 13,000 件** | AK の外。**未取り込み** |
| 3 | 取り込み後の統合顧客母集団 | 1 + 2 | 取り込み完了後に成立する |

**約 13,000 件は AK 本番の件数ではない。** 別途保有している analytics-keiba の
無料ユーザー名簿で、**将来 AK へ安全に取り込み**、この画面からキャンペーン対象として
管理・配信する。したがって大規模配信の設計（セグメント・snapshot・分割配信）は
「取り込み後の統合母集団」を前提に作る。

| 領域 | 何を扱うか | 触ってよいもの |
|---|---|---|
| 顧客 | 契約状態・プラン・区分・送信可否 | 読むだけ |
| カムバック特典 | 無料付与（promotional grant）| 特典フィールドのみ |
| キャンペーン | 文面・version・contentHash | カタログ定義 |
| 配送 | snapshot / 親ジョブ / 子バッチ / 再送 | ScheduledEmails・CampaignDeliveries |
| 成果 | delivered / open / click / ログイン / 購入 | 読むだけ |

既存 URL と Premium Plus 販売資格管理は維持する。

### 大規模セグメント（単一源: `src/lib/crm/audienceSegments.js`）

**取り込み後は 14,000 件超になる。ブラウザへ全件描画しない。** 画面へ返すのは
母数 / 送信候補 / 除外数 / 除外理由別件数 / 対象条件 / 最終計算日時 / 条件ハッシュ /
**匿名化した検証用サンプル（属性のみ・20 件まで）** だけ。

数え方の約束（崩れたらテストが落ちる）:

1. 母数は**一意メールアドレス**（レコード数ではない）
2. 同じアドレスの 2 件目以降は母数にも除外にも入れない（別枠で報告）
3. **母数 = 送信候補 + 除外合計** が常に成立する
4. 判定材料が欠ければ**送らない側へ倒す**（配信基盤の停止リストを読めなければ全員除外）
5. 除外は理由別に必ず数える

対象条件の正本は**サーバー側**。クライアントが送る recordId 一覧を正本にしない。

### Audience Snapshot（単一源: `src/lib/crm/audienceSnapshot.js`）

送信前に対象を固定する。**減るのは許す、増えるのは許さない。**

- 改ざん検知（整合性ハッシュ）／期限切れ・使用済み・別キャンペーンでの再利用を拒否
- 個人情報を持たない（件数と条件だけ）
- 送信直前に配信停止・有料化・バウンスを再判定し、**snapshot の件数を超えて送らない**
- キュー登録したら使い切り（同一 snapshot × campaign version の二重登録を禁止）

### 分割配信・段階配信（単一源: `src/lib/crm/batchPlan.js`）

親ジョブ + 子バッチ（既定 500 / 上限 1,000）。受信者単位の二重送信防止は従来どおり DeliveryKey。

- 同時に 2 バッチを走らせない／送信済みバッチは二度と実行しない（再開時の二重送信防止）
- 一時停止は**現バッチ完了後**／未送信は取消可／**送信済みは取消不可**
- 段階: 管理者テスト → 500 → 24〜48h 観測 → 1,000 → 2,000 単位 → 残り
- 異常停止の閾値は**設定値**（コードに直書きしない）。production での変更は別承認

### 計測状態モデル（単一源: `src/lib/crm/deliveryMeasurement.js`）

**「0 件」と「計測していない」を必ず区別する。**
2026-08-04 の 28 名配信では、実際は 9 名開封していたのに AK 台帳は 0 だった。

- `enabled` / `disabled` / `unknown` の 3 状態。tracking と Webhook の**両方**そろって `enabled`
- 無効・不明のときは数値を返さない（`null` ＋「—（計測していません）」）
- **1 件ずつの内訳（顧客カルテ）でも同じ規則を使う**。`measuredCount()` が単一源で、
  画面で `?? 0` と書くことを禁じる（2026-08-04: カルテだけ「開封 0 回」と断定していた）
- delivered / bounce / 配信停止 / 迷惑報告は **開封計測の状態に関係なく数値**（Webhook が届けている確定値）
- unique 人数と event 件数を分ける／provider 受理・delivered・opened を分ける
- provider 側だけで確認した値は**参考値**と明示
- 台帳と provider の件数差は異常停止の判断材料にする

#### EmailEvents を正本にするために必要な設定変更（**未実施 / 手順は確定済み**）

手順書の単一源は **`astro-site/docs/DELIVERY_MEASUREMENT.md`**（変更前の記録・順序・rollback を含む）。
確認コマンドは `npm run check:measurement`（GET のみ）。

| 変更 | 種別 | 現在（2026-08-04 実測） | 必要な値 |
|---|---|---|---|
| Event Webhook の `open` | 外部サービス設定 | false | true |
| Event Webhook の `click` | 外部サービス設定 | false | true |
| マーケ配信のクリック計測 | production env | 未設定 | `MARKETING_CLICK_TRACKING_ENABLED=true` |
| **アカウント全体の click tracking** | — | 無効 | **無効のまま。触らない** |

**アカウント全体の click tracking は有効化しない。** 有効にすると、per-message で opt-out して
いない送信経路すべての本文リンクが書き換わる。実測でその中に `send-magic-link`（**15 分・
単回使用のログイントークン**）が含まれ、リンク検査ボットの先読みだけでトークンが消費されて
**本人がログインできなくなる**。代わりにマーケ配信の 1 通ごとの `tracking_settings` で有効化する
（per-message はアカウント設定より優先）。ログインメールには明示的な opt-out を入れてある。

検証条件: 設定変更後にカナリア 1 通を送る → `EmailEvents` に `open` が `resolved` で入る →
顧客カルテ ⑥-2 が「—（計測していません）」から数値へ変わる。
期待する行の形は `src/lib/webhooks/emailEventOpenClick.fixture.test.mjs` が正本。

> ⚠️ `netlify dev:exec` が返す secret 系 env は**マスクされる**（`****…==`）。
> 取得した値をローカルで検証しないこと（署名鍵を「壊れている」と誤判定した前例がある）。

### 外部リストの取り込み（下見: 実装済み / 本番 write: 未配線）

**外部 13,000 件は「ユーザーが別途保有する AK 無料ユーザーのリスト」**であって、
**AK 本番 `Customers`（1,464 件）とは別物**。まだ AK へ取り込んでいない。
取り込みは戻しにくいので、**書き込む前にすべて分かる**状態を先に作る。
実 CSV の受領・本番取り込み・顧客レコード作成は**別承認**まで行わない。

| 層 | 単一源 | 状態 |
|---|---|---|
| CSV を読む（文字コード・引用符・改行・列名） | `src/lib/crm/csvParse.js` | 実装済み |
| 誰を入れる / 入れないの判定 | `src/lib/crm/customerImport.js` | 実装済み |
| 下見の固定（改ざん・期限・差し替えの拒否） | `src/lib/crm/importPreview.js` | 実装済み |
| 実行モデル（親ジョブ / 子バッチ / 冪等 / 戻し方）の下敷き | `src/lib/crm/importJobPlan.js` | 設計・定数（一部を job 側で再利用） |
| **親ジョブの状態機械（PLANNED〜CANCELLED / cursor / 突合）** | `src/lib/crm/importJobModel.js` | 実装済み |
| **作成対象の判定（決定的な並び・除外集合）** | `src/lib/crm/importEligibility.js` | 実装済み |
| **子バッチ 1 つの実行** | `src/lib/crm/importJobRunner.js` | 実装済み |
| **排他とグローバル行 claim（Redis）** | `src/lib/crm/importClaimStore.js` | 実装済み |
| **親ジョブの正本 + snapshot（Redis）** | `src/lib/crm/importJobAuthority.js` | 実装済み |
| **4 点突合と reconciler の解放条件** | `src/lib/crm/importJobReconcile.js` | 実装済み |
| 下見 API（read-only） | `netlify/functions/admin-customer-import.js` | 実装済み（`action:'previewCsv'`） |
| 単発実行 API（1 回 100 件） | `netlify/functions/admin-customer-import-run.js` | 実装済み・本番 3 バッチ 210 件で実績 |
| **ジョブ API（開始 1 回・子バッチ分割）** | `netlify/functions/admin-customer-import-job.js` | 実装済み・**start/step は kill-switch で 403**（BLOCKED） |
| 画面 | `/admin/premium-plus-eligibility/` の「外部顧客リストの取り込み（下見）」 | 実装済み・単発の本番取込ボタンは **disabled のまま** |
| **画面（大量取り込み）** | 同ページの「外部顧客リストの取り込みジョブ（大量）」 | 実装済み・**書き込みゲートが閉じていれば開始不可** |

#### 読み取りの受け入れ仕様（`csvParse.js`）

- 文字コード: **UTF-8 / UTF-8 BOM 付き / Shift_JIS（CP932）**。
  MIME も拡張子も信用せず**中身だけ**で判定する。UTF-16 は受け付けない（推測で読まない）。
  復号に失敗したら**止める**（文字化けのまま取り込まない）
- 改行: CRLF / LF / CR のいずれでも同じ結果
- 引用符: RFC 4180（引用符内のカンマ・改行・`""`）
- 空行は行数に数えない / 列の順番は不同でよい / 前後空白・**全角空白**・ゼロ幅文字を落とす
- 上限: **8MB / 60,000 行 / 64 列**（13,000 行を十分に収める）
- 列数が見出しより多い行は**捨てずに `unsupported_row` として要確認**へ回す
- 知らない列は**取り込まない**。名前だけを件数と一緒に報告する

#### 列（実 CSV 受領後に確定する）

必須は **`email` のみ**。任意は `name` / `registered_at` / `source` / `note`。
列名のゆらぎ（日本語ヘッダ・大文字小文字・空白・全角）は `customerImport.js` の
**別名表 `COLUMN_ALIASES` で吸収**する。**実 CSV の列を推測で固定しない** —
旧会員区分などの列が来たら、別名表と `KNOWN_COLUMNS` を増やして対応する。

#### 分類（母数 = 全分類の合計）

| 正式名 | 意味 |
|---|---|
| `CREATE_CANDIDATE` | AK に無い → 新規追加の候補 |
| `UPDATE_CANDIDATE` | AK にある → 更新の候補（既存の値は壊さない） |
| `EXCLUDED` | 取り込まない |
| `REVIEW_REQUIRED` | 人が決める |

理由コード（固定・綴りを変えない）:
`missing_email`（`no_email`）/ `invalid_email` / `duplicate_in_file` / `duplicate_in_ak` /
`paid_member` / `unsubscribed` / `hard_bounce` / `soft_bounce` / `spam_reported` /
`provider_suppressed` / `suspended` / `test_account` / `ambiguous_match` /
`role_address` / `unsupported_row` / `encoding_broken`

**AK 側に同一アドレスの複数レコードがある場合は自動統合しない。** `REVIEW_REQUIRED` へ隔離する。
配信基盤の停止リストを確認できないときは**全員を要確認へ倒す**（fail closed）。

#### 下見の固定（`importPreview.js`）

下見 1 回につき `importPreviewId` / `fileHash` / `normalizedHeaderHash`（**列順に依存しない**）/
`rowCount` / `classificationCounts` / `reasonCounts` / `parserVersion` / `ruleVersion` /
`createdAt` / `expiresAt`（既定 30 分）/ `summaryHash` を作る。実行時に照合し、
**ファイル差し替え・列構成の変更・件数の書き換え・規則やパーサーの更新・期限切れ**は
すべて拒否する（fail closed）。**この記録にアドレス・氏名・行の中身は入らない。**

> 本番の preview 保存先（Airtable / Blobs）は**まだ決めない**。実 CSV 受領後に決める。

#### 実 CSV 3 ファイルにもとづく確定規則（2026-08-05）

実ファイルの read-only 集計で決めた。**推測で列を固定していない**。

| ファイル | 文字コード | 行数 | 読む列 | 取り込まない列 |
|---|---|---|---|---|
| 1 | UTF-8 (BOM) | 6,160 | `error_count` / `status` / `name` / `email` | 電話番号 |
| 2 | UTF-8 (BOM) | 9,621 | `email` | — |
| 3 | **Shift_JIS** | 15,688 | `email` / `name` | 電話番号 |

- **`状態` 列は実データでは「配信中」1 種のみ**（6,160 件 / 空欄 0）。
  既知ラベル表（`importStatusRules.js`）を単一源にし、**知らないラベルは REVIEW_REQUIRED**（fail closed）。
  送ってはいけないラベル（配信停止 / 退会 / 解除 / 受信拒否 / 無効 / エラー / バウンス 等）は EXCLUDED。
- **`エラーカウント数` は列として取り込まない**が、**≥1 は REVIEW_REQUIRED**（実測 78 件）。
  閾値は `ERROR_COUNT_REVIEW_THRESHOLD`。0 にすると失敗歴を無視する（運用判断）。
- **`電話番号` は読みもしない**（AK に取り込まない方針）。
- **統合の正本は「3 ファイル統合後の正規化一意メール」**（ファイル日時では優先順位を決めない）。
  実測: file2 は file3 に完全包含 / file1 のうち file3 に無いのは 109 件。
- **氏名は空欄を埋めるときだけ**使う。既存 AK 顧客の氏名は上書きしない。
  複数ファイルで**氏名が食い違うものは自動決定せず REVIEW_REQUIRED**（実測 1 件）。

#### 初回取り込みポリシー（`importWritePlan.js`）

**初回は CREATE_CANDIDATE の新規作成だけ。** UPDATE_CANDIDATE（実測 1,158 件）は 1 件も更新しない。

新規レコードに書く列（**Airtable の実スキーマにもとづく**）:

| 列 | 値 | 根拠 |
|---|---|---|
| `Email` | 正規化済みアドレス | 全 1,466 件が保有 |
| `プラン` | `Free` | singleSelect の選択肢。全件が保有（Free 1,370） |
| `ポイント` | `0` | 全件が保有 |
| `Source` | `customer-import:<batchId>` | singleLineText。**rollback の隔離キー** |
| `氏名` | 一意に決まったときだけ | 決められなければ書かない |
| `CreatedBy` / `ImportBatchId` / `ImportedAt` | **列が実在するときだけ** | 現在 Customers に**存在しない** |

**書かない**（`CREATE_FORBIDDEN_FIELDS` で構造的に禁止）: `Status` / `PlanType` / `有効期限` /
`PaidAt` / `PaymentConfirmed` / `Light*Grant*` / `Premium*Grant*` / `LifetimeSanrenpuku` /
`UnsubscribedAnalyticsKeiba` / `Phone` / **`登録日`（createdTime＝計算フィールドなので書けない）**。

> free 会員は `Status` 空が通常（1,466 件中 1,421 件が空）。**active を入れない。**

#### 本番取り込みの実行モデル（`importJobPlan.js`・**未配線**）

親ジョブ + 子バッチ（既定 200 / 100〜500）。**作成と更新は別バッチ**（戻し方が違う）。

- 行ごとの冪等キー `sha256(import:batchId:email)` で**同じ行を二度書かない**（アドレスは復元不能）
- 同時に 2 バッチを走らせない / 送信済みバッチは二度と実行しない
- **失敗したバッチだけ**再試行する（成功行を巻き込まない）
- 一時停止は現バッチ完了後 / 未実行だけ取消可 / **書き込み済みは取消不可**
- 計画（下見の 作成候補 + 更新候補）を**超えて書けない**。毎回検算する
- 取り込んだ行に `CreatedBy=customer-import` / `ImportBatchId` / `ImportedAt` を刻む
- 監査ログはハッシュのみ（アドレス・氏名を入れない）
- 戻すのは**削除ではなく印を外す**方向。**取り込みと配信を同じ操作にしない**

#### 大量取り込みの親ジョブ（`importJobModel.js` / `admin-customer-import-job.js`）

残り 14,284 件を 1 回 100 件の単発 run で処理すると**約 143 回**になる。人が 143 回ゲートを
開け閉めするのは現実的でないので、**管理者は 1 回だけ開始し、内部で 100 件以下の子バッチへ
分割**する。単純に `FIRST_RUN_MAX_ROWS` を引き上げて単一の同期 Function で大量処理する案は
採らない（26 秒上限を超えると「作成済みだけ残って結果が返らない」最悪の状態になるため）。

**1 呼び出し = 子バッチ 1 つ。** 100 件は実測 9〜13 秒で 26 秒上限に収まり、
進捗が常に確定した状態で保存される。画面が完了まで**逐次**呼び直す（並行に走らせない）。

| 状態 | 意味 |
|---|---|
| `PLANNED` | 開始済み。**まだ 1 件も書いていない** |
| `RUNNING` | 子バッチを処理中 |
| `PARTIAL` | 失敗が混ざって終わった / 例外で中断した。**続きから再開できる** |
| `COMPLETED` | 対象を書き終えた。**再実行できない** |
| `FAILED` | 続行不能で終了。**再実行できない** |
| `CANCELLED` | 取り消した。**作成済みは消さない**・再実行できない |

##### 正本と排他は Upstash Redis（Blobs 方式は破棄）

Netlify Blobs は同一キー競合が **last-write-wins** で、`onlyIfNew` / `onlyIfMatch` も
best-effort でしかない（premium-plus canary #13 で実 lost-update を確認・
`docs/PREMIUM_PLUS_STORAGE_DESIGN.md`）。**リースは排他にならない**。
また Airtable の `Source` 件数だけでは **snapshot / 失敗 / 未処理 / cancel 境界 /
operationId** を復元できず、ImportJobs テーブルの新設は **schema 変更**にあたる。

そこで **Upstash Redis**（AK の既存基盤・入金確認メール v2 で本番稼働中）を採る:

1. **グローバルロック** `customer-import:lock:global` を `SET NX EX` + `INCR` fencing token で取る。
   **AK 全体で write ジョブは同時に 1 つ**。job 単位ではないので**異なる `batchId` 同士の競合も拒否**する。
   **取れなければ Airtable を一切読まない・書かない**
2. **行 claim は正規化メールに対してグローバル**: `customer-import:email:<sha256(normalizedEmail)>`。
   **`batchId` で区切らない**（区切ると別 batchId が同じメールを同時 claim できてしまう）。
   作成の**前**に `EVAL`（Lua）で 100 件を 1 往復 atomic 取得する
3. **親 ImportJob の正本は Redis**。snapshot は chunk 分割（500 件ずつ）して固定し、
   `snapshotFingerprint` で開始後の差し替えを検知する
4. Customers の実在判定は **第二防御**。**同時実行排他の代替ではない**

###### 不変条件（順序を崩さない）

グローバルロック → 正本読み込み → snapshot 検証 → 子バッチ claim →
**行 claim（Lua）** → **書き込み直前にロック所有権と fencing token を再検証** →
所有権を失っていたら **create しない** → create 成功を確認した行だけ `CREATED` へ。

**claim は Airtable で作成済みと確認できるまで解放しない。** 回収は reconciler だけが、
次を**すべて**確認してから行う: Customers に同メールが無い / 同 `Source` の行が無い /
claim が期限切れ / 旧 fencing token が現在値より古い。

###### 保証すること・しないこと

- **保証**: Redis が正常なときの **at-most-once claim**（＝二重作成が起きない）
- **保証しない**: literal exactly-once。claim 後・create 前のクラッシュは
  「claim 済み・未作成」を残す。これは**重複ではなく取りこぼし**（安全側）で reconciler が回収する
- **Redis 異常時は新規 Airtable 書き込みを全面停止（fail-closed）**:
  到達不能 / Lua 結果不明 / lock 状態不明 / 正本が読めない / claim 不整合 / データ欠損の疑い

###### 突合は 4 点（不一致なら自動続行しない）

Redis job counters / Redis 行 claim 状態 / Airtable `Source` 件数 /
**Customers 全体の正規化メール重複数**。
説明できない不一致は `BLOCKED`、claim 済み・未作成が残るときは `PARTIAL` とし、**進めない**。

##### ジョブの二重ゲート（`canStartImportJob` / `canStepImportJob`）

1. `CUSTOMER_IMPORT_WRITE_ENABLED=true`（**開始と続行の両方**に掛かる）
2. 開始時の確認文字列 `IMPORT-JOB <batchId> <対象総数>` — 総数に紐づくので使い回せない

加えて fail closed で断るもの: 停止リストが取れない / 開始時と違う CSV（指紋不一致）/
リース保持中 / 完了・取消・失敗のジョブ / 計画総数に到達済み / 同じ batchId のジョブが既にある。

##### 子バッチの分割

| 項目 | 値 |
|---|---|
| 子バッチの上限 | **100 件**（`JOB_CHILD_MAX_ROWS = FIRST_RUN_MAX_ROWS`。`Math.min` で緩められない） |
| Airtable への書き込み | **10 件ずつ**（`CREATE_CHUNK_SIZE`。executor をそのまま再利用） |
| 14,284 件のとき | 子バッチ **143 個**（最後の 1 個は 84 件） |

#### 実行の二重ゲート（`importWritePlan.canRunFirstImport`）

**両方そろわなければ 1 件も書かない**（fail closed）:

1. `CUSTOMER_IMPORT_WRITE_ENABLED=true`（production は**未設定のまま**）
2. 実行時の確認文字列 `IMPORT <batchId> <件数>` — **バッチと件数に紐づくので使い回せない**

加えて **初回は 1 回 100 件まで**（`FIRST_RUN_MAX_ROWS`）。101 件以上の指定は `over_limit` で拒否。

#### 書き込みの手順（`importWriteExecutor.js`・I/O 注入でテスト可能）

- 書き込み**直前**に Customers を取り直し、下見のあとに増えたアドレスを弾く
- 行ごとの冪等キー `sha256(import-create:batchId:email)` で同じ行を二度作らない
- **まとめ書き（bulk create）**: Airtable の上限どおり **1 リクエスト 10 件**。
  1 件ずつだと 1 件約 273ms（実測）で 100 件が約 35 秒となり、同期 Function の上限を超えて
  **「作成済みだけ残って結果が返らない」**状態になるため。10 件ずつなら 100 件でも 10 リクエスト
- **チャンクが失敗したら 1 件ずつ書き直して原因を切り分ける**（1 件の不備で 10 件を曖昧にしない）
- **429 / 5xx だけ**再試行（指数バックオフ・最大 3 回）。**検証エラー（4xx）は再試行しない**
- **許可外の列が 1 つでもあれば 1 件も書かない**（適格判定は書き込みより前に全件通す）
- 1 件失敗しても他行を続行し、成功 / 除外 / 失敗を**行ごとに記録して突合**する
- 許可列以外が 1 つでも混ざったら**そのバッチを止める**
- 監査ログは rowKey のハッシュのみ（アドレス・氏名を残さない）

#### rollback（初回は削除しない）

対象は `Source = "customer-import:<batchId>"` の行だけ。**既定は隔離**（削除しない＝履歴を消さない）。

**A. 隔離（既定・推奨）**

1. Airtable で `Source = "customer-import:<batchId>"` を絞り込み、件数が実行件数と一致するか確認
2. `プラン` は `Free` のまま据え置く（**課金・特典フィールドは元々空**なので触らない）
3. 配信対象から外す（キャンペーンのセグメント条件で `Source` のこの値を除外する）
4. 記録として残す。**レコードは消さない**

**B. 削除（別の高リスク操作・別承認）**

作成直後で、次を**すべて証明できた場合にのみ**実施する:

- そのバッチのアドレスへ**メールを 1 通も送っていない**
  （`CampaignDeliveries` / `ScheduledEmails` / `EmailEvents` に該当バッチ由来の行が無い）
- **会員として利用されていない**（`最終ログイン` が空・`認証トークン` が未発行）
- **外部から参照されていない**（`StepEnrollments` などのリンクが空）

手順: 上記 3 点を read-only で確認 → 件数を記録 → `Source` 一致の行だけを削除 →
削除後の件数が「実行前の Customers 件数」に戻ることを突合。

⚠️ **削除はコードから行わない。** 実行 Function に DELETE の綴りを持たせない（guard で固定）。
Airtable 画面での手作業に限る。**現時点で rollback は未実施。**

書き込みゲート **`CUSTOMER_IMPORT_WRITE_ENABLED`（既定 OFF）**。
`admin-customer-import.js`（下見）には**書き込み経路が存在しない**（`action:'run'` は 501）。
実行は別 Function `admin-customer-import-run.js`（`plan` / `run`）に分離する。

#### 出さない情報（PII 非露出）

API 応答・画面・ログ・エラーのいずれにも
**メールアドレス / 氏名 / recordId / 行の中身**を出さない。返すのは
件数・理由コード・ハッシュ・列名だけ。13,000 行を DOM へ描画しない。

#### 承認境界

実 CSV の受領・実 CSV 内容の読み取り・本番 preview 保存・Airtable write・
Customers の作成/更新・import 実行・production env 変更・production deploy・
PR merge は**すべて別承認**。

（以下は #229 時点の設計メモ。上の表と重複する部分は上を正とする）

#### 受け付ける形

| 列 | 必須 | 用途 |
|---|---|---|
| `email` | **必須** | 突合の鍵 |
| `name` / `registered_at` / `source` / `note` | 任意 | 補助情報 |

- 列名のゆらぎ（日本語ヘッダ・大文字・空白）は吸収する
- **知らない列は取り込まない**（勝手に顧客レコードへ書かない）
- 文字コード: UTF-8 BOM を除去。復号失敗（U+FFFD）・CP932 取り違えを検出して**止める**
  （復号そのものは取り込み層の仕事。判定モジュールは痕跡を見つけるだけ）

#### メールアドレスの正規化

前後の空白・引用符・`mailto:` を落とし、NFKC で全角を半角へ、ゼロ幅文字を除去し、小文字化。
**`+alias` とドットは正規化しない**（別アドレスとして扱う人がいるため、同一視すると本人の意図と食い違う）。

#### 下見で必ず出す 4 区分

| 区分 | 意味 |
|---|---|
| **新規追加** | AK に無い → 追加の候補 |
| **既存更新** | AK にある → 更新の候補（既存の値は壊さない）|
| **除外** | 取り込まない（配信停止・バウンス・迷惑報告・停止リスト・現役有料・ファイル内重複・不正）|
| **要確認** | 人が決める（AK 側の重複・共用アドレス・文字化け・停止リスト未確認）|

**総行数 = 新規 + 更新 + 除外 + 要確認** が常に成り立つ（崩れたらテストが落ちる）。

#### 安全側

- **送ってはいけない相手は取り込まない**（取り込んでから除外するより安全）
- **現役の有料会員を無料リストとして取り込まない**（プランを壊す事故のもと）
- 配信基盤の停止リストを確認できなければ**要確認へ倒す**（fail closed）
- 下見の戻り値に**アドレス・氏名を含めない**。ログにも出さない。Git にも実データを置かない
- 冪等キーは `sha256(import:batchId:email)`。**batchId を塩に使い、アドレスを復元できない**

#### 実行の境界

`canRunImport` が次を**すべて**満たさなければ実行できない:
書き込み有効化 / 明示承認 / 下見の指紋一致（TOCTOU 防止）/ 書き込み件数の入力一致。

#### 取り消し

取り込んだ行には `ImportBatchId` が入る。取り消しは**そのバッチで新規作成した行だけ**を対象にし、
**削除ではなく印を外す方向**で戻す（履歴を消さない）。既存顧客の更新は更新前の値を同じバッチ記録に残す。
**取り込みと配信を同じ操作にしない**（取り込んだ直後に自動送信しない）。

### 成果追跡（単一源: `src/lib/crm/campaignOutcome.js`）

因果を断定せず **direct / correlated / unknown** の 3 段階で示す。
click 計測が無効な現状では direct は観測できないため、その事実も一緒に返す。

## カムバック施策の対象条件（正本 / 2026-08-03）

「カムバック」は **戻ってきてほしい人** への施策であり、いま払って使っている会員に配るものではない。

| 区分 | 意味 | カムバック対象 |
|---|---|---|
| `expired` 期限切れ | 元有料会員で有効期限が過ぎている | **対象** |
| `withdrawn` 退会済み | **旧 Stripe の課金停止のための状態**。メール拒否の意思表示ではない | **対象** |
| `dormant` 休眠 | 契約が無い / 長期未ログイン。生まれ変わった AK を再利用してもらいたい相手 | **対象** |
| `active_member` 現在有効な有料会員 | いま課金が続いている | **原則 対象外**（明示許可 + 人数入力一致が必要）|
| `unknown` 状態不明 | 判定できない（推測しない）| 対象外 |

### 明記しておく前提

1. **「退会済み」は送信禁止ではない。** 退会は課金契約の状態であって受信拒否ではない
   （退会受付メールでも「メルマガは引き続き配信されます」と案内している）。
   メールを止める意思表示は `UnsubscribedAnalyticsKeiba` と provider suppression が担う。
   **この 2 つは絶対に緩めない。**
2. **無料会員に「期限切れ」という概念は無い。** `有効期限` に過去日が入っていても
   無料である限り「期限切れ」と表示しない。無料・契約なしは **休眠かどうか** で見る。
3. **付与できる相手と、メールを送ってよい相手は一致しない。**

   | | 無料付与 | 案内メール |
   |---|---|---|
   | 既に同じ特典を持っている | 付与しない（弱い付与で権利を縮めない）| **送れる** |
   | 配信停止 / blacklist / バウンス | 付与できる場合がある | **送らない** |
   | 退会済み | 付与できる | **送れる** |

   したがって **付与成功者への案内メール**（引き継ぎ導線）と
   **付与できなかった人への一般カムバック案内**（通常の顧客選択）は **別の操作**として扱う。

判定の単一源は `src/lib/entitlements/comebackAudience.js`。画面・Function に再実装しない。
上記の前提は `src/lib/entitlements/comebackAudience.test.mjs` で固定してある。

### 退会・課金停止の元会員への無料付与（2026-08-04 / 施策の宣言で決まる）

上の表は「退会済み＝付与できる」と定めているが、**実装は 3 か所で退会者を締め出していた**。
その結果、元の対象者 65 名のうち期限切れ 28 名だけが Light 30 日無料を受け取り、
**退会済みの元有料会員 37 名は 1 人も対象にできなかった**。

| 場所 | 何をしていたか |
|---|---|
| `comeback/comebackGrantPlan.checkGrantable` | 退会を `withdrawal_blocked` で弾く（付与できない）|
| `auth/memberResolution` | 退会を無料特典より**先**に評価する（付与しても効かない）|
| `entitlements/resolveEntitlements` | 退会で `canLogin=false` → 特典が常に無効 |

#### 施策は**特典カタログの宣言**で決まる（コード修正なしで増やせる）

判定の単一源は **`src/lib/entitlements/comebackPolicy.js`**。施策名を 1 つも知らず、
`promotionOfferCatalog.js` の `offer.comeback` を読んで正規化するだけ。
**新しい施策を足す = 該当 offer に `comeback: {...}` を書く。それだけ**（PR・deploy は不要）。

| 項目 | 意味 |
|---|---|
| `audienceSegments` | 対象区分（`expired` / `withdrawn` / `dormant`）|
| `allowWithdrawn` | 退会・課金停止の元会員を対象にしてよいか |
| `grantTier` / `durationDays` | 何を何日開放するか（**期間限定のみ**・上限 365 日）|
| `campaignId` / `campaignVersion` | 付与後に送る案内メール（対応表はここから自動生成）|
| `requiresSuccessfulGrant` | 付与に成功した人だけをメールへ引き継ぐ |
| `restoresPaidContract` | **false 以外は受け付けない**（課金契約の復帰は入金確認フローだけ）|
| `preserveWithdrawalRequested` | **true 以外は受け付けない**（退会の記録は書き換えない）|
| `allowedEntitlements` / `forbiddenEntitlements` | 開いてよい / 絶対に開かない権利 |

現行の宣言（`light-30d-free`）: segments=expired+withdrawn / allowWithdrawn=true /
light 30 日 / `comeback-light-30d-granted:v2` / restoresPaidContract=false /
preserveWithdrawalRequested=true / allowed=[light] / forbidden=[premium, sanrenpuku, purchase]。

#### 権限側も同じ宣言から決まる

`honorsGrantDespiteWithdrawal()` が「宣言された施策のどれかと形が一致するか」だけで判定する
（ティア・期間内・宣言日数以内・`*GrantOp` あり・取消/不整合でない・`ForceLogout` でない）。
`resolveEntitlements` は `allowedEntitlements` に載った権利だけを開く。
付与側だけ直すと「付与できたのに使えない」が再発するため、**両方を 1 ファイルに置く**。

#### 緩めないもの（fail closed のまま）

`ForceLogout` / アカウント停止 / テストアカウント / メール不正 /
`UnsubscribedAnalyticsKeiba` / provider suppression / blacklist（hard・soft とも）。
**`ForceLogout` は課金の状態ではなく安全上の措置**なので、退会と同列に扱わず宣言でも緩められない。
理由コードも `withdrawal_blocked` と `force_logout_blocked` で**分ける**
（同じ表示にまとめると「施策で許可すれば通るのか」が読めない）。

#### 同一メールアドレスの重複レコードは付与しない

`auth/customerLookup.classifyCustomerMatches` は同じアドレスが 2 件以上あると
**CONFLICT として fail closed でログインを拒否する**。付与しても本人は使えないので、
`checkGrantable` が `duplicate_email` で弾く（レコード統合が先）。

#### Step 2「選べるか」と Step 3「付与できるか」を分ける

管理画面は **Step 1〜2 対象者を探す・選ぶ → Step 3 特典を決める** の順なので、
Step 2 の時点では特典が決まっていない。ここで `checkGrantable` をそのまま使うと
「まだ選んでいない特典」を基準に判定してしまい、**退会・課金停止の候補が全員
「対象外」→ 選択 0 名 → Step 3 へ進めない**という行き止まりになる（本番で発生）。

| 関数 | いつ使うか | 何で決まるか |
|---|---|---|
| `checkSelectable(fields, {duplicateEmail})` | **Step 2**（候補として選べるか）| **絶対除外だけ**：メール未登録・不正 / 同一アドレスの重複 / 停止・テスト / `ForceLogout` |
| `checkGrantable(fields, {allowWithdrawn, duplicateEmail})` | **Step 3 以降**（この特典へ付与できるか）| 上記 ＋ 退会の可否（施策の宣言次第）|

`checkGrantable` は内部で `checkSelectable` を呼ぶので、**判定は 1 本のまま**。

- **`WithdrawalRequested` だけを理由に Step 2 で選択不可にしない**
- 特典 未選択のうちは `grantEvaluated=false` で「Step 3 で特典を選ぶと判定します」と表示し、
  勝手な基準で「付与不可」と出さない
- **既定で特典を選ばない**（旧実装は Light 永久無料が既定で、それが暗黙の判定基準になっていた）。
  追従バーも Step 3 未選択なら「特典: 未選択」
- Step 3 で特典を決めた時点で選択済みを再判定し、対象外を**件数と理由付きで**外す
  （`cbPruneSelectionForOffer`）。黙って減らさない
- Step 4 dry-run と実行直前も同じ `checkGrantable` を通る

本番実測（read-only）: 退会・課金停止 37 名 → **Step 2 選択可能 36 / 選択不可 1（重複アドレスのみ）**、
**Step 3 で Light 30 日無料を選ぶと 36 名が付与可能のまま維持**、
退会者非対応の Light 永久無料を選ぶと 0 名（36 名が理由付きで対象外）。

固定テスト: `src/lib/entitlements/comebackPolicy.test.mjs` /
`src/lib/comeback/comebackWithdrawnGrant.test.mjs` /
`src/lib/comeback/adminComebackUi.guard.test.mjs`

## 販売CTA の自動判定を管理画面で確認する（2026-08-07）

管理者が **「今なぜこの CTA が出ているのか」を管理画面だけで読み切れる**ようにする。
判定そのものは変更しない — しきい値・優先順位・fail closed 条件は従来どおり。

### 管理画面（`/admin/premium-plus-eligibility` の詳細パネル）に出すもの

| 項目 | 内容 |
|---|---|
| 三連複保有 | あり / なし |
| ROUTE | A（三連複購入者）/ B（Premium 30日）/ C（管理者指定）/ 対象外 |
| Premium加入からの経過 | 日数 / ROUTE A は **「ROUTE A（三連複保有）のため判定対象外」** / それ以外で `PaidAt` が無ければ **「加入日（PaidAt）が未記録」**（下記）|
| **自動判定CTA** | `UpsellTarget` を無視して auto で解決した結果（三連複 / Plus / なし）|
| **自動判定の理由** | 具体的な 1 文。ROUTE B なら「Premium加入から30日以上経過（42日）・三連複未購入のため Plus を自動表示」|
| 現在の設定 | Airtable `UpsellTarget`（自動 / 三連複 / Plus / なし）|
| 顧客に表示されるCTA | 最終結果（顧客側 resolver と同一）|
| 実表示の理由 | 具体的な 1 文 |

手動指定が自動判定と違う結果になっているときは、その旨を明示する。

### 「自動」の意味（管理画面に常設）

1. Plus の販売条件が成立している → **Plus のみ**表示
2. それ以外で三連複を購入できる → **三連複のみ**表示
3. どちらでもなく Plus の予告段階 → **Plus の予告のみ**表示
4. **2 商品を同時に表示することはない**

### `daysSincePremium = null` は 2 通りある（混同禁止）

`resolvePlusRoute` は **ROUTE A で最初に短絡し、`daysSincePremium` を常に `null`** で返す。
三連複保有者に「Premium 加入からの 30 日」は無関係だからで、**`PaidAt` が無いという意味ではない**。

| null の理由 | 表示 |
|---|---|
| ROUTE A（三連複保有）＝ 判定対象外 | 「ROUTE A（三連複保有）のため判定対象外」 |
| `PaidAt` が本当に無い（2026-07-10 の入金確認フロー刷新より前の会員）| 「加入日（PaidAt）が未記録」 |

`null` を一律「未記録」と表示すると、`PaidAt` を持つ三連複会員に**データ欠損だと誤読させる**
（2026-08-07 の表示不備。本番 ROUTE A 3 件のうち 2 件が該当していた）。

文言の正本は `describeDaysSincePremium(days, { route, hasPaidAt })`。
**管理画面側で `daysSincePremium == null` から文言を決め打ちしない**（guard テストで禁止）。

### 手動上書き

`自動 / 三連複 / Plus / なし` の 4 択（従来どおり・単一選択）。
**明示指定でも各商品の販売資格・契約状態・blocked 等の fail closed 条件は再評価する**
（保有済みへの三連複 CTA / blocked への Plus CTA は手動でも出ない）。

### 実装の分担（判定と説明を混ぜない）

- 判定の正本: `src/lib/upsell/upsellTarget.js` / `src/lib/premiumPlus/premiumPlusRelease.js`
- **説明の生成: `src/lib/upsell/upsellExplain.js`（純粋・read-only）**。
  しきい値も優先順位も持たず、既存 resolver の戻り値を日本語にするだけ
- 「自動ならどうなるか」は `resolveUpsellForCustomer({ ..., targetOverride: 'auto' })` で求める。
  **`targetOverride` は管理経路専用**。顧客向けページ / API では使わない（guard テストで固定）

固定テスト: `src/lib/upsell/upsellExplain.test.mjs` /
`src/lib/upsell/upsellIntegration.guard.test.mjs`

## 無料付与 → 案内メールの引き継ぎ（2026-08-03 / 自動化は 2026-08-04）

### 付与が成功したら**自動で**引き継ぐ（2026-08-04）

付与のあとマーケティングタブへ移っても対象が 0 名で、運用者が
「操作 ID から引き継ぎ直す」を開いて内部 ID を探して入力する必要があった。
内部 ID を人が扱う理由は無いので、**通常フローから手入力を無くす**。

| きっかけ | 何が起きるか |
|---|---|
| 付与が 1 名以上成功 | 応答の引き継ぎ票をそのまま採用 → **マーケティングタブへ自動遷移** → 対象・キャンペーンを自動セット |
| 同じタブの再読み込み | `sessionStorage` から復元（既存） |
| 別タブ・ブラウザを閉じた・付与だけ先に実施 | **「🎁 直近の付与成功者を引き継ぐ」1 クリック**（`handoffLatest`。入力なし） |
| 2 つ以上前の操作を指定したい | 「うまくいかないとき: 操作 ID を指定して引き継ぎ直す」（最終手段）|

- 画面に出るのは **人数と期限だけ**。`operationId` は表示しない（`describeHandoff`）
- `operationId` は URL にも `localStorage` にも載せない。`sessionStorage` に票として持つだけ
- 票に入るのは **人数と offerId** のみ。アドレス・氏名・recordId は 1 つも入らない
- 対象の正本は**毎回サーバーが `operationId` から再導出**する。票を書き換えても対象は増えない
- 期限は**付与時刻（`*GrantedAt`）から**測る（保存値を信用しない）。既定 24 時間
- キュー登録したら票は**使い切り**（`markHandoffQueued`）＝二重登録・二重送信を防ぐ
- 案内キャンペーンは**施策の宣言**（`offer.comeback.campaignId` / `campaignVersion`）から自動選択

`handoffLatest` は**入力を受け取らない** read-only API。実データから
「`*GrantedAt` が最も新しい 1 操作」だけを選び（`pickLatestGrantOperation`）、
TTL 切れ・取消済み・付与時刻不明は候補にしない。過去の操作は掘り起こさない。



無料付与の成功者を、**再検索・再選択せずに**案内メールの文面編集 → dry-run →
キュー登録 → 実送信確認へ渡す導線。付与とメールは**内部処理として分離したまま**にする。

### 付与とメールは融合させない

- 無料付与の**成功前にメールを送らない**
- 付与に**失敗した顧客をメール対象へ含めない**
- **一部成功なら、成功した分だけ**を引き継ぐ
- **メール送信の失敗を理由に、成功済みの無料付与を巻き戻さない**
- 付与とメール送信を**同一トランザクションのように扱わない**

`admin-comeback-grants` は従来どおり **メールを 1 通も送らない**
（SendGrid / ScheduledEmails / CampaignDeliveries に触れない。guard テストで固定）。

### 引き継ぐのは「操作 ID」だけ

採用方式: **`operationId` を鍵にし、対象は毎回サーバーが Customers から再導出する。**

無料付与が成功すると Customers の `LightGrantOp` / `PremiumGrantOp` にその操作の
`operationId` が書かれる。つまり **付与成功そのものが既に台帳**であり、成功者リストを
別に保存する必要がない。

| | 内容 |
|---|---|
| 引き継ぐ値 | `operationId` と件数だけ（**PII なし・recordId なし**）|
| 対象の確定 | dry-run / キュー登録のたびに Customers を読み直し、`operationId` 一致行から導出 |
| 保管場所 | ブラウザの `sessionStorage`（識別子と件数のみ）。**URL には載せない** |
| 有効期限 | **2 時間**（`HANDOFF_TTL_MS`）。**付与時刻 `*GrantedAt` を基準**にサーバーが測る |
| 使い切り | キュー登録したら再利用不可。同じ相手へ再送するには明示的な引き継ぎ直しが必要 |

採らなかった案:

| 案 | 却下理由 |
|---|---|
| sessionStorage に recordId 配列を持つ | クライアントが任意の相手を注入できる。期限も持てない |
| 新しい handoff token 台帳（Airtable / Blobs）| 保管場所とスキーマが増える。付与成功が既に台帳なので不要 |

### 安全性

- **recordId 改ざんに耐える**: 引き継ぎモードではクライアントの `recordIds` を**一切読まない**
- **失敗者が構造的に混ざらない**: 付与できなかった行には grant フィールドが書かれていない
- **取り消し済みは対象外**: revoke 後の行は導出から外れる
- **期限切れ・付与時刻不明は fail closed**（410 / 409 で停止。副作用なし）
- **既存の除外判定を 1 ミリも緩めない**: provider suppression / EmailBlacklist / 配信停止 /
  既送信（`DeliveryKey` 冪等）/ キャンペーン固有条件は従来と**同じ経路**。
  provider suppression を確認できなければ **1 通も送らない**

### 画面の挙動

| 状況 | 挙動 |
|---|---|
| 付与成功後 | 成功人数・付与できなかった人数・**PII なしの理由集計**を出し「成功者へ案内メールを作成」を表示 |
| 付与 0 名 | ボタンを押せない（`aria-disabled`）|
| 同じタブの再読み込み | 引き継ぎは維持される |
| 別タブ / 別ウィンドウ | `sessionStorage` は共有されないので引き継ぎ無し |
| 期限切れ・使用済み | 理由を 1 度知らせて破棄。サーバー側でも同じ判定をするので通っても弾かれる |
| キュー登録後 | 使い切り。同じ相手へ再送するには付与結果から引き継ぎ直す |

「送信予定文面の例」（旧「案内文面プレビュー」）は閲覧専用で終わらせず、
**例であることを明示**したうえでメール作成工程へ接続する。実際に送る件名・本文は
メール作成工程（`campaignContentDraft.js`）で編集し、そこで確定した文面だけが送信される。

### 送信工程は既存機構をそのまま使う（再実装しない）

キュー登録したジョブの `Notes` に `handoff:<operationId>` を残し、
どの付与操作から来た配信かを後から辿れるようにする。

| 目的 | ファイル |
|---|---|
| 引き継ぎの単一源 | `src/lib/comeback/comebackEmailHandoff.js` |
| 引き継ぎ票の発行 | `netlify/functions/admin-comeback-grants.js`（`apply` 応答の `handoff`）|
| 対象の再導出 | `netlify/functions/admin-marketing.js`（`grantOperationId`）|
| テスト | `comebackEmailHandoff.test.mjs` / `comebackHandoffHandler.smoke.test.mjs` / `comebackHandoffContract.guard.test.mjs` |

## Light 無料体験 → Premium の道のり（2 フェーズ / 合計 24 接点 / 2026-08-15）

### 何を約束しているか

**1 人あたり最大 24 通**の接点を作り、反応（開封・クリック・購入・配信停止・バウンス）で
継続 / 停止を決める。人が 145 回手操作しなくても運用できること。

### なぜ 2 キャンペーンに分かれているか

無料体験は **30 日で終わる**。最短 3 日間隔 + 無反応での間隔延長では、
体験中に届くのは **6 通前後**（統合テストで実測）。
7 通目以降を体験中フェーズに置くと、期限切れの相手へ「無料期間中です」と書いた
メールを送ることになり、**事実と食い違う**。

| フェーズ | campaignId | 通数 | 通し番号 | 対象条件 |
|---|---|---|---|---|
| 体験中 | `light-trial-to-premium-sequence` | 6 | 1〜6 | `requiresActiveGrant: {tier:'light', termedOnly:true}` + 取り込みコホート |
| 体験終了後 | `light-trial-post-expiry-sequence` | 18 | 7〜24 | `requiresExpiredGrant: {tier:'light'}` + 取り込みコホート |

通し番号（touch）の変換は **`src/lib/marketing/journeyModel.js` が単一源**
（`journeyId = light-trial-to-premium-v1` / `maxTouches = 24`）。

### フェーズ移行（handoff）

**記録を作らない。** 毎 tick、そのときの事実から導出する:

1. 体験中フェーズは期限切れを `grant_expired` として止める（**脱落ではない**）
2. 終了後フェーズは `requiresExpiredGrant` で「痕跡があり期限切れ」の人を対象にする
3. 購入・配信停止・バウンス・苦情・suppression・対象外は既存の単一源が止める
4. 期日が来たら通常の安全経路（sequence 判定 → dry-run → 指紋 / contentHash /
   shellVersion 固定 → queue → 送信直前 dry-run → `expectedWillSend` 付き Background）

導出なので**二重に作られようがない**（統合テストで固定）。

### 止める条件と、止めない条件

**即停止**: 購入 / 配信停止 / ハードバウンス / 苦情 / provider suppression / 対象外
（`grant_revoked` / `grant_lifetime` / コホート外）。

**止めない**: 単なる無反応。間隔は伸ばすが（無反応 3 連続で 2 倍）、24 通までは進む。
短期の出しすぎ防止（最短 3 日 / 7 日 2 通）と、送信直前の横断頻度ガードは維持する。

### 文面の約束

- 終了後の文面に「無料体験中」「まだ無料で利用できます」等、**事実と異なる表現を置かない**
  （カタログ検証で禁止語を検査）
- 終了後は `{{grantExpiry}}`（体験の終了日）を差し込まない
- 24 通すべて `action=preview` で**送らずに確認できる**

### version ルール（連続配信）

DeliveryKey = `campaignId × version × step × 受信者`。version を上げると
**1 通目から全員へ配り直し**になるため、単発キャンペーンと同じ扱いにしない。

| | 扱い |
|---|---|
| 末尾への追加 | version 据え置きで**許可**（既存 Step の鍵を変えない） |
| 未送信 Step の修正 | version 据え置きで**許可**（`LOCKED` に記録） |
| **送信済み Step の変更** | **禁止**（`campaignCatalog.test.mjs` が逐語で凍結） |

送信済み: `light-trial-to-premium-sequence` の **Step1**（2026-08-15 / 10 名）。

### 展開の完成条件（**正本: `astro-site/src/lib/marketing/rolloutTarget.js`**）

| 項目 | 値 |
|---|---|
| 対象 | 取り込みコホート **約 15,000 名** |
| 目標 | 正常時は**同日中に自動で配り切る**（`sameDay: true`） |
| 1 日上限 | **dailyLimit=15000** |
| 論理バッチ | **batchSize=500** |
| 付与 1 回 | **200**（`GRANT_OPERATION_MAX`）。500 名は **200 + 200 + 100** に分割 |
| 1 バッチ | 付与 3 + queue 1 + 送信起動 1 = **5 tick**（cron 2 分 → 30 バッチで約 5 時間） |

- 各論理 500 名は **付与 → Step1 queue → dispatch → `PENDING=0` / `outstandingStep1=0` 確認**
  を経てから次のバッチへ進む
- **人間は 500 名ごと・日ごとの再開操作をしない**（開始は `alwaysArmed: true` の 1 回だけ）
- 正常なら候補 0 まで自動継続し **`completed`** へ入る。
  `completed` 後は cron が動いても**新規付与 0**（既に配った人の Step2〜24 は続く）
- **異常時だけ auto-stop** し、人が原因を解消して開始し直すまで再開しない
- 二重付与・二重 queue・二重送信は既存の **`operationId` / `DeliveryKey` / 関所 / CAS** で防ぐ
- 大規模の touch 集計は **paged scan**（`action=touchMeasurementPage` /
  `npm run scan:touch-measurement`）が正規経路。**単一 Function の全件走査へ戻さない**

⚠️ **「500 名/日」は仕様ではない。** 2026-08-17 に 500 名で止めたのはカナリアと障害修正のため。
   運用を一時的に絞るときは `rolloutStart` の引数（state）で絞る。**目標そのものは下げない。**
   目標値を変えるには `rolloutTarget.js` と本節を**同時に**直す必要がある
   （`rolloutTargetContract.test.mjs` が突き合わせているので、片方だけでは CI が落ちる）。

### 管理画面（`action=rollout`）

体験中 / 体験終了・フォロー中 / 購入 / 停止 / 24 通完了 / 現在の通し番号 / 次回予定 /
閉じている env と、そのせいで止まっていることを返す。
人数の主計は**終了後フェーズの集計**から作る（両フェーズは同じ母集団なので、
単純に足すと 1 人を 2 回数える）。まとめ方は `journeyTotals.js` が単一源。

---

## グループ配信の単位（2026-08-17 / 同日複数バッチ）

約 15,000 件を安全に配るため、**同じ日に複数バッチ**を回せる。

| 概念 | 意味 |
|---|---|
| `batchSize` | **1 回に配る人数**（例 500）。**必須**（既定値で代用しない） |
| `dailyLimit` | **1 日に配れる合計人数**（回数ではない。例 15000）。**必須** |
| `ABSOLUTE_MAX_PER_DAY` | 絶対上限 **20000**（状態が壊れても超えない。15,000 件を 1 日で配り切れる） |
| `lastRunDay` | **今日の集計がどの日のものか**（「1 日 1 回」の禁止札ではない） |
| `batchSeq` | 今日のバッチ通し番号。`operationId` の枝番になる |

**「1 日 1 回」は廃止した。** 代わりに次が二重付与・二重送信を防ぐ:

1. **関所**（`previousOutstanding > 0` なら次を始めない）＝ バッチの直列化
2. 1 日の合計上限
3. **バッチごとに一意な `operationId`**（`light-trial-YYYY-MM-DD` / `-b2` …。
   1 バッチ目は従来の形なので既存データと互換。同じ値の再実行は冪等）
4. DeliveryKey（campaign × version × step × 受信者）
5. kill switch（全アクションに優先）

**バッチ間の健全性チェック**（`batchHealth.js`）: 2 バッチ目以降は前バッチの
failed / duplicate / bounce / complaint / unsubscribe / outstanding / suppression を確認し、
**数えられない値があれば進まない**。異常なら `stage: 'paused'` へ落として自分で止まる。

---

## 配信イベントの計測（2026-08-16 / 1 通ごと）

### 保存先

| 場所 | 役割 |
|---|---|
| **Netlify Blobs**（`ak-email-events`） | **正本**。生ログを append-only（`MARKETING_EVENT_SINK=blob`） |
| **Redis**（`ak:delivery-events:<DeliveryKey>`） | 1 通ごとの索引（delivered / first open / last open / open 回数）。再構築できる写し |
| **Redis**（engagement signal） | 受信者ごとの反応集計（どの通かは持たない） |
| Airtable `EmailEvents` | **書かない**（行数が Airtable の 37% を占めたため移設済み） |

### 判断は DeliveryKey 完全一致

「この人がこの touch を開いたか」は **DeliveryKey**（campaign × version × step × 受信者の
sha256）でしか結ばない。受信者ごとの「最新 open 時刻」から推測すると、
古いメールを後から開いたときに別 touch へ誤帰属する。

### 未計測は「無反応」ではない

| 状態 | 扱い |
|---|---|
| delivered あり + open あり | 反応あり |
| delivered あり + open なし | **観測できた**無反応（減速の材料になる） |
| delivered を確認できない / 索引が読めない | **未計測**（無反応として数えない・減速も停止もしない） |

`click` は provider 側で OFF（アカウント全体の click tracking はマジックリンクを壊すため）。
**false と捏造せず unknown のまま**にする。

### 読み取りの上限

- 展開の運用状態は 6 つ（`src/lib/marketing/rolloutOperationalState.js` が単一源）:
  `running` / `waiting_previous` / `daily_limit_reached`（**翌日自動継続**）/ `completed` /
  `paused` / `auto_stopped`（**人が直すまで再開しない**）
- 管理画面 `action=touchMeasurement` … Blob 全件走査 **なし**、Redis は最大 500 鍵の bounded read。
  **配信台帳も全件走査しない**（1 ページ = cursor 方式。全体は `action=touchMeasurementPage` を辿る
  `npm run scan:touch-measurement`。数え切れないときは数字を返さない）
- `action=eventBackfillDryRun` … Blob は**日付で絞って**読む。**書き込みは別承認**

---

## 旧三連複会員は **Light 永久無料** として再スタートする（2026-08-25 確定）

### 確定した仕様

旧 `Premium Sanrenpuku` / `Premium Combo` で**期限切れ**になっている会員（本番実測 18 名）を、
**Light 永久無料会員として再スタート**させる。**購入履歴の追加調査は復旧の条件にしない**
（顧客維持・既存顧客優遇の方針）。

| 項目 | 確定内容 |
|---|---|
| 与えるもの | **Light 永久無料**（`LightGrantLifetime`。無料権利であって課金契約ではない）|
| 抹消するもの | 過去の三連複閲覧権（`プラン` を `Free` にし、旧三連複ティアを消す）|
| 与えないもの | **`LifetimeSanrenpuku` は付与しない**。対象者が持っていれば**解除する** |
| 復活させないもの | **馬単 Premium / その他 Premium 権限**（`有効期限` は書き換えない）|
| 退会済みの会員 | **Customers 上に退会履歴を残さない**（`WithdrawalRequested` / `WithdrawalDate` /
`WithdrawalReason` / `CancelledAt` をすべて空にする）|
| 消さないもの | `有効期限` / `PaidAt` / ポイント / `Memo` / `Source` /
決済・入金・監査・メールイベントの**履歴データそのもの**（別テーブル）|
| 判定式 | **緩めない**。旧プラン名だけで自動的に権利を配る実装にはしない |

単一源: `src/lib/entitlements/legacySanrenpukuNormalization.js`（純粋・I/O なし）。
検証: `legacySanrenpukuNormalization.test.mjs`。

### 書き込みが 2 種類に分かれる理由

無料権利の付与経路（`promotionalGrants.js`）は `プラン` / `Status` / `有効期限` /
`WithdrawalRequested` を **構造的に書けない**（`PROMO_FORBIDDEN_FIELDS`）。
課金契約と無料特典を混ぜないための設計なので、その境界は壊さない。

1. **無料権利の付与** … `buildGrantFields`（Light / lifetime）が組み立てた列
2. **契約側の正規化** … `プラン` / `PlanType` / `WithdrawalRequested`

書いてよい列は allow-list で固定し、それ以外が混ざったら組み立て自体を捨てる（fail closed）。
**変わる列しか書かない**（同じ値の書き戻しで監査を汚さない）。

### 退会痕跡を Customers に残さない理由（2026-08-25 確定）

対象者は**再スタート**なので、日常運用データに退会日・退会理由を残すと
**以後の作業のたびに「過去に退会した会員」として問題視される**。
実際に読んでいるのは次の 2 か所で、どちらも画面へ出す:

- `marketing/customerDossier.js` … カルテの `withdrawalDate`
- `marketing/customerTimeline.js` … タイムラインに「退会申請（理由: …）」を表示

**監査に必要な履歴は別データとして残る**。ここで空にするのは Customers の運用列だけで、
決済・入金・メールイベント・操作履歴のテーブル（`EmailEvents` / `CampaignDeliveries` /
`PromotionalOffers` / `CouponOperationHistory` 等）には一切触れない。

⚠️ **前例と同じ扱い**。既存の入金確認フローも、再開時に同じ 3 列を空にしている
（`payments/bankPaymentFlow.js` / `send-payment-confirmation-auto.js`）。新しい概念ではない。

⚠️ `CancelledAt` は Customers に存在するが**コードからは 1 か所も読まれていない**。
対象 18 名は全員空（本番 read-only 実測）。値があるときだけ空にする。

### 対象にしない会員（fail closed）

買い切り保有（`LifetimeSanrenpuku=true`）/ `PlanType=Lifetime` / まだ有効 / 期限が無い /
停止アカウント（`Status` が suspended 系）/ そもそも旧プラン名でない。

### 対象者本人への案内メール（完成条件に含む・2026-08-25 確定）

正規化しただけでは**本人は気づかない**（ログインしていないから正規化が必要になった）。
**「今後は Light 会員として期限なく無料でログイン・利用できる」ことを本人へメールで知らせる**
までが本件の完成条件。

| 項目 | 確定内容 |
|---|---|
| 対象 | **今回正規化する 18 名だけ** |
| 送る条件 | **Light 永久無料化が本番で成功した会員だけ**。失敗者には絶対に送らない |
| 伝えること | 期間限定ではなく、**今後も期限なく Light を無料で利用できる**こと |
| 導線 | ログイン（`/dashboard/` → ログイン画面）。本人が迷わず再開できる形にする |
| 書かないこと | 三連複・馬単 Premium が復活したと読める表現 |
| 分けること | Premium Plus 等の**販売案内は混ぜない**。目的は利用再開の案内 |
| 冪等性 | 既存の `DeliveryKey`（campaign × version × 受信者・**日付非依存**）をそのまま使う |
| 確認 | 配信結果は既存の配信台帳（`CampaignDeliveries`）と管理画面で後から確認できる |

**誰に送れるかはレコード自身が決める。** 名簿を別に持たない（名簿とレコードがズレると誤送信になる）。
対象条件 `extraAudience: light_lifetime_restart`（`marketing/campaignAudienceRules.js`）は

- `ComebackGrantSource` が正規化の施策名と一致する
- Light の無料権利が **lifetime かつ有効**（取り消されていない）
- 三連複を見られない / 有料 Premium が有効でない

をすべて満たすときだけ通す。**正規化が途中で失敗した会員は構造的に対象外**になる。

文面の単一源: `marketing/campaignCatalog.js` の `light-lifetime-restart`。
検証: `marketing/lightLifetimeRestartNotice.test.mjs`。

### Premium Plus は**別概念**

**三連複の保有と Premium Plus の販売資格は別概念**である。会員ランク（Free / Light /
期限切れ Premium）を理由に Plus を塞がない。Light 永久無料へ正規化した会員も、
**管理者が 1 人ずつ明示指定すれば**（`UpsellTarget=plus`）販売対象にできる。

- ⚠️ **2026-08-25 の仕様変更**。変更前は「plus 指定でも契約が無効なら出さない」だった
  （`upsellTarget.test.mjs` の 10 / 11 / 19 / 25 がそれを固定していた）
- 開くのは**明示指定のときだけ**。指定が無い会員（`auto`）は従来どおり出ない
- `PremiumPlusEligibility=blocked` / 会員単位の販売停止 / 受付時間は**従来どおり優先**
- ROUTE C-2（`resolvePlusRoute`）が単一源

### ⚠️ 「三連複を見られる人＝最上位で売るものがない」は誤り

`campaignOffers.resolveCampaignOfferIdsFor` は `canViewSanrenpuku` だけで「最上位」と判断し、
割引を 1 件も返さない。**馬単が期限切れの三連複保有者は最上位ではない**ので、この判定は誤り。
Premium Plus の販売可能性とも無関係である（上のとおり別判定）。
本正規化では対象者が三連複保有者でなくなるため実害は無いが、**判定そのものは誤りとして残っている**。

## 反応なし除外は**取り込みコホート**で運用する（2026-08-26 確定）

### 確定した仕様

**累計 10 通以上 delivered で開封が一度も無い相手は、その後のマーケティング配信から自動除外する。**
まず CSV 取り込み由来の約 15,000 名に確実に効かせ、**もとからの Airtable 顧客とは分けて数える**。

| 項目 | 確定内容 |
|---|---|
| 除外の条件 | delivered 10 通以上 かつ 開封 0（`engagementPolicy.js` の `inactiveDelivered`）|
| 数える期間 | 反応の集計が**記録を始めた時刻以降**だけ（記録していない期間を無反応と見なさない）|
| コホート | `Source` が `customer-import:` で始まれば取り込み由来。判断材料が無ければ**既存顧客**扱い |
| 影響しないもの | **購入・契約・重要通知メール**（決済確認 / 認証 / サポート / 期限通知）|
| 再判定 | **送信直前にも**外す（キュー登録後に閾値へ達した相手を送らない）|
| 表示 | 除外理由と人数を管理画面で確認できる（コホート別の内訳つき）|

### 開封 0 判定の正本と Apple MPP

- 開封は **「反応あり」へ倒すためだけ**に使う。Apple MPP や画像ブロックで落ちるため、
  **開封が無いことを理由に切るのは delivered が閾値に達してから**
- **購入・ログインは開封より強いシグナル**。開封 0 でも外さない
- click は provider 側で計測していないため**当てにしない**
- 二重計上は起きない。配信の事実は `DeliveryKey`（campaign × version × step × 受信者）で
  一意になり、開封はアドレス単位で 1 回に畳まれる

### 材料が欠けたら 1 人も除外しない（fail closed の向き）

「反応が無い」と「観測できていない」を取り違えると、開封している人を切ってしまう。
次のどれか 1 つでも欠ければ **誰も除外しない**: 緊急停止 / 集計を読めない /
開封計測が有効でない / 開封の記録が 1 件も無い / 受信が長く途絶えている /
集計の開始時刻が不明。

### 送信直前の再判定（なぜ一覧を経由するのか）

「累計 10 通」の判定には配信台帳の全履歴が要るが、**実送信の Function では読み切れない**
（`CampaignDeliveries` は実測 14,000 行超）。そこで

1. **計算できる場所**（下見・enqueue）で判定し、結果を Redis の一覧へ書く
2. **送る場所**（dispatcher）がその一覧を読み、送信直前にもう一度外す

判定そのものは `engagementGuard.js` が単一源で、一覧は結果の受け渡しだけを担う
（`engagementBlocklistStore.js`）。**古い / 空 / 読めない 一覧は使わない**（誰も除外しない）。
`applied:false` のときは**書かない**（観測できていない状態の結果を残さない）。

送信直前に再判定するのは、購入済み・配信停止・バウンス・退会・**この反応なし除外**の 5 つ。

### 適用するのは**取り込みコホートだけ**（2026-08-26 確定）

**自動除外は `Source` が `customer-import:` の会員だけに適用する。**
もとからの Airtable 顧客には適用しない。取り込み分は購入も接点も無いところから始まるため
「開封 0」がそのまま無反応を意味するが、既存顧客は購入・問い合わせなどメール外の接点を持つ。
**同じ数字でも意味が違う**ので、自動では切らない。

- 判断材料が無い会員は `existing` 扱い（＝除外しない側へ倒す）
- 既存顧客まで広げるときは `suppressionCohorts` を**明示的に**渡す（既定では広がらない）

### 完全自動運用（MK の毎日の操作を要求しない・2026-08-26 確定）

| 項目 | 確定内容 |
|---|---|
| 起点 | **Step1 の明示送信**（母集団が最大になるので初回だけ人が撃つ）|
| Step2 以降 | `delayDays` に従って**自動**。人の指示・承認・日付更新は要らない |
| 日付 ARM | **不要**。`MARKETING_SEQUENCE_ARMED` は未設定なら常時武装。
日付を入れればその日だけ動く（従来運用も残す）|
| cron | **10 分ごと**（従来は 1 日 1 回）|
| 1 tick の上限 | **500 名**（`MARKETING_SEQUENCE_MAX_PER_TICK` で下げられる）|
| 同日完走 | 500 × 6 回/時 = **3,000 通/時**。15,000 名でも 5 時間で配り切る |
| 止める手段 | `MARKETING_SEQUENCE_SCHEDULER_ENABLED` / `MARKETING_CAMPAIGN_DISPATCH_ENABLED`
を外す（即停止）。キャンペーン期間外は `getCampaign()` が null で送れない |

⚠️ **1 日 1 回・200 通の実装では 15,000 名に 75 日かかり、実質動かなかった。**
「200 名/日で何十日も掛かる実装は不可」（MK）。

### 連続配信の実績を管理画面で見る（2026-08-26 確定）

キャンペーン × ステップごとに、**配信台帳の実データ**から次を出す。

| 項目 | 意味 |
|---|---|
| 対象数 | その step で扱った全員（queue済み + 実送信 + 除外 + 失敗）|
| queue済み | **まだ届いていない**。キュー登録しただけ |
| 実送信数 | `Status='sent'` の行だけ |
| 除外数 | `skipped-*`（配信停止 / バウンス / 退会 / 反応なし など）|
| 失敗数 | `Status='failed'` |
| 未送信残 | queued のまま送られていない数。**0 が正常** |
| 二重送信数 | 同じ `DeliveryKey` が 2 行以上。**0 が正常** |
| 最終実行時刻 | 送信 / 登録 / 失敗 / 除外のうち最も新しい時刻 |

⚠️ **queue済みを「送信済み」として表示しない。** 混ぜると「送ったつもりで届いていない」を
見逃す（2026-08-25 に実際 488 通が queued のまま止まっていた）。

集計は **cron が台帳を走査するついでに作る**（追加の読み取りをしない）。
1 周読み切ったところで「確定」にし、それまでは「途中経過」と明示する
（0 と未集計を混同させない）。管理画面と管理 API は**読むだけ**で、何も送らない。

単一源: `marketing/sequenceMetrics.js`。検証: `sequenceMetrics.test.mjs`。

### 台帳は tick をまたいで走査する（2026-08-26 に本番で発見）

1 通目を 15,491 通送ったことで配信台帳が **4,000 行の読み取り上限**を超え、
連続配信の tick が例外で止まり **2 通目が 1 通も送れない**状態になっていた。

⚠️ **「先頭 N ページだけ読む」で打ち切るのは誤り。** Airtable のページ順は安定しているので
毎回同じ人しか見えず、後ろの人が永久に進まない。

**前回どこまで読んだか（`offset`）を保存し、次の tick が続きから読む。**
最後まで読んだら次の周回を先頭から始める。

- 1 tick が読むのは決まったページ数だけ（既定 20 ページ = 2,000 行。`MARKETING_SEQUENCE_SCAN_PAGES` で変更可）
- 周回を重ねれば**全員が必ず対象になる**
- 走査が重複しても**送信は重複しない**（`DeliveryKey` が保証）
- Redis が無ければ毎回先頭から読む（進まないだけで誤送信にはならない）
- 読み残しは `partial` で返す（黙って打ち切らない）

単一源: `marketing/sequenceLedgerScan.js`。
検証: `sequenceLedgerScan.test.mjs`（16,000 名で全員ちょうど 1 通・取りこぼし 0・重複 0）。

### 15,000 名規模の予約配信を完走させる

連続配信の 1 tick 上限（既定 200 名）を超えたとき、以前は**中止**していたため
15,000 名規模では **1 人も送れなかった**。いまは **上限まで送り、残りを次の tick へ持ち越す**。

- 誰に送ったかは配信台帳が持つので、持ち越しても取りこぼさない
- 同じ相手へ二度送らない（送信済みは次回 due から自動的に外れる）
- 残り人数（`carriedOver`）と総数（`dueTotal`）を返すので進捗を追える
- **黙って切り捨てない**

単一源: `marketing/importCohort.js` / `marketing/engagementBlocklistStore.js` /
`marketing/engagementPolicy.js` / `marketing/engagementGuard.js` /
`marketing/sequenceAutomation.js`。
検証: `marketing/engagementSuppressionCohort.test.mjs` / `sequenceAutomation.test.mjs`。

## 外部 CSV は prospect プールで扱う（正本 / 2026-08-27 MK 確定）

**外部 CSV は Airtable Customers へ常駐させない。** prospect プール（`ak:prospect:`）で
配信し、**反応した人だけ** Customers へ昇格する（`prospectPolicy.js`）。

```
NEW ──送信──▶ SENDING ──反応──▶ ENGAGED ──登録──▶ PROMOTED
                │
                ├─ **delivered ≥ 10 かつ 開封 0** ──▶ EXHAUSTED（登録しない）
                └─ bounce / 苦情 / 配信停止 ──────▶ SUPPRESSED（即時）
```

`ak:prospect:` は **AK で唯一アドレスの保存を許した名前空間**。キーは `sha256(email)`、
一覧・ログ・集計にアドレスを出さない、`purge()` で生アドレスごと消せる。

### 打ち切りは **delivered** で数える（送信回数では数えない）

**確定仕様**: CSV 取り込み由来だけ、

> **累計 delivered ≥ 10** かつ **open = 0** かつ **購入・ログイン等の本人の反応が無い**
> → 以後の通常マーケティング配信から自動除外する

| 数えるもの | 数えないもの |
|---|---|
| 配信成功（`delivered`）| enqueue（キュー登録）|
| | send attempt（送信試行）|
| | バウンス・停止リストで落ちた回 |

⚠️ **enqueue / 送信試行を分母にしない。** 積んだだけ・弾かれただけの回を数えると、
**1 通も届いていない相手が「10 通送っても無反応」に化ける**。
`sends`（試行）と `delivered`（到達）は prospect レコードで別々に持つ。

⚠️ **旧仕様の「送信 3 回で打ち切り」（`MAX_SENDS_WITHOUT_ENGAGEMENT = 3`）は
この経路から外し、定数ごと削除した。** 3 と 10 の二重基準が残ると、
どちらで切れたのかが説明できなくなる。復活させないこと。

| 何 | どこ |
|---|---|
| 判定の単一源 | `src/lib/marketing/prospectEngagement.js` |
| 数字の正本（10 / 20）| `src/lib/marketing/engagementPolicy.js`（`inactiveDelivered` / `hardInactiveDelivered`）|
| 打ち切りが起きる唯一の場所 | `applyDelivered()` / `prospectStore.recordDelivered()` |
| 対象コホート | `importCohort.js`（`Source='customer-import:'` のみ）|

適用対象は **CSV 取り込み由来だけ**。もとからの Airtable 顧客には適用しない。
取引メール（決済確認・認証・サポート・期限通知）には**一切適用しない**。

検証: `npm run test:marketing`（`src/lib/marketing/prospectCutoffSpec.test.mjs`）

### 実際は Customers へ直接入れていた（差分）

`admin-customer-import` 経由で **Customers へ直接 CREATE** しており、
**prospect プールは一度も使われていない**（本番実測 2026-08-27: 0 件 / `writeEnabled:false`）。
Customers 15,976 件のうち `Source='customer-import:…'` が **14,489 件**。

### 移行の判定（`prospectMigrationPlan.js` が単一源）

| 判定 | 対象 | 本番実測 2026-08-27 |
|---|---|---:|
| `migrate` | 反応が無いまま残っている取り込み分 | **12,872** |
| `keep_not_imported` | 取り込み由来でない | 1,487 |
| `keep_converted` | **本人が動いた**（有料プラン / 入金 / 申込 / 買い切り / ログイン実績）| **49** |
| `keep_engaged` | 開封・クリックがある | 0（一覧未適用）|
| `keep_suppressed` | 配信停止・バウンス・退会 | 2 |
| `review_operator_grant` | **運営側が付けた**販売資格・無料付与だけ（保留・消さない）| **1,566** |
| `review_ambiguous` | 由来不明（`ポイント` が 0 でない等。保留・消さない）| 0 |

#### 運営側の付与を「本人の反応」と同一視しない

`PremiumPlusEligibility` / `LightGrant*` / `PremiumGrant*` は**運営側の一括処理や
自動処理が付けた値**であって、本人が何かをした証拠ではない。同一視すると
「反応した人だけ Customers に残す」という方針そのものが崩れる。

⚠️ 旧版はこれらを `keep_converted` に数えており、**1,615 件**としていた。
分離して数え直すと **本人が動いたのは 49 件**で、残る **1,566 件は運営側の付与だけ**だった。
**1,615 は確定値ではない**（この行は記録として残す）。

⚠️ `review_*` は **prospect へ移さない（消さない）**が、`keep_converted` にも数えない。
理由別に分けて出すので、あとから人が判断できる。

⚠️ **迷ったら残す。** 判断材料が欠けていたら移さない（fail closed）。
⚠️ **反応（開封）の一覧を当てていない計画で実行しない**（`engagementApplied:false` は実行不可）。
⚠️ 母数 = 判定の合計が一致しない計画は使わない（取りこぼしの検知）。

### 配信停止・バウンス・退会も Airtable 永久保持を前提にしない

`keep_suppressed` は「**いま消さない**」であって恒久保持の宣言ではない。
これらの行が担うのは「二度と送らない」「再取り込みで復活させない」の 2 点だけで、
どちらも**アドレスを持たなくても**実現できる。

| 役割 | 置き場所 | 生アドレス |
|---|---|---|
| 「もう送らない」の正本 | `EmailBlacklist`（Airtable・件数が小さい）| 持つ |
| 「再取り込みで復活させない」| `ak:prospect:blocked:<sha256>`（Redis・TTL なし）| **持たない** |

**順序を逆にすると復活する**:

1. 抑止台帳へ hash を書く（**先**）
2. 台帳に載ったことを**読み直して**確認する（`assertHandoffComplete`）
3. そのうえで生アドレスを消す（**後**・別承認）

`canPurgeRawEmails()` が 2 を確かめるまで 3 へ進めない。台帳を読めない・1 件でも
載っていないなら **1 件も消さない**（fail closed）。

### 移行しても配信が変わらないことを先に証明する（parity）

**9/6 の完走を待たない。** 代わりに、移行前に Customers 経路と prospect 経路が
**同じ答えを出す**ことを構造的に確かめる。

| 何 | どこ |
|---|---|
| prospect → 取り込みと同じ `fields` へ復元 | `prospectSequenceAdapter.js` |
| Redis 台帳・反応・除外を配信入力へ復元 | `prospectSequenceHydration.js` |
| 2 経路の突合 | `sequenceParity.js` |

比較するのは 4 点で、**1 つでも差があれば移行しない**（`assertParityBeforeMigration`）:

1. いま送れる相手（due）の集合
2. 相手ごとの次の step
3. 相手ごとの **`DeliveryKey`**（変わると二重送信）
4. 止めた相手の停止理由

⚠️ **鍵を突き合わせていない parity は合格にしない**（`keysChecked:false` で必ず不合格）。
⚠️ 判定を新しく作らない。prospect を**取り込みが Customers へ書いたのと同じ `fields`** に
   直し、既存の `resolveCustomerMarketing()` → `buildSequenceProgress()` を通す。
   だから parity は「合わせ込み」ではなく**構造的に**成立する。
⚠️ 台帳（Redis 集合）を**読めなかった**ときは中止する。未送信と見なすと全員へ再送する。

### prospect プールから受信対象を作る（移した瞬間に配信を止めない）

連続配信の受信対象は Airtable から引いていたので、**移した瞬間に 2 通目が 0 人になる**。
そこで `prospectAudienceSource.js` が prospect プールからも対象を作り、
`cron-campaign-sequence` が Customers 由来と合流させる（同じアドレスは **Customers 優先**）。

⚠️ 索引・台帳を**読めなかったら tick を中止する**。0 件と混同すると
   送信漏れ（対象 0）か二重送信（全員未送信）のどちらかになる。
⚠️ プールが空なら何も足さない＝**従来と完全に同じ挙動**。

### prospect の配信台帳は Airtable へ書かない（配線済み）

`cron-campaign-sequence` と `admin-marketing` の両方で、出所が prospect の受信者は
`CampaignDeliveries` の行を作らず、Redis の集合にだけ記録する。

### ⚠️ prospect の予約は **queue の前**に取る（2026-08-27 恒久修正）

**queue のあとに記録する順序は禁止。** prospect は Airtable に行が無いので
Redis の集合だけが冪等性の根拠であり、

> queue 成功 → Redis 記録失敗 → 次の tick で未送信扱い → **二重 queue**

が起きる。そこで `SADD` の戻り値（0/1）で**鍵ごとに 1 回だけ**所有権を渡し、
**取れた鍵だけを queue する**（`deliveryKeyStore.claimDelivered()`）。
`SADD` は atomic なので、**並行 tick が同じ鍵を取ることは構造的に起きない**。

| 条件 | ふるまい |
|---|---|
| Redis が使えない / 予約が確定できない | **prospect を 1 人も queue しない**（Customers は従来どおり進む）|
| 応答が 0/1 以外・件数が合わない | **throw**（「分からない」を「未送信」に倒さない）|
| 予約したが queue できなかった | `releaseClaims()` で**必ず戻す**（戻さないと二度と送られない）|
| admin 経路で 1 件でも予約できない | ジョブも配信行も**1 つも作らずに中止**（all-or-nothing）|
| 巻き戻し時 | prospect の予約も戻す |

⚠️ **`ak:mkt:delivered` の集合は「予約・冪等性」であって「delivered 実績」ではない。**
打ち切り（delivered 10 通・開封 0）の分母になる `delivered` カウンタは prospect レコード側にあり、
**`prospectStore.recordDelivered()`（確定経路）だけ**が増やす。
キュー登録・予約でこのカウンタを動かしてはいけない。

⚠️ prospect を読めなかったときは **prospect だけを対象から外し、Customers の配信は止めない**
（既存挙動を変えない）。理由コードは必ずログと応答に出す（0 人と混同しない）。

### 投入（Redis write）の安全条件

`admin-marketing?action=prospectIntake`。既定は**下見**で、書き込みは **4 つ全部**が
そろったときだけ（`prospectIntakePlan.js` の `canIntake()` が単一源）:

1. `PROSPECT_MIGRATION_ENABLED=true`（env）
2. `confirm` が一致
3. 反応（開封）の集計が**読めている**
4. **そのページの parity が差分 0**

⚠️ **Customers は 1 件も消さない**（削除は別工程・別承認）。
⚠️ 反応の集計は Redis にあり **production からしか読めない**
（`UPSTASH_*` は production コンテキストのみ・ローカルでは masked・preview にも無い）。

検証: `npm run test:marketing`
（`prospectSequenceParity.test.mjs` / `prospectAudienceWiring.test.mjs` /
`prospectIntakePlan.test.mjs` / `prospectQueueIdempotency.test.mjs`）

### Airtable の上限は Customers を減らしても解決しない

本番実測 2026-08-27（全 13 table）:

| table | 件数 |
|---|---:|
| **CampaignDeliveries** | **33,112** |
| Customers | 15,976 |
| その他 11 table 合計 | 1,701 |
| **合計** | **50,789 / 上限 50,000（Team）＝ 超過中** |

増加の主因は **Customers ではなく配信台帳**。CSV 由来へ 1 step 配るだけで
受信者数ぶんの行が増える（12,872 名 × 2 step = **25,744 行**）。

**決めたこと**: **prospect（CSV 取り込み由来）の配信台帳は Airtable へ書かない。**
env のモードに関わらず構造的にそうする。

| | 書き | 読み |
|---|---|---|
| customer 由来 | 従来どおり `MARKETING_DELIVERY_STORE` に従う | 従来どおり |
| **prospect 由来** | **Redis のみ**（Airtable へは 1 行も書かない）| 和集合（移行途中の既送信を見落とさない）|

単一源は `deliveryKeySource.js` の `resolveRecipientLedgerPolicy()` /
`partitionRecipientsForLedger()` / `projectAirtableLedgerGrowth()`。
`DeliveryKey` の作り方は**変えない**（変えると既送分と鍵が変わり二重送信になる）。

⚠️ 出所が書かれていない受信者は **customer 扱い**（prospect へ勝手に倒すと台帳が消える）。

手順・停止条件・巻き戻しは `docs/PROSPECT_MIGRATION_PLAN.md`。
容量の全体設計は `docs/AIRTABLE_CAPACITY.md`。

## 5. External Dependencies

| 依存 | 用途 | 備考 |
|---|---|---|
| Netlify（Pro） | ホスティング / Functions / Blobs | Premium Plus 実績画像は Netlify Blobs 上（git に置かない） |
| Airtable（Pro） | 顧客管理（Customers） | Automation 2 本が入金確認フローに関与。Base の共有範囲は 未確認 |
| SendGrid | マジックリンク送信 / 確認メール / Marketing Campaigns | v2 では Event Webhook 併用設計 |
| Google Gemini 2.5 Flash | AI 解説生成 | `@google/generative-ai` |
| Stripe | 決済連携（`nankan-stripe-integration/`） | 現行 pricing 導線は銀行振込のみ案内 |
| Upstash Redis | 入金確認メール v2 の fencing token / lease | `astro-site/docs/PAYMENT_EMAIL_V2.md` の確定方針 |
| GitHub Actions / repository_dispatch | データ取込トリガ | 送出元は `keiba-data-shared-admin` |
| `keiba-data-shared` | 予想・結果 JSON の共有ストア | 読み取り側 |

### 環境変数（**名称のみ**。値は一切記載しない）

`AIRTABLE_API_KEY` / `AIRTABLE_BASE_ID` / `SENDGRID_API_KEY` / `SENDGRID_FROM_EMAIL` / `GEMINI_API_KEY` / `GITHUB_TOKEN` / `GITHUB_REPO_OWNER` / `GITHUB_REPO_NAME` / `GITHUB_BRANCH` / `SENDGRID_CUSTOM_FIELD_ANALYTICS` / `PAYMENT_CONFIRM_SECRET`（production context 設定済み）/ `ALERT_EMAIL`

- `.env.example` は **リポジトリに存在しない**（証拠未確認：環境変数の網羅一覧は `CLAUDE.md` §Netlify環境変数 と各 Function の参照が唯一の根拠）。
- secret / token の **値** をコード・ログ・commit・本書に記載することは禁止。

## 6. Contracts and Compatibility

### 入力契約（keiba-data-shared → 本リポジトリ）

- パス規約: `{cat}/predictions/computer/YYYY/MM/YYYY-MM-DD-{CODE}.json`（予想本体）、`{cat}/racebook/YYYY/MM/YYYY-MM-DD-{CODE}.json`（補完情報）
- **両方揃って初めて完全な予想ページが描画できる**（ペア揃いガードの前提）
- 取込側は **中身 `date` が指定日と一致するもののみ採用**。±1日マージロジック自体は維持する（2026-05-15 案件の救済機能）

### 保存フォーマット契約（後方互換）

| 禁止（旧） | 必須（新） |
|---|---|
| `raceResults` | `races` |
| `honmeiHit` | `isHit` |
| `umatanHit` | `hitLines` |
| `sanrenpukuHit` | （廃止） |

検証: `npm run validate:archive`

### 買い目表記の互換規約

- `→` = 一方向馬単（メインレース新仕様、2026-07-09〜）。裏目は不的中
- `↔` / `⇔` / `-` = 双方向（過去 archive 救済・通常レース用）
- **過去 archive は再判定しない**。旧 `↔` エントリは旧仕様のまま据え置く

### 表示契約

- 表示指数は必ず **raw − 1**。`getDisplayComputerIndex` / `formatDisplayComputerIndex` 経由必須（`astro-site/src/lib/shared-prediction-logic.js`）
- 全レースプレビューで **表示分類合計 == 出走頭数**（不要馬セクションを消さない）

### URL 契約

`netlify.toml` の 301 リダイレクト群は既存被リンク・メルマガ既発信リンクの互換維持。新 URL を巻き込まないよう `from` は exact 一致 or 明示 splat のみ。

## 7. Security and Production Boundaries

- **secret / token / 認証値の実値**をコード・ドキュメント・ログ・commit に記載しない（`CLAUDE.md` §PAYMENT_CONFIRM_SECRET に明記）
- `confirm-bank-payment` は公開 URL。認可は「Airtable の `PaymentConfirmed=true` 再読込検証」＋「`x-confirm-secret` ヘッダ認証」の二重。**fail closed**
- Premium Plus admin write は production 判定で hard block（commit `3b8c908`）
- カナリア検証は **専用 Airtable Base / Table / PAT に完全分離**し production Customers に触れない（commit `924a9d0` / `e1e730c`）
- Netlify サブドメイン（`*.netlify.app`）は Deploy Preview 専用。本番案内に使わない
- **高リスク操作の一覧と停止境界は `CLAUDE.md` §High-risk approval boundary が単一源**。本書では重複記載しない。

## 8. Completion Criteria

作業単位の完成条件は以下をすべて満たすこと。

1. **4 領域横断確認**: JRA free / JRA premium / NANKAN free / NANKAN premium。UI 修正は light を含む **6 経路**（`docs/ui-cross-plan-regression-policy.md`）
2. 一領域のみを対象とする場合、対象範囲 / 対象外範囲 / 対象外にした理由 / 影響可能性を明記していること（明記なしの片側 push は禁止）
3. `npm run check:safety` が pass すること（予想表示・馬分類を変更した場合は必須）
4. push 前は `npm run verify:safety`（build + safety）を推奨
5. 数値を変更した場合は修正前後の比較を表形式で提示すること
6. commit 前に `git diff` を確認していること
7. 仕様変更を伴う場合、コードと対応 MD の **両方**を更新していること（`PREDICTION_LOGIC.md` / `BET_POINT_LOGIC.md` 等）
8. 本番反映前に確認方法（正規の本番 URL）を提示していること

## 9. Validation

`astro-site/` で実行する。

| コマンド | 内容 |
|---|---|
| `npm run build` | validate:archive → astro build → SSR data prune |
| `npm run typecheck` | `astro check` |
| `npm run lint` | `eslint . --ext .js,.jsx,.ts,.tsx,.astro` |
| `npm run validate:archive` / `validate:prediction` | JSON スキーマ検証 |
| `npm run check:safety` | 恒久ルール＋主要ユニットテストの直列実行 |
| `npm run verify:safety` | `build` → `check:safety` |
| `npm run check:no-raw-index` / `check:display-index` | 指数表示 raw−1 の強制 |
| `npm run check:horse-sections` | 全頭分類（合計 == 出走頭数） |
| `npm run check:ki-relics:*` | 旧 keiba-intelligence 風ブロック再混入の検知 |
| `npm run check:jra-nankan-parity` | JRA 有料版が NANKAN 有料版の構造に揃っているか |
| `npm run test:auth-session` / `test:bank-payment` / `test:entitlements` / `test:premium-plus` / `test:dark-horse` / `test:sanrenpuku-cta` / `test:pricing-tiers` / `test:nankan` / `test:contact-autofill` | 各ドメインのユニット/ガードテスト |

CI: `.github/workflows/safety-check.yml`（PR / push to main / workflow_dispatch）。**一時的に検証を無効化することは禁止**。

既知の問題: `check:prediction-integrity` は「検査対象 0 件で失敗」する既存問題があり、`safety-check.yml` へは未組込（`CLAUDE.md` PR-K 記載）。

## 10. Prohibited Changes

- 旧フォーマット（`raceResults` / `honmeiHit` / `umatanHit` / `sanrenpukuHit`）の復活
- 指数の raw 直接表示（JSX への `{horse.computerIndex}` / `{horse.sourceComputerIndex}` 直出力）
- 不要馬セクションの削除・全頭分類の破壊
- ±1日マージロジックの削除 / 中身 date 検証ガードの無効化（**両方で 1 セット**、片方だけ無効化しない）
- safety check の一時無効化・スキップ
- `keiba-intelligence` へのロジック自動横展開、および 2026-05-22 以前の同期義務の復活
- Premium Plus 実績画像のハードコード方式（`public/upsell-images/upsell-YYYYMMDD.png` + sed）復活
- Premium Plus の実績数値の手書き（`computeStats()` の戻り値以外を出さない）
- Premium Plus CTA を Premium / Light / 無料ページへ設置すること
- `analytics.keiba.jp` の使用、Netlify サブドメインの本番案内、本番 URL の推測生成
- secret / token の実値をコード・ドキュメント・ログへ記載
- `paypal-webhook.js` / `send-payment-confirmation.js` を `PaymentEmailSent: true` の同時書込みなしに復活させること（確認メール 2 通の既知リスク）
- Airtable Automation「入金確認メール自動送信」の監視 Fields を空欄に戻すこと
- `CLAUDE.md` §保留・禁止事項（PR-H-2 / PR-G2 等）で凍結された変更の再開
- 無料公開DTO `buildFreePublicRows()`（`freePublicView.js`）へ `pt` / AI総合指数 / 役割 / 特徴量重要度 / 評価ポイント / 買い目を追加すること（＝**直接公開**の禁止。これらを**非公開の内部入力**として派生情報の生成に使うことまでは禁止しない）
- 新設する無料ページで `pt` / AI総合指数 / 役割 / 特徴量を**そのまま公開**すること、および名称変更・数値の丸め・ランク化など**元の有料情報を実質そのまま開示するだけ**の加工で出すこと
- 新設する無料ページ（当日・全レース）で買い目を表示・返却すること、および無料専用の買い目を新規に作ること（`/results-showcase/` の**前日確定分**は既存の意図的例外として維持）
- **第 2 層を兼ねさせる目的で** `/free-prediction/` の公開範囲を広げること（第 2 層は**別の新規ページ**で作る。`docs/decisions.md` §2026-08-19）。※ 通常の UI 改善・不具合修正、および 2026-08-20 の**有料版プレビューへの位置づけ変更**はここに含まない
- `/free-prediction/` に無料登録による全頭解放 CTA / ゲートを復活させること（2026-08-20 撤廃済み。CTA だけ・ゲートだけの復活も不可）

## 11. Known Unknowns

- **`.env.example` が存在しない**。環境変数の完全な一覧・必須/任意の区別は証拠未確認。
- `nankan-stripe-integration/` の現在の稼働状況（本番で使われているか、休止中か）は **証拠未確認**。`docs/PAYMENT_SYSTEM.md` は銀行振込をメインと記述し、`CLAUDE.md` は「現在 pricing は銀行振込のみを案内」としているが、Stripe 経路の停止/生存の明示的記録は未確認。
- 旧ドメインから `analytics.keiba.link` への 301 切替が完了しているかは **未確定**（`README.md` は「移行中」表記のまま）。
- `CLAUDE.md` §移行タスク（初期セットアップ）7 項目のうち、どこまで完了しているかの最新状態は **証拠未確認**（`NEXT_SESSION.md` は文書内の「最終更新」表記が 2026-04-14）。
- 入金確認メール v2 は **2026-07-21 に v2-full で本番稼働（D1 cutover 完了）**。worker（dispatcher */5）+ reconciler（*/15）稼働・A1 ON・A2 OFF・送信元 support@keiba.link。**Event Webhook（delivered/bounce 反映）は別 Phase・未実施**。詳細正本: `astro-site/docs/PAYMENT_EMAIL_V2.md` §D1 cutover 完了記録。
- `docs/dark-horse-picks-stability-plan.md` の Phase 3 以降の実装着手状況は **未確定**（同文書は「実装未着手」のまま）。
- 滞留ブランチが多数残存しており、どれが生存 / 破棄対象かの棚卸し記録は **証拠未確認**（正確な本数も 未確認）。
- `verify-project.sh` は **旧プロジェクト由来の期待値（旧パス・旧 remote）** を検証しており、本リポジトリでは常に失敗する。意図的な残置か放置かは **証拠未確認**。
- 追跡下の lockfile が 3 つあり、うち `astro-site/astro-site/package-lock.json` は入れ子の重複。3 つとも npm 形式のため形式矛盾は無いが、入れ子が意図的かは **証拠未確認**（`CLAUDE.md` §Package manager）。

### 配信履歴の置き場所（2026-08-09〜 段階移行）

Airtable Team は 1 Base 50,000 レコードで、配信 1 回（14,279 名）で 34,000〜41,000 件増える。
**Airtable に置くのは「人が画面で直接扱う正本」だけ**とし、配信履歴は既存インフラへ出す。

| データ | 置き場所 | 理由 |
|---|---|---|
| Customers / EmailBlacklist / PromotionalOffers 等 | **Airtable** | 人が扱う正本。件数も小さい |
| `DeliveryKey`（二重送信防止）| **Upstash Redis** の SET | 必要なのは集合だけ。O(1) 判定 |
| 配信イベントの生ログ | **Netlify Blobs**（NDJSON）| append-only。バッチ固有キーで新規作成のみ |
| イベントの集計 | Redis カウンタ | 表示用 |

段階は `MARKETING_DELIVERY_STORE` / `MARKETING_EVENT_SINK` の 2 env で表す。
**どちらも既定 OFF で従来動作。** 詳細と切替順序は `docs/AIRTABLE_CAPACITY.md`。

---

# メールマーケティング方針（2026-08-10 改定）

> 🚚 **2026-09-18: 判定は不変、実行は SendGrid。** 本節のエンゲージメント分類・閾値・
> 取引メールへの不適用は**移行後もそのまま**使う。変わるのは「誰が送るか」だけ。

**大量送信を減らし、反応する見込みのある相手へ「受け取る側に得のあるメール」だけを送る。**
Customers レコードは削除しない。会員・決済とマーケティング配信可否は分ける。

## 1. エンゲージメント分類

単一源 `src/lib/marketing/engagementPolicy.js`。**閾値をコードへ散らさない。**

| 状態 | 条件 | 通常マーケ配信 |
|---|---|---|
| `ACTIVE` | open / click / 購入 / ログインのいずれか | 送る |
| `UNKNOWN` | 送信が閾値未満（判断材料不足）| 送る |
| `LOW_ENGAGEMENT` | 5 回以上送信して無反応 | **送る**（観察段階。まだ止めない）|
| `INACTIVE` | 10 回以上 delivered で無反応 | **除外** |
| `HARD_INACTIVE` | 20 回以上 delivered で無反応 | **除外** |

閾値は env で上書き可（`MARKETING_LOW_ENGAGEMENT_SENDS` /
`MARKETING_INACTIVE_DELIVERED` / `MARKETING_HARD_INACTIVE_DELIVERED`）。
壊れた値・大小関係が逆の設定は**既定へ倒す**。

### 譲らない前提

- **取引メールには適用しない**（決済確認 / 認証 / サポート / 期限通知 / step）。
  反応が無くても届けなければならない
- **unsubscribe とは別状態**。あちらは本人の意思表示
- **bounce / provider suppression は従来どおり最優先で除外**
- **open を絶対視しない。** Apple MPP・画像ブロックで落ちるし、プリフェッチで立つ。
  open は「反応あり」へ倒すためだけに使い、open が無いことで切るのは
  delivered が閾値に達してから
- **click / 購入 / ログインはより強いシグナル**として別枠（`hasMeaningfulAction`）
- **将来の購入・ログインで ACTIVE へ復帰できる**（状態を固定しない）
- Customers レコードは削除しない

### ⚠️ click は現状ゼロ

`MARKETING_CLICK_TRACKING_ENABLED` が未設定で、Event Webhook の `click` も false。
**click を有効なシグナルとして当てにしない。** 購入とログインで補う。

## 2. メール価値 guard（benefit）

単一源 `src/lib/marketing/campaignBenefit.js`。
**大量配信では「受信者の具体的メリット」を宣言していないと送れない**（fail closed）。

| benefitType | 例 |
|---|---|
| `free_access` | Light / Premium の期間限定無料 |
| `discount` | 割引・特別価格 |
| `content_unlock` | 通常有料の分析・指数・予想の開放 |
| `new_feature` | 明確な新機能 / 新サービス |
| `exclusive_perk` | 直接価値のある特典 |
| `operational_test` | 運用テスト専用 |

- **200 名以下の配信には適用しない**（個別対応・少数テストを止めない）
- 説明が「サイトを見てください」だけなら弾く（具体的な得が要る）
- 宣言も `bulkSendAllowed:false` も無いキャンペーンは作れない（テストで固定）

### 🚫 `dormant-reactivation` v2 は大量配信の対象外

2026-08-09 に 14,279 名へ送ったが、受信者の得は「実績が見られる」だけで、
配信停止申請と苦情を招いた。`bulkSendAllowed: false` で隔離済み。
**再利用には benefit の宣言し直しが要る。**

## 3. 実測（2026-08-10 / 全 15,970 名）

| 区分 | 人数 |
|---|---:|
| ACTIVE | **3,512** |
| LOW_ENGAGEMENT | 0 |
| INACTIVE | 0 |
| HARD_INACTIVE | 0 |
| UNKNOWN（材料不足）| 12,458 |

**現状 engagement guard は 1 人も止めない。** 送信回数の最大が 2〜4 回（59 名）で、
5 回以上に到達した人が **0 名**だから。分類は送信を重ねてから効いてくる。

したがって**いま送信数を減らす手段は「人を絞ること」ではなく「送らないこと」**。
benefit guard が主たる削減手段になる。

| 段階 | 対象 |
|---|---:|
| 全 Customers | 15,970 |
| − unsubscribe / provider suppression | 15,581 |
| − engagement guard | 15,581（変わらず）|

参考: 反応があった人だけに絞ると 3,508 名（削減率 78.0%）。ただし 1 通の open だけを
根拠に 78% を切るのは**根拠が薄い**（Apple MPP の影響を受ける）。閾値運用を優先する。

## AI ラボ（/ai-lab/・2026-10-07 MK 確定）

- 中央（JRA）・南関を**同じ UI**で切り替え（KAP Stage A dashboard の UI が基準）。**全出走馬**の 単勝オッズ・期待値・AI 勝率、発走までのカウントダウン、自動追従、自動更新、データの鮮度。
- 期待値の横に AK の印（上位 5 頭 ◎○▲△△・2026-10-07 MK 追記）。買い目・KAP が選んだ馬・推奨馬・金額・的中の競わせ方は出さない。行を強調しない。欠損・更新停止は数値を出さない（fail closed）。
- 有料会員（Light / Premium / 三連複）だけ。詳細・データの流れは `astro-site/docs/AI_LAB.md`、決定は `decisions.md` 2026-10-07。

## 無料 LIVE ボードの結果と発走時刻（2026-11-04 MK 確定）

| 項目 | 仕様 |
|---|---|
| 結果の表示（2026-11-25 MK・共通 A-2） | 的中したレースだけ「✅ 的中」。外れたレースは ✗ を付けず発走予定時刻だけ。当日の累計は「有料版の的中 N レース」（分母なし・0 件の間は行ごと出さない）。全件は `/results-showcase/`・`/archive/` |
| 結果が無いレース | 発走予定時刻だけを出す。レース別の待ち表示は出さない（同義語への置換も不可） |
| 結果の案内 | 注記の「レース結果は取得後に反映されます」1 か所だけ |
| 予定時刻の経過 | 発走済み・終了済みと断定しない。10 分（`DUE_HOLD_SEC`）は同じ会場の次へ切り替えず「発走予定時刻を過ぎました」と出す。別の会場のカウントダウンは止めない |
| 南関の順次反映 | `/api/free-board/live.json`（✅/✗ と変更後の時刻・当日確定 `final` だけ）を 60 秒ごとに読む。タブ非表示・最初の発走 90 分前まで・当日確定後は読まない（2026-12-02）。archive の値が常に勝つ |
| JRA | 結果は一括反映のまま。変更後の時刻は反映しない |
| 単一源 | `src/lib/freeLiveBoard.js`（表示）・`src/lib/freeBoardLive.js`（取得と判定）・`src/lib/results/umatanHit.js`（archive と同じ判定） |
