# T-118 仕様書：管理者ダッシュボード（読み取りだけ。Cloudflare Access で守る）

- 状態：実装済み（オーナーの指示で、仕様書と実装を1つのPRにした）
- タスク票：GitHub Issue #411（本文と 2026-12-11 の追記）。この仕様書が兼ねる
- 関係する仕様書：T-83（`landing_daily_counts`・`signup_daily_counts`）、T-85（`login_funnel_daily_counts`）、T-92（`users.signup_src`・`users.first_friend_at`）、T-100（KPI のコホートの SQL。コホートの率はこの画面では出さない）、T-64（ログの許可リスト）、T-12（振り分け・セキュリティのヘッダー）
- 関係する要件：NF-08、セキュリティ設計「権限昇格」（運営機能は公開 API と分離）、未決事項「運営用機能の範囲と保護方法」

## 概要
ファネルと利用者の数を見るたびに、Cloudflare の管理画面から本番の D1 に SQL を手で打っている。アプリと同じ Worker に、読み取りだけの管理画面 `/admin` を置き、Cloudflare Access でオーナーのメールアドレスだけに開く。数は、すでにある表（利用者・友達と、日ごとの数の3つの表）をそのまま読む。新しい計測は足さない。

## 決めたこと
1. **置き場所は `https://kokohima.app/admin`。** Worker が HTML を作って返す（画面 apps/web の SPA には入れない）。スクリプトは使わず、表と、期間を選ぶリンク（GET）だけ（T-121 でフォームからリンクにした）。`/admin` と `/admin/` だけを管理画面にし、`/admin/...` のほかのパスは今までどおり 404。
2. **Cloudflare Access で守る。** Access のアプリ（self-hosted）を `kokohima.app/admin` に置き、ポリシーはオーナーのメールアドレスだけを通す（`infra/terraform/envs/prod/access.tf`）。IP の制限はしない。アドレスはコミットしない（`TF_VAR_admin_emails`。CI の plan は GitHub の秘密 `CLOUDFLARE_ADMIN_EMAILS`）。
3. **Worker でも確かめる（多重の守り）。** Access が付ける `Cf-Access-Jwt-Assertion` の JWT を、Access の公開鍵（`https://<チーム>.cloudflareaccess.com/cdn-cgi/access/certs`）で検証し、RS256・発行者（`https://<チーム>.cloudflareaccess.com`）・宛先（Access のアプリの AUD タグ）・期限と、`email` が見てよい一覧にあることを確かめる（大文字小文字は区別しない）。設定は wrangler secret の `ACCESS_TEAM_DOMAIN`（`<チーム>.cloudflareaccess.com` の形だけ受ける。ほかのホストの鍵を取りに行かない）・`ACCESS_AUD`（16進）・`ADMIN_EMAILS`（カンマ区切り）。1つでも欠ける・形が合わないときは、誰にも開かない。
4. **通らないときは、ないページと同じ応答にする。** JWT がない・壊れている・署名・発行者・宛先・期限が合わない・メールアドレスがない（サービストークン）か一覧にない・設定がない、のどれでも、管理画面があることを見せず、`/admin` がないときの振り分け（本番は 404 のページ）に進む。ログは `admin_access_denied`（`reason`：`no_config`・`no_token`・`invalid_token`・`not_allowed`）だけで、メールアドレス・トークンは出さない（T-64）。
5. **読み取りだけ。** GET と HEAD だけ。書き込み・削除・利用者への操作はない（POST などは画面のほかのパスと同じ 405）。D1 には SELECT だけを流す。
6. **期間は `?days=` で 7・14・30・90 日（既定 7）。** 日本時間の日付で、今日を含めて数える。決めた値のほかは 7。自動更新の `?auto=0`（60秒ごとの読み直しを止める）は T-120 決めたこと9。
7. **出す数**（すべて本番の D1 の行をそのまま数える。推定や補正はしない）：
   - 利用者：総ユーザー（`users` の全行）・有効（`withdrawn_at` がない）・退会・友達あり（今）（有効な人のうち、退会していない友達が1人以上）・一度でも友達ができた（有効な人のうち `first_friend_at` がある。T-92 から記録）・新規（直近24時間・7日・30日に `created_at` がある人。退会した人を含む）
   - LP ファネル（日別と期間の合計）：LP閲覧（`landing_daily_counts` の `page='landing'`）・ガチャ閲覧（`page='gacha'`）・ログイン画面（`login_view`）・認証開始（`auth_start`）・成功（新規／既存。`callback_ok` の `detail`）・失敗（`callback_fail`）・登録（`signup_daily_counts`。LP等＝`other`、招待＝`handoff`、計）・転換率（登録の計 ÷ LP閲覧。%・小数1桁。LP閲覧が0なら「—」）・利用者の表の新規（`users.created_at` の日本時間の日付。突き合わせ用）
   - 流入元（期間の合計。LP閲覧だけ）：`source` ごとの閲覧と割合、`other` のドメインの上位20
   - ログインファネル（期間の合計）：方法（`provider`）ごとの認証開始・成功（新規／既存）・失敗・失敗率（失敗 ÷（成功 ＋ 失敗））と合計、ログイン画面の来た元（`from`）、失敗の理由（`callback_fail` の `provider` × `detail`）、ブラウザ（`browser`）ごとの各段
   - 登録の来た元（`users.signup_src`。NULL は `unknown`）：期間に登録した人と全期間。退会した人を含む。2026-12-05 より前の人は `unknown`
   - 直近の登録（新しい順に30人）：登録の日時（日本時間）・表示名・友達の数（退会していない友達）・`signup_src`・状態（利用中／退会）。退会した人は名前を出さず「（退会）」。表示名が空なら「（未設定）」
8. **一般の利用者の画面と導線に出さない。** 画面（apps/web）のコード・HTML・静的ファイルに `/admin` を書かない（テストで止める）。`/admin` は SPA の経路にしない。応答は `Cache-Control: no-store`・`X-Robots-Tag: noindex, nofollow`、`<meta name="robots" content="noindex,nofollow">`。
9. **ヘッダー。** 共通のセキュリティのヘッダー（T-12）に加え、CSP は `default-src 'none'; style-src 'nonce-<応答ごと>'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`（スクリプトは許さない）。表示名など D1 の値は HTML にエスケープして入れる。

## API
新しい API（`/api/v1`）はない。画面の経路 `GET /admin`（HTML）だけ。

| メソッド | パス | 認証 | 入力 | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| GET・HEAD | `/admin`・`/admin/` | Cloudflare Access の JWT ＋ メールアドレスの一覧（決めたこと2・3） | `?days=`（7・14・30・90） | HTML | 通らなければ、ないパスと同じ 404（決めたこと4） |

## データ
変えない（マイグレーションなし）。読む表：`users`・`friendships`・`landing_daily_counts`・`login_funnel_daily_counts`・`signup_daily_counts`。1回の表示で、D1 の batch を1回流す（文は13）。

## 認可と秘匿
- 閲覧者：利用者のログイン（アクセストークン）は使わない。Access の JWT のメールアドレスが一覧にある人だけ（決めたこと3）。
- 他人に届かないことの保証：Access の前段と Worker の確かめの両方が通らないと、数を読む前に止まる（テスト）。
- 区別させない応答：通らないときは、ないパスと同じ応答（決めたこと4）。
- 出すもの：数と、直近の登録の表示名・友達の数・来た元。メールアドレス・ID・ログインの識別子は出さない。運営者が見る範囲は、今の D1 のコンソールで見られる範囲より狭い。預かる情報・委託先は変えないので、プライバシー ポリシーは変えない。
- ログ：`admin_access_denied` だけ（決めたこと4）。

## 持ち主の作業（デプロイの前に）
1. Cloudflare Zero Trust のチーム（`<チーム名>.cloudflareaccess.com`）がなければ作る（管理画面で1回だけ。ログインの方法は既定のワンタイム PIN でよい）。
2. Terraform の API トークンに「Access: Apps and Policies」の編集（apply 用）と読み取り（CI の plan 用 `CLOUDFLARE_API_TOKEN_PLAN`）を足す。
3. GitHub の秘密 `CLOUDFLARE_ADMIN_EMAILS` に、オーナーのアドレスを JSON の配列（例：`["owner@example.com"]`）で入れる。
4. `infra/terraform/envs/prod` で plan を確かめてから apply（`-var 'admin_emails=["…"]'`）。出力の `admin_access_aud` を控える。
5. `wrangler secret put ACCESS_TEAM_DOMAIN --env prod`（`<チーム名>.cloudflareaccess.com`）、`ACCESS_AUD`（4. の値）、`ADMIN_EMAILS`（オーナーのアドレス）を入れてからデプロイする。順番が逆でも、3つがそろうまで `/admin` は 404 のまま。
6. デプロイのあと、Access でログインして `/admin` が開くこと、ログインしていないブラウザ（プライベートウィンドウ）では Access のログインの画面になることを確かめる。

## テスト計画
### 単体テスト
- [x] 設定：3つがそろい形が合うときだけ。ほかのホストのチームのドメイン・短い AUD・アドレスのない一覧は受けない（`apps/api/src/admin/domain/admin.domain.test.ts`）
- [x] 期間（`?days=`）・日本時間の日付・率の丸め・日時の表示
- [x] 表の形にまとめる：期間の外の行を数えない、段ごとの足し算、失敗率、失敗の理由、割合
- [x] オーナーの JWT なら 200 の HTML。`no-store`・`noindex`・CSP（nonce の style だけ、スクリプトなし）・`X-Frame-Options`。フォームはなく、期間はリンクの GET で選ぶ（`apps/api/src/admin/admin.test.ts`）
- [x] 他人では見られない：JWT なし・許可していないアドレス・アドレスなし・AUD 違い・発行者違い・期限切れ・別の鍵・壊れた JWT・設定の欠け、のどれでも、ないパスと同じ 404。ログにアドレスを出さない
- [x] 画面のアセットがない環境でも、ないパスと同じ応答。POST は 405。`/admin/users` は 404
- [x] 数：利用者（総・有効・退会・友達あり・一度でも）・新規の窓・日別・流入元・ドメイン・方法ごと・失敗の理由・signup_src（期間・全期間）・直近の登録（日本時間・退会・友達の数）を、D1 に入れた行から確かめる
- [x] 表示名をエスケープする。退会した人の名前を出さない
- [x] 画面（apps/web）のコード・HTML・静的ファイルに `/admin` がない。`/admin` は SPA の経路でない（`apps/web/src/adminNotExposed.test.ts`）
### E2Eテスト
- 対象なし（一般の利用者の流れを変えない。管理画面は Access の前段がないと開けず、E2E の環境では設定がないので、未設定のときの 404 を単体テストで確かめる）
### 本番の数との突き合わせ
- 実装の SQL（`apps/api/src/admin/infra/queries.ts`）を本番の D1 に読み取りで流し、D1 のコンソールで手で数えた値（Issue #411 の追記の数）と同じになることを確かめる（PR に結果を書く）

## スコープ外
- 書き込み・操作（利用者の停止・データの削除など）。v1 は読み取りだけ
- KPI「友達がいる新規」のコホートの率（T-100 の SQL のまま）
- 新しい計測（ボットの除外の見直し・滞在秒数・プロバイダのタップ）
- グラフ（見た目・割合のバー・日別の推移のグラフは T-120 で足し、T-121 で今の形にした）

## 確認事項
1. Terraform の `cloudflare_zero_trust_access_policy` の `include` のメールの形（`{ email = { email = "…" } }`）は、プロバイダの公式のスキーマから書いた（例にはない）。CI の validate は通った（PR #416）。持ち主の plan でも確かめる。
2. CI の plan（prod）は、GitHub の秘密 `CLOUDFLARE_ADMIN_EMAILS` を入れるまで、`admin_emails` の検査で失敗する（「持ち主の作業」3.）。秘密がないときは `[]` を渡し、何をすればよいかを検査のメッセージで出す。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-12-11 | 作成（実装と同じPR） | Issue #411 |
| 2026-12-11 | 画面の見た目と自動更新は T-120 に移した（数は変えない） | Issue #420 |
| 2026-12-11 | 期間の選び方をフォームからリンクにした（T-121） | 管理画面のデザインのモック |
