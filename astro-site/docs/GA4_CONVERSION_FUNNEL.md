# GA4 有料化ファネル計測 — 正本

> 2026-09-18 MK 確定。既存 GA4（測定 ID は `src/layouts/BaseLayout.astro` が唯一持つ）を使い、
> **どの段階で離脱し、どこから有料転換につながっているか**を GA4 上で運用確認できるようにする。
> アクセス数を見ることが目的ではない。

## 1. 追う導線

```
流入（検索・メール・直接）
  → /free/（無料予想本体）
  → /free-signup/（無料登録）→ 無料会員として継続利用・DRM
  → /free-prediction/（有料版プレビュー）・/results-showcase/（有料実績ショーケース）
  → /pricing/
  → 申込開始（振込モーダルを開く）
  → 申込成功（サーバーが申込を受理）
```

> 2026-09-27 訂正: `/free/` と `/free-prediction/` は役割が違うので**別の段**。
> ページの役割は `docs/spec.md` 冒頭「無料導線のページ役割と現在のファネル」が正本。

## 2. 各段を何で見るか

| 段 | 見るもの | 種別 |
|---|---|---|
| 流入 | `session_start` / 参照元は GA4 が自動で持つ | 既存 |
| 無料予想 到達（`/free/`＝無料予想本体・無料獲得の主入口）| `page_view` — Page path が `^/free/` | 既存 |
| 無料登録ページ 到達 | `page_view` — Page path が `^/free-signup/`（`page_referrer` で `/free/` 由来を絞れる）| 既存 |
| 有料版プレビュー 到達（`/free-prediction/`）| `page_view` — Page path が `^/free-prediction(/\|-)` | 既存 |
| results-showcase 到達 | `page_view` — Page path が `/results-showcase/` で始まる | 既存 |
| pricing 到達 | `page_view` — Page path が `/pricing/` で始まる | 既存 |
| **申込開始** | **`application_start`** | **追加** |
| **申込成功** | **`application_submitted`** | **追加** |

### なぜ前半 3 段にイベントを足さないか

URL で確実に判別できるからである。イベントを増やすと同じ事実が 2 通りの数え方を持ち、
どちらが正かで必ず揉める。**URL で分かる段は page_view だけで数える。**

申込はモーダルの中で起きて **URL が変わらない**。page_view では
「申込を始めた」と「申込が通った」を区別できないので、ここだけイベントで固定する。

### 無料予想の正規表現に `/free-signup/` を入れないこと

`^/free` で雑に拾うと **無料登録ページ `/free-signup/`** と**有料版プレビュー `/free-prediction/`** が
無料予想に混ざる。無料予想の段は `^/free/`（末尾スラッシュ必須）だけを拾う。

### `/free/` と `/free-prediction/` を同じ段にしない（2026-09-27 MK 確定）

役割が違う（正本: `docs/spec.md` 冒頭「無料導線のページ役割と現在のファネル」）。

| 段 | ページ | 見る目的 |
|---|---|---|
| 無料予想 | `/free/` | 無料獲得ファネル: 流入 → `/free/` → `/free-signup/` → 登録完了 |
| 有料版プレビュー | `/free-prediction/` | 有料転換ファネル: 有料版の価値確認 → `/pricing/` → 申込 |

`/free-prediction/` → `/free-signup/` は主要ファネルとして扱わない。
（2026-09-18 版はこの 2 つを 1 段に数えていた。GA4 の探索は未作成なので、作るときはこの段で組む。）

## 3. イベント仕様

| | `application_start` | `application_submitted` |
|---|---|---|
| 意味 | 振込申込モーダルが開いた | **サーバーが申込を受理した** |
| 発火点 | `openBankModal()` の呼び出し後 | 申込 API の成功分岐（成功画面の表示 / `result.success`）|
| パラメータ | `plan`, `plan_type` | `plan`, `plan_type` |

### `sign_up`（無料会員登録の完了 / 2026-09-29 追加）

| | `sign_up`（GA4 推奨イベント）|
|---|---|
| 意味 | **サーバーが無料会員の新規登録を返した**（`auth-user` が `isNewUser: true`）|
| 発火点 | `/free-signup/` の成功分岐の中の `if (data.isNewUser === true)` だけ（既存会員のログイン・失敗・クリックでは出ない）|
| パラメータ | `method: 'email'` のみ（メール・会員 ID は送らない）|

`/free/` → `/free-signup/` → **登録完了** を同じセッションで数えられるようにするための段（それまで「登録完了は未計測」）。
登録数そのものの正本は Airtable（Customers の作成日時）。GA4 は流入元と同じセッションで結びつける用途。

### 無料会員登録ページの途中の段（2026-10-27 追加）

**なぜ要るか**: 28 日（2026-09-23〜10-20）で `/free-signup/` 到達 115 人 → `sign_up` 6 人（約 5%）。
`page_view` と `sign_up` の間に段が 1 つも無く、「入力しなかった」「確認欄で弾かれた」「既存会員だった（`sign_up` は新規だけ）」
「サーバー・通信が失敗した」を区別できなかった。GA4 の拡張計測の `form_start` / `form_submit` は `<form>` 要素でしか出ないため、
`<form>` を持たないこのページでは出ない（プロパティ全体の `form_start` / `form_submit` は他ページのもの）。

発火は `/free-signup/` だけ・送信は `funnel-analytics.js` の `AkFunnel.freeSignupStep(step)` だけ。**パラメータは送らない**
（段ごとにイベント名を分け、カスタム ディメンション無しで標準レポートの「イベント名」で数えられる）。

| イベント | 意味 |
|---|---|
| `free_signup_form_start` | メール欄（本体 / 確認用）に初めて入力した（1 ページ 1 回）|
| `free_signup_input_error` | 未入力・形式不正で送信前に止まった |
| `free_signup_email_mismatch` | 確認用メールが一致せず送信前に止まった |
| `free_signup_submit` | 入力検査を通り、`auth-user` へ送った |
| `sign_up` | （既存）サーバーが新規登録を返した |
| `free_signup_existing_free` | 既存の無料会員だった（ログイン扱い。登録完了ではない）|
| `free_signup_paid_member` | 有料会員だった（`requiresMagicLink`。このページではログインできない）|
| `free_signup_denied` | サーバーが拒否した（退会・停止・同一メール重複 等）|
| `free_signup_error` | サーバー失敗・通信失敗・応答不明 |

読み方: `form_start` 人数 ÷ `/free-signup/` 到達 = 入力に着手した率。`submit` ÷ `form_start` = 入力完了率（`mismatch` / `input_error` で原因）。
`submit` = `sign_up` + `existing_free` + `paid_member` + `denied` + `error`（ブラウザ計測なので欠けはあり得る）。
**どれも登録完了ではない**（登録完了は `sign_up`、登録数の正本は Airtable）。メールアドレス・エラー本文は渡さない（引数は閉じた語彙の段名だけ・テストで固定）。

### カード決済（PayPal 定期課金）の途中の段（2026-10-22 追加・実験記録 `docs/measurements/PRICING_CONV_2026_10.md`）

`begin_checkout`（サーバーが決済画面の URL を返した後）と `purchase`（反映済みを確認した後）の**手前**が見えなかったため追加。
発火は `/pricing/` だけ・送信は `funnel-analytics.js` の `AkFunnel.cardCheckoutStep(planId, step)` だけ。

| イベント | 意味 | パラメータ |
|---|---|---|
| `pricing_card_link_click` | 料金ページ上部の「クレジットカードでのお申し込みはこちら」を押した | なし |
| `card_checkout_click` | クレジットカードの申込ボタンを押した（サーバー呼出しの前）| `plan`, `plan_type` |
| `card_checkout_email_form` | 未ログインでメールアドレス入力を求められた（`email_required`）| `plan`, `plan_type` |
| `card_checkout_blocked` | サーバーが理由つきで断った（既に契約中・対象外・受付準備中 等）| `plan`, `plan_type` |
| `card_checkout_error` | 理由の分からない失敗・通信失敗 | `plan`, `plan_type` |
| `card_checkout_closed_form` | 決済画面（Paddle）が開いた後、何も入れずに閉じて料金ページへ戻った（2026-12-05）| `plan`, `plan_type` |
| `card_checkout_closed_customer` | メール・国を入れた後、支払いを始めずに閉じて戻った | `plan`, `plan_type` |
| `card_checkout_closed_payment` | 支払いを始めた後、完了せずに閉じて戻った | `plan`, `plan_type` |
| `card_checkout_closed_failed` | 支払いが失敗した後に閉じて戻った | `plan`, `plan_type` |
| `card_checkout_closed` | 段が分からないまま戻った（PayPal のキャンセル・段を送らない旧版の決済ページ）| `plan`, `plan_type` |
| `card_checkout_resume_click` | 戻った料金ページの「お申し込みを続ける」を押した | `plan`, `plan_type` |

`plan` はカード商品の閉じた語彙（`Premium` / `Premium JRA` / `Premium NANKAN` / `Premium Annual` / `Premium Annual Light` / `other`）。
メール・金額・エラー本文は送らない。**どれも申込成功・購入ではない**（購入は `purchase` だけ）。
段ごとにイベント名を分けているのは、カスタム ディメンションを足さずに標準レポートで数えられるようにするため。

決済画面の段（2026-12-05・AI SALES ENGINE ase-20261204-0ba232dd）: 決済画面は中立サイト（`checkout.tirol.link/pay/`）にあり、そこへ GA4 は入れない。
決済画面は Paddle.js の eventCallback で到達した段（`form` / `customer` / `payment` / `failed`・単一源 `src/lib/billing/paddleCheckoutStage.js`）だけを覚え、
完了せずに閉じたら `/r/paddle/cancel?checkout=cancelled&provider=paddle&stage=<段>` → 料金ページへ 302。料金ページが上の `card_checkout_closed_*` を送る。
プランは料金ページが決済画面へ移る直前に sessionStorage（このタブだけ・どこへも送らない）へ残したものを使う。
読み方: `begin_checkout` − `purchase` ≒ 決済画面で離れた人。そのうち段ごとの内訳が `card_checkout_closed_*`（タブを閉じて離れた人は数えられない）。

### 無料予想 → Premium の段・特別価格の案内（2026-11-11 追加・実験記録 `docs/measurements/PREMIUM_CAMPAIGN_2026_11.md`）

送信は `funnel-analytics.js` の `AkFunnel.premiumStep(step, category, planId, group)` だけ（閉じた語彙・個人情報なし）。

| イベント | 意味 | パラメータ |
|---|---|---|
| `free_premium_row_click` | 無料予想の各レースの「このレースの買い目は Premium で公開」を押した（→ 見本）| `category` |
| `free_premium_detail_click` | 無料予想のレース詳細の有料案内（プレビュー・プラン）を押した | `category` |
| `premium_sample_view` | Premium 画面の見本（`/free-prediction/sample/`）を開いた | `category` |
| `premium_sample_cta_click` | 見本から「Premium のプランを見る」を押した | `category` |
| `campaign_card_impression` | 特別価格の案内カードを表示した（1 日 1 回）| `category`, `plan`, `plan_type`, `campaign_group` |
| `campaign_card_click` / `campaign_card_other_click` | 案内の「特別価格で見る」／「ほかのプランを見る」 | 同上 |
| `campaign_card_dismiss` | 案内を閉じた | 同上 |
| `campaign_card_holdout` | 非表示群で、表示するはずだった時点（比較用・表示はしない）| 同上 |

- `category` は `jra` / `nankan` / `all`。`campaign_group` は `show` / `holdout`。
- 比較群はユーザー プロパティ `ak_cmp_group`（`AkFunnel.setCampaignGroup`）。GA4 管理画面でユーザー スコープのカスタム ディメンション `ak_cmp_group` を登録して、購入率を群で比べる。
- `begin_checkout` / `purchase` の `value` は**サーバーが返した実際の初回請求額**（特別価格なら値引き後）、`discount` は値引き額。
  `begin_checkout` / `purchase` は**本番ホスト（analytics.keiba.link）以外からは送らない**（Deploy Preview の Sandbox 購入・ローカル E2E を売上に混ぜない。2026-10-22 の E2E 53 件の混入の再発防止）。

### `plan`（閉じた語彙。これ以外は出ない）

`Premium Plus` / `Premium Sanrenpuku` / `Premium` / `Light` / `other`

Airtable の `RequestedPlan` と同じ語彙に揃えてある（`derivePlanFromProductName` と
突き合わせるテストがある）。GA4 の申込数と Airtable の申込レコードを突き合わせられる。

### `plan_type`

`Monthly` / `Annual` / `Lifetime`

## 4. やってはいけないこと

1. **ボタンのクリックを「申込成功」にしない。**
   `application_submitted` はサーバーが受理を返した後からしか出ない。
2. **`application_submitted` を「入金確認」と読まない。**
   入金確認（課金の確定）は Airtable の手作業で、ブラウザには届かない。
   このイベントは**申込フォームの受理**まで。GA4 の `purchase` を使わないのはこのため
   （`purchase` は売上確定を意味してしまう）。
3. **個人情報を送らない。** 送るのは上の閉じた語彙だけ。氏名・メール・会員 ID・
   金額・振込日・レコード ID は渡さない。商品名に個人情報が紛れても `other` に落ちる。
4. **ページごとに `gtag(...)` を書かない。** 申込導線は 13 ページにコピペで散在しており、
   ページへ書くと必ず直し漏れる（過去に 16 ページ中 15 ページが直し漏れた事故がある）。

## 5. 実装（単一源）

| 目的 | ファイル |
|---|---|
| **計測本体（GA4 へ送るのはここだけ）** | `astro-site/public/js/funnel-analytics.js` |
| 全ページへの読み込み | `astro-site/src/layouts/BaseLayout.astro` |
| 振る舞いテスト | `astro-site/src/lib/analytics/funnelAnalytics.test.mjs` |
| 配線の退行検知 | `astro-site/src/lib/analytics/funnelWiring.guard.test.mjs` |
| 実行 | `npm run test:analytics`（`check:safety` / CI に組込済み）|

### どうやってページを触らずに拾っているか

`campaign-price.js` と同じやり方で、**既存の関数を包む**。

| 段 | 包む対象 | 効く範囲 |
|---|---|---|
| 申込開始 | global の `openBankModal` | 13 ページすべて |
| 申込成功 | `SubmissionResult.showSuccessScreen`（`history.type === 'bank-transfer'` のときだけ）| 12 ページ |

`dashboard.astro` だけは共通の成功画面を使っていないので、**そこにだけ 1 行**置いてある。

`openBankModal` は `onclick="openBankModal(...)"` から呼ばれている。インライン `onclick` は
**global しか見ない**ので、この呼び方が残る限り包み込みは必ず効く。
逆に `is:inline` を外して ES module にすると global でなくなり、**onclick ごと壊れる**。
guard テストがこれを検知する。

### 二重計測への備え

- 同じイベント・同じ `plan` が **2 秒以内**に続いたら 2 通目を捨てる
  （ハンドラ二重登録などの事故の重複を潰す）。
- 時間をおいた再訪（同じ人がもう一度モーダルを開く）は**捨てない**。本物の行動である。
- 包み込みは 1 回しか掛からない（`__akFunnelModalWrapped` / `__akFunnelSuccessWrapped`）。
- リロード・戻る操作では成功分岐を通らないので、申込成功は再送されない。
- GA4 の探索でファネルを見るときは**ユーザー単位**で数えるため、
  同一ユーザーの複数回の `application_start` は 1 段として数えられる。

## 6. GA4 管理画面側の作業（コードではできない）

以下は Google 側の設定で、コードからは行えない。**未実施でもイベントは届く。**

### GA4 側の現状（2026-09-27 実測・MK 承認のうえ A+B+C を実施）

プロパティ: `analytics-keiba`（Google アカウント内のアカウント「Work Space Project」/ property 517256438）。
データストリーム `analytics-keiba`（`https://analytics.keiba.link/`）の測定 ID は **`G-BTDCZE1B13`** で、
`BaseLayout.astro` と一致する。

| # | 設定 | 状態 |
|---|---|---|
| 1 | カスタム ディメンション `plan`（範囲: イベント / パラメータ `plan`）| ✅ 設定済み（2026-09-18 作成）|
| 2 | カスタム ディメンション `plan_type`（同上）| ✅ 設定済み（2026-09-18 作成）|
| 3 | `application_submitted` を**キーイベント**に指定（A）| ✅ 2026-09-27 実施。**指定した日以降のデータにだけ効く**（過去は遡らない）|
| — | `application_start` | キーイベントに**しない**（開いただけで転換とは言えない）。実施後も非キーイベントを確認 |
| — | `purchase`（GA4 既定のキーイベント・データなし）/ `cta_click`（Premium Plus の既存計測）| **触らない**。実施後も変化なしを確認 |
| 4 | 無料獲得ファネル探索（B）| ✅ 「**AK 無料獲得ファネル 2026-09-27**」を新規作成 |
| 5 | 有料転換ファネル探索（C）| ✅ 「**AK 有料転換ファネル 2026-09-27**」を新規作成 |

#### B: AK 無料獲得ファネル 2026-09-27

| 段 | 条件 |
|---|---|
| 1 流入 | `session_start` |
| 2 無料予想（/free/）| `page_view` かつ `page_location` が正規表現 `^https://analytics\.keiba\.link/free/.*` に一致 |
| 3 無料登録ページ（/free-signup/）| `page_view` かつ `page_location` が正規表現 `^https://analytics\.keiba\.link/free-signup/.*` に一致 |

**登録完了イベントは未実装**のため、このファネルは `/free-signup/` 到達までを計測する（イベントは足さない）。
直近 28 日（2026-08-30〜09-26）: 3,387 → 1,235 → 137 ユーザー。

#### C: AK 有料転換ファネル 2026-09-27

| 段 | 条件 |
|---|---|
| 1 有料版プレビュー・実績 | `page_view` かつ `page_location` が正規表現 `^https://analytics\.keiba\.link/(free-prediction(/|-)|results-showcase/).*` に一致（`/free/` は含めない）|
| 2 料金ページ | `page_view` かつ `page_location` が正規表現 `^https://analytics\.keiba\.link/pricing/.*` に一致 |
| 3 申込開始 | `application_start` |
| 4 申込成功 | `application_submitted` |

直近 28 日: 762 → 180 → 6 → 0 ユーザー。

#### ⚠️ 探索の「正規表現に一致」は**完全一致**（`.*` を付ける）

GA4 の探索でイベント パラメータに使う「次の正規表現に一致」は**値全体が一致したときだけ**数える
（部分一致の選択肢は無い）。`^https://…/free/` のように書くと、`/free/jra/` やクエリ付きの URL が落ちる。
実測: C の段 1 は `.*` 無しで 52、`.*` 付きで 767 ユーザー。B も作成直後は `.*` 無しで 675 だったのを
`.*` 付きに直して 1,235 になった。**新しく条件を書くときは末尾に `.*` を付ける。**

#### 旧探索「AK 有料化ファネル」（2026-09-18 作成）— 履歴として保持・今後開かない

- 旧定義（6 段: 流入 → 無料予想到達 → 実績ショーケース → 料金ページ → 申込開始 → 申込成功）の**履歴として保持**する。
  変更・削除・再確認はしない。**read-only の確認目的でも開かない**（開くだけで更新日時が変わるため）。
- 2 段目「無料予想到達」の条件は `^https://analytics\.keiba\.link/(free(-prediction)?/|free-prediction-)`（`.*` 無し）で、
  **`/free/` と `/free-prediction/` を同じ段に数えていた**うえ、上の完全一致のため `/free/jra/` 等を数えていなかった可能性がある。
  現在の正本の段とは違うので、分析には B・C を使う。
- 最後の定義確認は 2026-09-27 の read-only 確認（ステップ編集画面を開き「キャンセル」で閉じた直後に 6 段が元のまま）。
- その閲覧で**更新日時が 2026/09/18 → 2026-09-27 16:57 に変わった**。探索を開いた操作に伴うメタ情報の更新の可能性があるが、
  **定義変更が起きたとは確認できていない**（再確認のために開くとまた日時が変わるため、確認しない）。

### ✅ 完了済み — GA4 と Search Console のリンク（2026-09-18 / MK が手動設定）

| 項目 | 値 |
|---|---|
| GA4 property | `analytics-keiba` |
| web stream | `analytics-keiba` |
| stream URL | `https://analytics.keiba.link/` |
| Search Console プロパティ | `https://analytics.keiba.link/` |
| 確認 | GA4 画面で「リンク作成済み」を確認済み |

これにより、検索クエリ別の到着後行動を GA4 側で見られる。**再設定は不要。**

## 7. 反映後の確認手順（**未完了**。本番反映後に行う）

1. GA4 → 管理 → **DebugView** を開く。
2. ブラウザで本番の `/pricing/` を開き、プランのボタンを押してモーダルを出す
   → `application_start`（`plan` / `plan_type` 付き）が出る。
3. **申込は送信しない**（実データが Airtable に入る）。`application_submitted` の確認は
   実際の申込が 1 件入った後に、GA4 のリアルタイム / イベントレポートで見る。
4. 前半 3 段は `page_view` の Page path で見る（イベントは増えていない）。

## 8. rollback

`BaseLayout.astro` の `<script src="/js/funnel-analytics.js" is:inline></script>` 1 行を外せば
計測は完全に止まる（申込導線は 1 行も変えていないので影響しない）。
`dashboard.astro` の 1 行は `window.AkFunnel &&` で守ってあり、スクリプトが無ければ何もしない。

## 9. 将来課題（今回やらないこと）

- **入金確認を GA4 に載せること**（Measurement Protocol・`client_id` の保管が要る）。
  件数と日数はサーバー側で取れるようになった（§10）。GA4 上で流入元と結びつける必要が出たら別タスク。
- **click 計測**。メール側の click 計測はアカウント全体で有効にすると
  マジックリンクが壊れるため禁止（`docs/progress.md`）。GA4 のサイト内計測とは別問題。

## 10. サーバー側の決済ファネル（申込受理 → 入金確認 / 2026-09-29 追加）

### なぜ要るか（2026-09-29 棚卸し・8/31〜9/28 実測）

| 段 | 取れていた値 | 問題 |
|---|---|---|
| pricing 閲覧 | GA4 page_view | 取れている |
| 申込開始 | GA4 `application_start` 10 件（9 人）| 取れている（ブラウザ計測なので欠けはあり得る）|
| 申込成功 | GA4 `application_submitted` **1 件** | 同期間の入金確認は Airtable 実測 **4 件**＝広告ブロック等で**大きく欠ける** |
| 入金確認 | Airtable `PaidAt`（1 人 1 行・上書き）| 件数は後から数えられるが、**申込日時・報告→確認の日数・放置件数は残らない**（`Requested*` は確認でクリア）|

### 何を記録するか（正本 `src/lib/payments/paymentFunnel.js`）

Airtable の列は増やさず、Redis（Upstash）に**件数だけ**を残す。識別子は recordId のみ（メール・氏名・金額は入れない）。

| event | 記録点 | 条件 |
|---|---|---|
| `application_received` | `bank-transfer-application.js` の成功応答の直前 | Airtable 保存が成功した分岐（既存更新／競合時の更新／新規作成）と Premium Plus（会員 recordId 確定時）だけ |
| `payment_confirmed` | `confirm-bank-payment.js` の昇格 PATCH 成功後 | プランは `RequestedPlan`（三連複買い切りは プラン 欄が変わらないため）|
| `confirm_lead` | 同上 | 報告→入金確認の日数区分 `d0/d1/d2-3/d4-7/d8plus`。計測開始前の申込は日数を推測しない |

- 同じ日・同じ人・同じ商品は 1 回だけ数える（再送・Automation 再発火で水増ししない）。
- 報告済みで入金確認待ちの人は `open` に残り、経過日数の分布が見える（`d8plus` は放置の疑い）。
- **計測の失敗・Redis 未設定・遅延（700ms 超）で申込も昇格も止めない**（例外を投げない）。Redis 未設定は「0 件」ではなく `measurement_unavailable`。
- Premium Plus の既存ファネル（`ak:pp:funnel:v1`）とは別名前空間。あちらの集計は変えない。

### 読み方

`POST /.netlify/functions/admin-payment-funnel` `{action:'summary', days:30}`（`x-admin-secret`・読み取り専用）。
計測は本番反映日から。**反映前の申込には日数が付かない**ので、比較は反映後 30 日以降に行う。

### rollback

両 Function の `recordPaymentApplication` / `recordPaymentConfirmation` の呼び出しを外すだけ（申込・昇格の処理は 1 行も変えていない）。
Redis の `ak:pay:funnel:v1:*` は消しても業務に影響しない。

### テスト

`src/lib/payments/paymentFunnel.test.mjs`（`test:bank-payment` → `check:safety`）: 語彙が閉じている・PII を入れない・同日重複・日数区分の境界・
確認待ちの経過日数・障害/遅延で例外を投げない・配線位置（保存成功後／昇格 PATCH 成功後）・admin API が書き込まない。
