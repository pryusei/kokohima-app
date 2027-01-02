# T-01 仕様書：認証（Google／Sign in with Apple、セッション）

- 状態：実装済み
- タスク票：docs/tasks/T-01-auth.md
- 関係する要件：F-01、NF-04、要求定義書「セキュリティ設計 › 認証とセッション」「テスト環境の認証」

## 概要
GoogleまたはSign in with Appleでログインし、再読み込みしてもログインが続くようにする。最初のリリースでは Apple を設定値 `APPLE_LOGIN_ENABLED` で止め、Google だけにする（docs/specs/T-12-release.md）。LINE ログインは T-32 で足した（docs/specs/T-32-line-login.md。同じ流れで、IDトークンは LINE の verify で確かめる）。
API側でOpenID Connectの認可コードフロー（state・nonce・PKCE）を処理し、短命のアクセストークン（JWT、メモリのみ）と、ローテーションする更新用トークン（HttpOnly Cookie、D1にはハッシュのみ）を発行する。
以降のすべてのAPIが、認証済みの閲覧者IDを安全に受け取れるミドルウェアを用意する。

## 前提
- PWAとAPIは同じオリジンで配信する（`https://kokohima.app` の1つの Worker が、`/api/*` を API、それ以外を画面の静的アセットとして返す。docs/specs/T-12-release.md）。CORSは設定しない。ローカルではviteが `/api` をwrangler devへ中継し、同じオリジンになる（決定事項1）
- コンテキストは `identity`。`apps/api/src/identity/{domain,application,infra}` に置く

## API
`api-conventions` スキルに従う。例外は「例外」の欄に書く。

| メソッド | パス | 認証 | 入力（Zodスキーマ名） | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/auth/google/start` | なし | query：`authStartQuerySchema`（`returnTo`） | 302：Googleの認可画面へ | なし |
| GET | `/api/v1/auth/google/callback` | なし（state＋結びつけCookie） | query：`code`、`state`（またはGoogleの `error`） | 303：`/auth/complete#code=<完了コード>`（失敗時は `/login?error=login_failed&provider=...`。T-124 決めたこと6） | 画面へのリダイレクトのみ（JSONは返さない） |
| GET | `/api/v1/auth/apple/start` | なし | query：`authStartQuerySchema` | 302：Appleの認可画面へ | なし |
| POST | `/api/v1/auth/apple/callback` | なし（state＋結びつけCookie） | form（`application/x-www-form-urlencoded`）：`code`、`state`（またはAppleの `error`） | 303：同上 | 同上 |
| GET | `/api/v1/auth/line/start`・`/api/v1/auth/line/callback` | なし | T-32（docs/specs/T-32-line-login.md「API」） | Google と同じ | 同上 |
| POST | `/api/v1/auth/complete` | 完了コード＋Origin | JSON：`authCompleteRequestSchema` `{ code }` | 200：`authCompleteResponseSchema` `{ accessToken, expiresAt, returnTo }`（更新用トークンCookieを発行） | 401 `unauthenticated` |
| POST | `/api/v1/auth/refresh` | 更新用トークンCookie＋Origin | なし | 200：`refreshResponseSchema` `{ accessToken, expiresAt }` | 401 `unauthenticated` |
| POST | `/api/v1/auth/logout` | 更新用トークンCookie＋Origin | なし | 204（Cookieを消す） | 401 `unauthenticated`（Origin不一致のみ。Cookieがない・無効でも204） |
| POST | `/api/v1/auth/logout-all` | Bearer＋Origin | なし | 204（Cookieを消す） | 401 `unauthenticated` |
| GET | `/api/v1/me` | Bearer | なし | 200：`meResponseSchema` `{ id, displayName, avatarUrl, receivesEmail }`（`receivesEmail` はメールアドレスを持っているか。アドレスそのものは返さない。T-103） | 401 `unauthenticated`、404 `not_found`（トークンは有効だがユーザーの行がない、または退会した。T-16） |
| POST | `/__e2e__/login` | E2E環境のみ（下記） | JSON：`{ user: string }`（`^[a-z0-9-]{1,64}$`） | 204（更新用トークンCookieを発行） | 404 `not_found`（E2E環境以外）、400 `validation_failed` |

- スキーマは `packages/shared/src/schemas/identity.ts`。`/__e2e__/login` の入力スキーマは `apps/api/src/e2e/` に置き、sharedには置かない
- `returnTo`：次をすべて満たすパスだけを受け付ける。省略時や満たさないときは `/` に置き換える（エラーにせず、ログイン導線を壊さない）
  - 長さ512以下で、`/` で始まり、`//` や `/\` で始まらない
  - 制御文字（U+0000〜U+001F、U+007F）、空白、`\` を含まない（`/\t/evil.com` などがURLの解釈で `//evil.com` になるのを防ぐ）
  - `new URL(returnTo, APP_ORIGIN).origin === APP_ORIGIN`
  - `/api/` と `/__` で始まらない（ログインの開始へ戻ってループするのを防ぐ。`/__` はテスト用の経路などの予約済みのパス。本番のビルドに `__e2e__` の文字列を含めないため、前方一致は `/__` で行う）
  - 保存時（`/start`）と、完了時の応答の前の2回検証する
- `displayName` と `avatarUrl` は、初回設定（別タスク）までは `null`
- 例外：コールバックは利用者のブラウザが画面遷移で開くため、Problem DetailsのJSONではなく画面へのリダイレクトで失敗を伝える。失敗の理由は区別せず、すべて `error=login_failed`（キャンセルも含む）
- 例外：`POST /api/v1/auth/complete` は、完了コードが期限切れでも409 `expired` ではなく401 `unauthenticated` を返す。認証の失敗理由（ない・使用済み・期限切れ・結びつけ不一致）を区別させないため
- 例外：認証のエンドポイント（`complete`・`refresh`・`logout`・`logout-all`）は `Idempotency-Key` を受け付けない。`complete` と `refresh` は1回限りの値を消費するため再送で同じ結果を返すべきではなく、`logout`・`logout-all` はもともと何度実行しても同じ結果になるため
- コールバックで直接セッションを作らず、完了コードを経由する理由：Appleのコールバックはクロスサイトのフォーム送信で届くため、その応答で設定する `SameSite=Strict` のCookieはブラウザに拒否されうる。同じオリジンの `fetch` で完了させれば、GoogleとAppleを同じ流れにでき、Cookieも確実に設定できる

## データ
マイグレーション `apps/api/migrations/0001_identity.sql` を追加する（Drizzleのスキーマは `apps/api/src/identity/infra/schema.ts`。`outbox` だけは `apps/api/src/shared/outbox/schema.ts`）。日時はすべてUnixミリ秒の整数。

| テーブル | 列 | 備考 |
| --- | --- | --- |
| `users` | `id`（UUID、PK）、`display_name`（null可）、`avatar_url`（null可）、`email`（null可）、`timezone`（既定 `Asia/Tokyo`）、`created_at`、`updated_at` | `email` は通知用（決定事項4） |
| `user_identities` | `id`（UUID、PK）、`user_id`（FK）、`provider`（`google` ／ `apple` ／ `line`（T-32） ／ `e2e`）、`subject`（IDトークンの `sub`）、`created_at` | UNIQUE(`provider`, `subject`)。ユーザーの特定は `sub` で行い、メールアドレスでは行わない |
| `sessions` | `id`（UUID、PK＝更新用トークンの系列）、`user_id`（FK）、`created_at`、`last_used_at`、`expires_at`（系列の絶対期限）、`revoked_at`（null可） | INDEX(`user_id`) |
| `refresh_tokens` | `id`（UUID、PK）、`session_id`（FK）、`token_hash`（SHA-256、base64url、UNIQUE）、`created_at`、`expires_at`、`used_at`（null可）、`replaced_by`（null可。交換で作った次のトークンの `id`）、`rescued_at`（null可。救済で使用済みにした時刻） | INDEX(`session_id`)。生の値は保存しない |
| `oauth_transactions` | `state_hash`（PK）、`provider`、`nonce`、`code_verifier`、`binding_hash`、`return_to`、`expires_at` | 認可の開始からコールバックまでの一時データ。10分で失効。使ったら削除 |
| `login_codes` | `code_hash`（PK）、`user_id`（FK）、`provider`、`binding_hash`、`return_to`、`expires_at` | コールバックから完了までの一時データ。60秒で失効。使ったら削除 |
| `outbox` | `id`（UUID、PK）、`type`、`payload`（JSON）、`created_at`、`processed_at`（null可） | 外部連携の共通の箱。今回は書き込みのみ |

- 期限切れの `oauth_transactions`・`login_codes` は、Cron（毎分の `cleanupExpired`）で消す。
- 同じ Cron で、失効（`revoked_at`）か期限切れ（`expires_at`）から30日を過ぎた `sessions` と、期限切れから30日を過ぎた `refresh_tokens` を消す（1回に500行まで。issue #54）。
  - 利用者ごとに、最初に作ったセッションの行（`created_at`・`id` の順で最初）は消さない。T-07 の新端末のログインの判定（`hasEarlierSession`）が「その人のこれより前のセッションがあるか」で最初のログインを見分けるため。最初の行を残せば、後から作るどのセッションにも「前のセッション」がある。
  - セッションを消すと、その更新用トークンとプッシュの購読も外部キーの CASCADE で消える。
  - 期限切れの更新用トークンは、使用済みかどうかに関係なく「更新」の手順3で拒否されるので、消しても振る舞いは変わらない。

## 振る舞い

### ログインの開始（`/start`）
1. `state`（32バイト）、`nonce`（32バイト）、PKCEの `code_verifier`（32バイト）、結びつけ用の値 `binding`（32バイト）を `crypto.getRandomValues` で作り、base64urlで表す
2. `oauth_transactions` に `state` と `binding` のハッシュ、`nonce`、`code_verifier`、`returnTo` を保存する（10分）
3. 結びつけCookie を試行ごとの名前 `__Host-kh_oauth_<state のハッシュの先頭24文字>=<binding>` で設定する（HttpOnly、Secure、Path=/、Max-Age=600。T-124 決めたこと1）
   - Google：`SameSite=Lax`
   - Apple：`SameSite=None`（Appleは `response_mode=form_post` でクロスサイトのPOSTを返すため。Laxでは送られない）
4. プロバイダの認可画面へ302でリダイレクトする
- 結びつけCookieは試行ごとに名前が違うので、同じブラウザの2つのタブ・二重タップ・別プロバイダで同時にログインを始めても、互いを壊さない（T-124。旧名 `__Host-kh_oauth` は読むときだけ受け付ける）
   - Google：`scope=openid email`、`code_challenge_method=S256`、`nonce`、`state`、`prompt=select_account`
   - Apple：`scope=email`、`response_mode=form_post`、`response_type=code`、`nonce`、`state`（PKCEは送らない。決定事項9）

### コールバック
1. `state` のハッシュで `oauth_transactions` を読む（まだ消費しない。T-124 決めたこと4）。ない・期限切れ・プロバイダ違いは失敗
2. 試行ごとの名前（なければ旧名）の結びつけCookieのハッシュが、保存した `binding_hash` と定数時間比較で一致しなければ失敗（別のブラウザで始めたログインを完了させない）。照合に失敗したらトランザクションは消費せず、Cookie も消さない（正しいブラウザで開き直せば続けられる）。照合を通ったら条件付き削除（`DELETE ... RETURNING`）で消費する。同じ `state` は2回使えない
3. 認可コードを、`code_verifier` とクライアントの認証情報でトークンエンドポイントに送り、IDトークンを受け取る
   - Apple のクライアントシークレットは、Secretsの秘密鍵でES256のJWTをその場で作る（`iss`＝チームID、`sub`＝Services ID、`aud`＝`https://appleid.apple.com`、有効期限5分）
   - フォームで直接届いた `id_token` と `user` は使わない（トークンエンドポイントの応答だけを信用する）
4. IDトークンを `jose` で検証する：署名（プロバイダのJWKS、`alg` はRS256のみ）、`iss`（Google：`https://accounts.google.com` または `accounts.google.com`、Apple：`https://appleid.apple.com`）、`aud`（自分のクライアントID）、`exp`・`iat`（許容誤差60秒）、`nonce`（保存した値と一致）
5. `(provider, sub)` で `user_identities` を探す
   - あれば、そのユーザーでログインする。IDトークンに確認済みのメールアドレスがあり、`users.email` と違う（nullを含む）ときは更新する。プロバイダ側で変わったアドレスに通知が届き続けないようにするため。確認済みでないときは触らない（Googleは `email_verified` が `true` のときのみ。Appleは `email_verified` が `true` または文字列 `"true"` のときのみ。Appleの中継メール（`is_private_email` が真）もそのまま保存する。Appleの中継を通して届けるため）
   - なければ、`users` と `user_identities` を1つのバッチで作る（初回。メールアドレスの扱いは上と同じ）
6. 完了コード（32バイトのランダム値のbase64url）を作り、そのハッシュと、取り出した `binding_hash` を `login_codes` に保存して（60秒）、完了用の結びつけCookie `__Host-kh_oauth_<完了コードのハッシュの先頭24文字>`（同じ値、Max-Age=300）を設定し、開始時のCookieを消して、`/auth/complete#code=<完了コード>` へ303でリダイレクトする（T-124 決めたこと2）。コードはURLのフラグメントに入れ、サーバーのログやRefererに残さない
7. どこかで失敗したら、完了コードを作らず `/login?error=login_failed&provider=<provider>`（`returnTo` が分かれば付け、LINE では `retry=1` も付ける。T-124 決めたこと6）へ303でリダイレクトする。失敗の理由は区別しない。ログには失敗の種類だけを出し、トークン・コード・メールアドレスは出さない

### ログインの完了（`POST /api/v1/auth/complete`）
1. `Origin` が `APP_ORIGIN` と一致しなければ401
2. 完了コードのハッシュで `login_codes` を読む（まだ消費しない。T-124 決めたこと4）。ない・期限切れなら401
3. 完了用の名前（なければ旧名）の結びつけCookieのハッシュが、`login_codes.binding_hash` と定数時間比較で一致しなければ401（攻撃者が自分の完了コードを被害者に開かせて、攻撃者のアカウントでログインさせる「ログインCSRF」を防ぐ）。照合に失敗したら完了コードは消費しない。照合を通ったら条件付き削除で消費する。結果にかかわらず、読んだ結びつけCookie（完了用と旧名）は消す。Apple用の `SameSite=None`、Google・LINE用の `SameSite=Lax` のどちらも、同じオリジンの `fetch` では送られる
4. 取り出した `user_id` でセッションを作り（下記）、更新用トークンCookieを設定し、アクセストークンと `returnTo` を返す
5. フロントの `/auth/complete` 画面は、フラグメントからコードを読んだらすぐ `history.replaceState` でURLから消し、このAPIを呼んで、成功したら `returnTo` へ、失敗したら `/login?error=login_failed` へ移る

### セッションと更新用トークン
- 更新用トークン：32バイトのランダム値のbase64url。D1にはSHA-256のハッシュだけを保存する
- Cookie：`__Host-kh_rt=<値>`、HttpOnly、Secure、`SameSite=Strict`、Path=/、Max-Age＝トークンの有効期限まで
- 有効期限：1本のトークンは30日（使われずに30日たつと失効）、系列（セッション）は作成から90日で失効（決定事項2）
- セッションを作るとき、`outbox` に `SessionStarted`（`userId`、`sessionId`、`provider`、`deviceSummary`、`occurredAt`）を書く。新端末ログインのメール通知は通知タスクでこれを使う
  - `deviceSummary`：User-Agentから作る「ブラウザ名 / OS名」の要約（例：`Safari / iOS`、64字以内、判別できなければ `unknown`）。User-Agentの全文とIPアドレスは保存しない
  - `outbox` のDrizzleスキーマは、全コンテキストで共有するため `apps/api/src/shared/outbox/schema.ts` に置く
  - 同じ batch で、セッションの INSERT の直後に、その利用者の休眠中のカレンダーの連携を戻す文（calendar の `wakeConnectionsStatement`）を入れる。セッションの行ができたときだけ書く（退会した人には作らないので戻さない）。docs/specs/T-17-retention.md「8.」
- `sessions.last_used_at`（ログインでセッションを作ったときと、更新用トークンで更新したときに書く）は、使える更新用トークンがないこととあわせて、カレンダーの連携の休眠の判定（最後に使ってから30日を過ぎた）に使う（T-17「8.」）
- D1のバッチは文の結果で後続を止められない。そのため、条件つきの消費（`login_codes` の `DELETE ... RETURNING`、`refresh_tokens` の条件付きUPDATE）は単独で実行し、返った行や `meta.changes` を確かめてから残りを書く。完了コードの消費の後のセッション・更新用トークン・`outbox` の作成はバッチで行う。更新用トークンの交換の順序は「更新」の手順6

### 更新（`POST /api/v1/auth/refresh`）
1. `Origin` ヘッダーが設定値 `APP_ORIGIN` と完全一致しなければ401（`Origin` がない場合も401）
2. Cookieのトークンのハッシュで `refresh_tokens` とその `sessions` を取得する
3. 次のどれかなら401にしてCookieを消す：見つからない、トークンの期限切れ、セッションの失効・期限切れ
4. 判定（`apps/api/src/identity/domain/refresh.ts` の `decideRefresh`）
   - 未使用：このトークンを交換する（6へ）
   - 使用済みで、救済で使用済みにされた印（`rescued_at`）がある：再利用（下記）
   - 使用済みで、次のトークン（`replaced_by`）がまだ一度も使われていない：前回の交換の応答が届かなかったとみなし（回線が切れた、送信中にPWAが閉じられた）、次のトークンを交換する（救済。6へ）。次のトークンが期限切れなら401。救済は、使用済みにしてから24時間以内に限る（`RESCUE_WINDOW_MS`）。1世代前のトークンを後から手に入れた人が、正規の利用者が戻るまで最長30日ログインを乗っ取れないようにするため。24時間を過ぎた使用済みトークンは再利用として扱う（系列ごと失効）。PWAを閉じて数時間後に開いた場合は救える
   - 使用済みで、次のトークンも使用済み：再利用（下記）
5. 再利用：そのセッションを失効させ、そのセッションのプッシュの購読を消し（notification の `deleteSubscriptionsOfSession`。docs/specs/T-07-notification.md）、Cookieを消して401
6. 交換（`tryRotate`）：
   1. 新しいトークンの行を作る
   2. `UPDATE refresh_tokens SET used_at = ?, replaced_by = <新しいid>, rescued_at = <救済なら今。交換に負けたやり直しでの救済は除く> WHERE id = ? AND session_id = <このセッション> AND used_at IS NULL AND <セッションが失効していない>` を実行する（`session_id` の条件は、系列をたどって交換する相手を同じセッションに限る二重の守り。失効の条件は、`logout-all` と同時に走ったときに失効直後のセッションで交換しないため）。「使用済みにする」と「次のトークンの記録」を1つの文で行うので、同時に来たリクエストは、使用済みのトークンには必ず次のトークンが記録された状態を見る
   3. `meta.changes` が0なら（同時に使われた）、1の行を消して、最新の状態で4からやり直す（最大4回。系列をたどる本数 `RACED_CHAIN_LIMIT` に合わせ、5つまでの同時の更新がすべて交換できるようにする）。やり直しで4が再利用と判定したときは失効させず、次の「交換に負けたやり直しでの再利用の判定」に従う
   - 交換に負けたやり直しでの再利用の判定（`decideRacedRefresh`）：同じ未使用のトークンで3つ以上の更新が同時に来ると、提示されたトークンも、その次のトークンも使用済みに見える。同時に使われたことを同じリクエストの中で確かめているので、再利用とはみなさない。ただしこう扱うのは、同じリクエストの最初の判定（やり直しでない4）が未使用（rotate）で、提示されたトークンに救済の印がない（`rescued_at` が空）ときだけ。それ以外（最初の判定が救済だった1世代前のトークンや、印の付いたトークン）は、今までどおり再利用として系列ごと失効させる。条件を満たすときは、次のトークンから `replaced_by` を同じセッションの中でたどり（最大4本、`RACED_CHAIN_LIMIT`）、最初の未使用のトークンを、印を付けずに救済で交換する（6の2へ）。たどった範囲（最大4本）に未使用のトークンがない、またはやり直しを使い切った（最初の判定が未使用のとき）は、6つ以上が同時に来た＝盗まれた今のトークンを大量に同時に送られたとみなし、再利用として系列ごと失効させる（失効させずに401にすると、正規の利用者の Cookie だけが消え、検知も消えるため）。救済する先が期限切れ・セッションが失効や期限切れなら、失効させずに401。最初の判定（やり直しでない4）の再利用は変えない
   4. 1なら `sessions.last_used_at` を更新し、Cookieを差し替えて、新しいアクセストークンを返す
   - 条件付きUPDATEより先に新しい行を作るのは、2の時点で `replaced_by` の行が必ず存在するようにするため。3の削除の前に処理が落ちた場合に残る行は、誰も値を知らないので使われず、期限切れの掃除（Cron）で消える
- 救済で受け入れるリスクと、その対策：
  - 盗んだ人が正規の利用者より先に古いトークンを使うと、新しいトークンを得られる。正規の利用者が次に更新すると救済され、盗んだ人の得たトークンには救済の印（`rescued_at`）が付く
  - 印の付いたトークンは正規の利用者には届いていないはずなので、提示されたら再利用として系列ごと失効させる。これで、盗んだ人と正規の利用者が交互に更新しても、盗んだ人の次の更新で必ず検知できる（検知が1回分遅れる）
  - 同じトークンで同時に2つの更新が来た場合（Web Locksがないブラウザの複数タブなど）、交換に負けたリクエストは最新の状態でやり直し、勝った側が作った次のトークンを救済で交換する。このやり直しでの救済には印を付けない。同時に使われたことを同じリクエストの中で確かめているので「応答が届かなかった」場合とは区別でき、付けると勝った側の応答のトークンが「提示されたら再利用」になってしまうため。どちらの応答のCookieが残っても続けられる
  - 3つ以上（5つまで）が同時に来た場合も、交換に負けたやり直しは系列の先の未使用のトークンを救済するので、セッションを失効させない（issue #115）。2番目以降に交換されたトークンのCookieが残れば続けられる。最初に交換されたトークン（最も早く終わった応答）のCookieだけが残った場合は、その次のトークンも使用済みなので、次の更新で再利用として扱われる（Web Locksがなく、3つ以上が同時に来て、さらに最初の応答のCookieが最後に残った場合に限る）。また救済されるのは、すべての要求の最初の読み取りが、最初の交換より前に起きた場合に限る。到着がずれて、最初の読み取りの時点で提示されたトークンもその次も使用済みなら、今までどおり再利用として失効する（安全の側に倒れる）
  - 6つ以上が同時に来た場合は、たどる上限を超えた要求が、再利用として系列ごと失効させる（ログアウトした状態になり、ログインし直す）。盗んだ人が今の未使用のトークンを6つ以上同時に送り、正規の利用者の更新を負けさせて Cookie だけを消すと、検知を消せてしまうため。同じブラウザのタブは Web Locks で直列化されるので、正規の利用者が6つ以上を同時に出すことはほぼない
  - この例外で受け入れるリスク：盗んだ人が正規の利用者と同じ瞬間に同じ未使用のトークンを送った場合に限り、検知が1回分遅れる。1世代前のトークンを正規の更新と同時に送った場合は、最初の判定が救済か再利用になるので、送る順によらず今までどおり失効させる
  - 同じブラウザの複数タブは、さらにWeb Locksでも直列化する
- 新しいトークンの期限は `min(今＋30日, sessions.expires_at)`。Cookieの `Max-Age` もこれに合わせる

### アクセストークン
- JWT（HS256）。有効期限は10分。クレーム：`iss`＝`kokohima`、`aud`＝`kokohima-api`、`sub`＝ユーザーID、`sid`＝セッションID、`iat`、`exp`。ヘッダーに `kid`
- 署名鍵はSecrets `JWT_SIGNING_KEYS`（`{"<kid>": "<base64urlの32バイト以上の鍵>"}` のJSON）。署名には `JWT_CURRENT_KID` の鍵を使い、検証は `kid` で鍵を選ぶ（鍵の切り替えのため）
- 応答の `expiresAt` はISO 8601のUTC

### 認証ミドルウェア（`requireAuth`）
- `Authorization: Bearer <JWT>` を検証する（`alg` はHS256のみ、`kid` が未知なら失敗、`iss`・`aud`・`exp` を検証、許容誤差30秒）
- 成功したら `c.var.viewer = { userId, sessionId }` を設定する。application層の関数は `viewerId` を引数で受け取る
- 失敗したら401 `unauthenticated`。理由（期限切れ・署名不正など）は応答で区別しない
- `requireActiveSession`：`requireAuth` に加えて、D1で `sessions.revoked_at IS NULL` かつ期限内であることを毎回確認する。認証の要る経路すべて（読み取りも書き込みも。どのメソッドでも。docs/specs/T-48-prelaunch-holes.md「振る舞い 4.」）で、`requireAuth` のあとに使う。E2E 専用の経路（`/__e2e__/*`）は対象にしない。退会した人のセッションは有効でない

### ログアウト
- `logout`：Originを検査し、Cookieのトークンが属するセッションを失効させ、そのセッションのプッシュの購読を消し（T-07）、Cookieを消して204（招待リンクと誘いのリンクの Cookie も消す。T-02・T-37）。Cookieがない・無効でも204（何度押しても同じ結果）
- `logout-all`：`requireActiveSession` とOriginを検査し、そのユーザーの全セッションを失効させ、その人のプッシュの購読をすべて消し（T-07）、未使用の招待リンク（T-02）と返事待ちの誘いのリンク（T-37 決めたこと15）を無効にし、Cookie（招待リンクと誘いのリンクの Cookie を含む）を消して204
- 失効後もアクセストークンは最長10分有効だが、認証の要る経路はすべて `requireActiveSession` を通すので、読み取りも書き込みも即座に401になる（T-48）

### フロントエンド（apps/web）
- アクセストークンはモジュール内の変数（メモリ）にだけ持つ。localStorage・sessionStorage・IndexedDB・Cookieには保存しない
- 起動時に `POST /api/v1/auth/refresh` を呼ぶ。成功すればログイン状態、401ならログアウト状態
- ネットワークエラーや5xxはログアウトとして扱わない。「確認中」の状態のまま静かな文言で再試行を促し、オンラインに戻ったとき（`online` イベント）に自動で再試行する
- APIクライアント（`apps/web/src/api/client.ts`）は、401を受けたら1回だけ更新して再送し、失敗したらログアウト状態にする（`data-fetching` スキル）
- 複数タブでの無駄な更新を減らすため、Web Locks API（`navigator.locks.request("kh-refresh", ...)`）で直列化する。ロックを取った後、他のタブが直前に更新していれば（`BroadcastChannel` で新しいトークンを受け取っていれば）それを使う。Web Locksがなく同時に更新が走っても、サーバー側の救済（更新の手順4）で、どちらの応答のCookieが残っても続けられる
- 他のタブへの知らせ（`BroadcastChannel`、名前 `kh-auth`）：更新したタブは新しいアクセストークンを、ログアウトしたタブはログアウトを知らせる。受け取ったタブはそれぞれ、そのトークンを使う・ログアウト状態になる。内容はメモリの間で渡すだけで、保存はしない
- プッシュの購読（T-07）：ログアウト・全端末ログアウトの前に、この端末の購読を `DELETE /api/v1/push/subscriptions` で消す（呼べなくても、サーバーがセッションの購読を消す）。ログイン中にアプリを開くたび、通知が許可済みなら、この端末の購読を `POST /api/v1/push/subscriptions` に送り直す（docs/specs/T-07-notification.md）
- ログアウトの失敗：`logout` は204、`logout-all` は204（または、すでに失効していて401）を受け取ったときだけログアウト状態にする。通信できない・5xxのときはログイン状態のまま「ログアウトできませんでした」を静かに表示する（Cookieやセッションが残っているのに、ログアウトしたと思わせない）。`logout-all` はAPIクライアントを通し、アクセストークンが切れていれば更新してから送る
- APIクライアントで、401の後の更新が通信エラー・5xxだったときも、ログアウトにはしない（失敗として返す）
- 画面（仮）：
- 最終的な見た目と画面のつながりは T-11（docs/specs/T-11-design.md）で置き換えた。下の記述は機能の決まりとして残し、置き場所が変わったものは注記する。
  - ログイン画面（`/login`）：「Googleでログイン」「Appleでログイン」のボタン（「Appleでログイン」はビルドのときの変数 `VITE_APPLE_LOGIN_ENABLED` が `"1"` のときだけ。本番のビルドでは出さない。T-12）（`/api/v1/auth/<provider>/start?returnTo=...` への画面遷移）。`error=login_failed` のときは静かな文言で「ログインできませんでした。もう一度お試しください」を表示する（赤を使わない）。ボタンの下に「続けると利用規約とプライバシー ポリシーに同意したことになります」（`/terms`・`/privacy` へのリンク）を出す（T-19。チェックボックスと同意の記録はない）
  - ログイン後の仮のホーム（`/`）：「ログイン中」の表示、「ログアウト」「すべての端末からログアウト」のボタン（T-03 で友達タブへ、T-11 で設定のアカウント `/settings/account` へ移した）
  - 未ログインで `/` を開いたら `/login` へ。最終的なデザインはデザインのタスクで差し替える

### 設定値（Workers）
| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `APP_ORIGIN` | vars | PWAのオリジン（ローカル・E2Eは `http://localhost:5173`） |
| `GOOGLE_CLIENT_ID`、`APPLE_CLIENT_ID`（Services ID）、`APPLE_TEAM_ID`、`APPLE_KEY_ID` | vars | 公開されてよい識別子 |
| `GOOGLE_CLIENT_SECRET`、`APPLE_PRIVATE_KEY`、`JWT_SIGNING_KEYS` | secret | `wrangler secret` でのみ設定。ローカルは `.dev.vars`（コミットしない） |
| `JWT_CURRENT_KID` | vars | 署名に使う鍵ID |
| `LINE_CHANNEL_ID`、`LINE_CHANNEL_SECRET` | secret | LINE ログイン（T-32）。両方があるときだけ LINE の経路が動く（docs/specs/T-32-line-login.md「8.」） |
| `APPLE_LOGIN_ENABLED` | vars | `"1"` のときだけ Apple の経路が動く。ほかの値は止める（start は `/login?error=login_failed` への303、callback は404。docs/specs/T-12-release.md）。prod は `"0"` |

- ローカルの `http://localhost` では、ChromeとFirefoxがSecure Cookieと `__Host-` を許可するため、本番と同じCookie設定のまま動かす。Safari（WebKit）は許可しないため、ローカルの確認とE2EはChromium（とFirefox）で行い、Safariは本番（staging は作らない。T-12）で人が確認する
- Appleはリダイレクト先に `localhost` や `http` を登録できない。Appleのログインはローカルでは確かめられないため、動かすときに本番に近い環境で人が手動で確認する（最初のリリースでは Apple を止め、staging も作らない。T-12）。Googleはローカルでも確認できる

### E2E用のテスト用ログイン
- `POST /__e2e__/login` を `apps/api/src/e2e/` に実装し、`src/e2e/entry.ts` からだけ読み込む（本番のエントリからの読み込みはESLintで禁止済み）
- `env.e2e` かつ `E2E_MODE=1` のときだけ有効。それ以外は404
- `user` で指定したキーのテスト用ユーザー（`provider=e2e`、`subject=<user>`）を、なければ作り、通常のログインと同じ処理（完了と同じセッション作成）で新しいセッションと更新用トークンCookieを発行する
- 認証状態はテストの間で使い回さない。更新用トークンはページを開くたびに交換され、同じトークンを別のテストが送ると再利用として系列ごと失効するため
  - Playwrightのfixture（`e2e/fixtures.ts`）で、テストごとに一意なキー（例：`a-<uuid>`）で `/__e2e__/login` を呼び、そのテスト専用のセッションで始める
  - 友達同士の流れでは、同じテストの中でA・B・Cの3人分を別々のブラウザコンテキストで作る
  - これに合わせて、実装PRで `e2e-testing` スキルの「認証」（setupプロジェクトで `storageState` を保存して使い回す方針）と、タスク票 `docs/tasks/T-01-auth.md` のスコープ（「setupプロジェクト、ユーザーA・B・Cの認証状態」）を書き換える（決定事項8）
- viteの中継に、環境変数 `E2E=1` で起動したときだけ `/__e2e__` を追加する（Cookieを `localhost:5173` で発行するため）。`playwright.config.ts` のwebServerは `E2E=1 pnpm --filter web dev` で起動するように変える
- wranglerの `env.e2e` はトップレベルの `vars` を引き継がないため、`APP_ORIGIN` などの設定値と、`JWT_SIGNING_KEYS` のE2E用の値を `env.e2e` 側にも置く
- E2E用の秘密情報（`JWT_SIGNING_KEYS` など）はコミットしない。`apps/api/scripts/write-e2e-dev-vars.mjs` が、`.dev.vars.e2e` がなければその場でランダムな鍵を生成して書き出す。Playwrightのwebserverの起動コマンドとCI（`e2e.yml`）はこれを先に実行する。Google／AppleのクライアントIDなどは、E2Eでは使わないダミー値を入れる
- 実装PRで、`.gitignore` を `.dev.vars*` に、`.claude/hooks/protect-files.sh` の対象を `*.dev.vars*` に広げる（本物の秘密情報を `.dev.vars.<env>` に入れたままコミットするのを防ぐ）
- CIで本番のビルド成果物に `__e2e__` が含まれないことを引き続き確認する。加えて、テスト用ログインの関数名（`e2eLogin`）が含まれないことも確認する

## 認可と秘匿
- 閲覧者IDの使い方：閲覧者は `requireAuth` が検証したJWTの `sub` からのみ得る。body・query・pathのユーザーIDは使わない。`GET /me` は閲覧者自身の行だけを `WHERE id = :viewerId` で取得する
- 他人のデータに届かないことの保証：このタスクで他人のデータを返すAPIはない。更新用トークンは、ハッシュの一致でしか自分のセッションに届かない。`logout-all` は閲覧者のセッションだけを `WHERE user_id = :viewerId` で失効させる
- 区別させない応答：
  - 401は理由（トークンなし、期限切れ、署名不正、セッション失効、再利用検知）を区別しない
  - コールバックの失敗は、理由にかかわらず同じ `error=login_failed`
  - `logout` はCookieの有無・有効性にかかわらず204
- 秘密情報：トークン、認可コード、IDトークン、メールアドレス、Cookieの値をログ・エラー応答に出さない。比較は定数時間比較

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 正常系：Googleで初回ログインするとユーザーと対応づけが作られ、2回目は同じユーザーになる（IDトークンはテスト用の鍵で署名し、トークンエンドポイントとJWKSは偽の実装に差し替える）
- [x] 正常系：Appleでも同様（クライアントシークレットのJWTの形も確認）
- [x] 拒否：`state` 不一致、`state` の再使用、期限切れの `state`、結びつけCookieの不一致・欠落
- [x] 拒否：IDトークンの署名不正、`alg` 違い、`iss` 違い、`aud` 違い、期限切れ、`nonce` 不一致
- [x] 失敗時に `error=login_failed` へリダイレクトし、完了コードもセッションも作られない
- [x] 完了：完了コードは1回だけ使え、60秒で失効する。Originなし・別のOriginは401
- [x] 完了：結びつけCookieがない・別のブラウザの値なら401（ログインCSRF）
- [x] `returnTo` の検証：外部URL、`//evil`、`/\evil`、`/\t/evil.com`、`/%0a/evil.com` に相当する制御文字入り、512字超、`/api/` や `/__e2e__/` で始まるものは `/` に置き換える
- [x] 更新：正常にローテーションし、古いトークンは使えない
- [x] 更新：2世代前のトークンが使われたら、その系列のすべてのトークンが使えなくなる
- [x] 更新：盗んだ側が先に更新し、正規の利用者（救済される）、盗んだ側の順に更新すると、盗んだ側の2回目で系列ごと失効する
- [x] 更新：期限切れの使用済みトークンは、救済も再利用の判定もせず401
- [x] 更新：使用済みにしてから24時間を過ぎた古いトークンは、次のトークンが未使用でも救済せず、再利用として系列ごと失効して401
- [x] 更新：使用済みのトークンが来ても、次のトークンが未使用なら新しいトークンを返す（応答が届かなかった場合・同時に2回使われた場合）。使用済みにしてから24時間以内なら救う
- [x] 更新：使用済みのトークンが来て、次のトークンも使用済みなら、系列ごと失効する
- [x] 更新：同じトークンで3つの更新が同時に来ても、セッションを失効させず3つとも新しいトークンを返す。2番目以降に交換されたトークンのCookieが残れば続けられる（issue #115）
- [x] 更新：同じトークンで4つ・5つの更新が同時に来ても、すべて新しいトークンを返し、セッションを失効させない
- [x] 更新：1世代前のトークン（次が未使用）を、今のトークンの更新と同時に送ると、送る順によらず系列ごと失効する
- [x] 更新：交換に負けたやり直しの再利用でも、最初の判定が rotate でない・提示されたトークンに印があるなら、再利用として失効させる（`decideRacedRefresh`）
- [x] 更新：交換に負けたやり直しで、たどった先に未使用のトークンがない・上限を超えた・期限切れなら、失効させずに401。同時の更新が終わった後に最初のトークンが来たら、従来どおり系列ごと失効する
- [x] 更新：Originなし・別のOriginは401
- [x] 更新：トークンの期限切れ、セッションの絶対期限切れは401
- [x] D1の `refresh_tokens` に生の値が保存されていない（ハッシュのみ）
- [x] Cookieの属性（HttpOnly、Secure、SameSite、Path、`__Host-`）
- [x] `logout`：そのセッションだけが失効する。Cookieがなくても204
- [x] `logout-all`：全セッションが失効し、どの更新用トークンも使えない。失効後の `logout-all` は401（`requireActiveSession`）
- [x] `requireAuth`：期限切れ・署名不正・未知の `kid`・`alg=none` を拒否し、応答は同じ
- [x] 他人のIDでは取得・更新できない：`GET /me` はBearerの本人だけを返し、queryやbodyのIDは無視される。ユーザーAの `logout-all` でユーザーBのセッションは失効しない
- [x] `SessionStarted` が `outbox` に書かれる。ペイロードにメールアドレスやトークンを含まない
- [x] 掃除：失効・期限切れから30日を過ぎたセッションと更新用トークンを消す。利用者の最初のセッションは残し、掃除の後も新しいセッションは「前のセッションがある」と判定される
- [x] E2E用：`E2E_MODE` が `1` 以外なら `/__e2e__/login` は404
- [x] フロント：起動時の更新や、401の後の更新がネットワークエラー・5xxのときはログアウト状態にしない
- [x] フロント：ログアウト・全端末ログアウトが通信できなければ、ログイン中のまま再試行を促す。全端末ログアウトはアクセストークンが切れていれば更新してから送る
- [x] Appleの `email_verified` が文字列 `"true"` でも確認済みとして扱い、`false` なら保存しない
- [x] `SessionStarted` の `deviceSummary` がUser-Agentの全文を含まない
- [x] フロント：アクセストークンをlocalStorage・sessionStorageに保存しない。401で1回だけ更新して再送し、2回目の401でログアウト状態になる

### E2Eテスト（対象にする利用者の流れ）
- [x] ログイン済み（テストごとのユーザー）でアプリを開くとホーム（みんな）が表示され、再読み込みしても続く（T-03 でホームを「みんな」にした）
- [x] ログアウトするとログイン画面になり、再読み込みしてもログアウトのまま
- [x] ログイン中、localStorage・sessionStorageにアクセストークンがない
- [x] 未ログインで `/` を開くとログイン画面になる
- 本物のGoogle／Appleでのログインは対象外（`e2e-testing` スキル）。人が手動で確認する

## スコープ外
- アカウント連携（GoogleとAppleの統合。MVPの対象外。要求定義書 F-01、#45）。退会は T-16（設定のアカウントの画面、ログインし直すと新しい利用者になること、ログイン・セッションの作成で退会した人を扱わないこと）
- 新端末ログインのメール通知（今回は `SessionStarted` を `outbox` に書くだけ）
- 初回設定（表示名とアイコン）。今回は `displayName`・`avatarUrl` がnullのまま
- 監査ログ（ログインの30日保持）。監査ログの仕組みとまとめて別タスクにする（決定事項6）→ T-63（docs/specs/T-63-audit-log.md）で、ログイン・ログアウト・全端末ログアウト・再利用の失効を記録する
- レート制限：ログインの開始は T-10 で IP ごとの上限を付ける（超えたら `/login?error=login_failed`）。コールバック・`complete`・`refresh` は1回限りの値を消費するので付けない。WAF のレート制限はエッジのセキュリティのタスクで行う（決定事項7）
- 期限切れデータの掃除のうち、ログインの記録とセッション以外（ほかの表の保持期間は issue #38）
- 最終的な画面デザイン

## 決定事項（仕様書PRのレビューで合意）
1. PWAとAPIは同じオリジンで配信する（Cookieを `SameSite=Strict`、`__Host-` にでき、CORSが不要になる）
2. 更新用トークンの有効期限は、1本30日（使わなければ失効）、系列90日（再ログインが必要）
3. アクセストークンの有効期限は10分
4. メールアドレスは `users.email` に平文で保存する（通知の送信先に必要。NF-04の暗号化はカレンダーの認証情報が対象）
5. 更新の応答が届かなかった場合は、次のトークンが未使用なら、使用済みにしてから24時間以内に限って救済する（更新の手順4。2026-11-14に、時間の制限なしから変更。issue #57）。救済で使用済みにしたトークンには印を残し、提示されたら再利用として系列ごと失効させる（交互に更新されても検知するため）。複数タブはクライアント側のWeb Locksで直列化する
6. 監査ログ（ログインの記録）は、監査ログの仕組みと一緒に別タスクで行う（T-63。docs/specs/T-63-audit-log.md）
7. ログイン・更新のレート制限は、インフラ（WAF・レート制限）のタスクで行う。アプリの中の上限は T-10 で、ログインの開始にだけ付ける
8. E2Eの認証状態はテストごとに作る。実装PRで、タスク票と `e2e-testing` スキルを合わせて直す
9. Sign in with AppleのPKCE：実装の最初に確認したが、Appleの公式の資料（Sign in with Apple REST API）に `code_challenge`・`code_verifier` の記載がなく、対応を確認できなかった。そのため、AppleではPKCEを送らず、`state`・`nonce`・結びつけCookieとクライアントシークレット（機密クライアント）で守る。Googleは従来どおりPKCE（S256）を使う。Appleが公式に対応を明記したら、`apps/api/src/identity/infra/oidc.ts` の `usePkce` を有効にする

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-10-07 | 初版 | T-01の仕様書PR |
| 2026-10-07 | 完了コードを経由する流れ、ログインCSRF対策、`returnTo` の検証の強化、D1の条件付き処理の順序、E2Eの認証状態をテストごとに作る方針を追加 | 仕様レビューの指摘 |
| 2026-10-07 | レビューの指摘を反映：Appleのメール確認、`SessionStarted` の端末の要約、`outbox` の置き場所、規約からの例外、ローカルとSafari・Appleの確認方法、起動時の更新の失敗の扱い、E2Eの秘密情報の用意、`returnTo` のループ防止 | 仕様書PRのレビュー |
| 2026-10-07 | 確認事項を決定事項にし、状態を合意済みにした。更新の応答が届かなかった場合の救済（次のトークンが未使用なら新しいトークンを返す）を追加 | 仕様書PRのレビュー（指摘1・3） |
| 2026-10-07 | 状態を実装済みにした。AppleではPKCEを送らないことにした（公式の資料で対応を確認できなかったため）。`returnTo` の予約済みパスの拒否を `/__` の前方一致にした。E2E用の秘密情報を作るスクリプトを `.mjs` にした。E2Eの起動時にローカルのD1へマイグレーションを適用する | 実装PR |
| 2026-10-07 | 救済で使用済みにしたトークンに印（`rescued_at`）を残し、提示されたら再利用とする（盗んだ側と正規の利用者が交互に更新すると救済が続き、再利用を検知できなかったため）。期限切れの使用済みトークンは先に拒否する。交換の書き込み順、他のタブへの知らせ、ログアウトの失敗の扱い、`GET /me` の404を明記 | 実装PRのレビュー（セキュリティ・仕様） |
| 2026-10-07 | 交換に負けたやり直しでの救済には印を付けない（同時の更新で、勝った側のCookieが残ると次の更新でログアウトになっていた）。交換の条件にセッションが失効していないことを加えた | 実装PRのレビュー（pryusei/kokohima-app#8） |
| 2026-11-14 | 救済を、使用済みにしてから24時間以内に限った（後から1世代前のトークンを手に入れた人が最長30日ログインを乗っ取れたため）。決定事項5を変更 | セキュリティの点検（issue #57） |
| 2026-11-15 | ログアウト・全端末ログアウト・再利用の検知で、プッシュの購読を消す。フロントは、ログアウトの前にこの端末の購読を解除し、ログイン中にアプリを開くたび購読を送り直す | T-07 の実装PR（docs/specs/T-07-notification.md） |
| 2026-11-17 | ログインの開始のレート制限を T-10 で付けることにした（コールバック・complete・refresh には付けない） | T-10 の仕様書PR（docs/specs/T-10-idempotency-cache-ratelimit.md） |
| 2026-11-21 | テスト計画のチェックを付けた（すべての項目に対応する単体テスト・E2Eがあることを確かめた）。E2E の1つめの流れの表示を、今のホーム（みんな）に合わせた | 全体の点検（pryusei/kokohima-app#50） |
| 2026-11-21 | 失効・期限切れから30日を過ぎた `sessions`・`refresh_tokens` の掃除を実装した（利用者ごとに最初のセッションを残す） | セキュリティの点検（pryusei/kokohima-app#54） |
| 2026-11-21 | 画面の最終デザイン（T-11）に合わせ、画面の節に注記を足し、置き場所が変わった画面（お知らせ・設定・ログアウト・プリセット・招待リンクの発行など）を直した | T-11 実装PR |
| 2026-11-23 | ログインでセッションを作る batch で休眠中のカレンダーの連携を戻すこと、休眠の判定に `last_used_at` を使うことを足した | T-17 実装PR（docs/specs/T-17-retention.md） |
| 2026-11-23 | ログイン画面に、利用規約とプライバシー ポリシーへの同意の1行を足した | T-19 実装PR（docs/specs/T-19-privacy-terms.md） |
| 2026-11-23 | 交換に負けたやり直しで再利用と判定したときは失効させず、`replaced_by` をたどった先の未使用のトークンを印なしで救済する（`decideRacedRefresh`。3つ以上の更新が同時に来ると、正規の利用者のセッションが失効していたため）。この扱いは最初の判定が未使用（rotate）で、提示されたトークンに印がないときだけにした（1世代前のトークンを正規の更新とぶつけて検知を避けられないように）。やり直しを最大4回にした。残る制限（最初の応答のCookieだけが残った場合、到着がずれた場合）を明記。6つ以上が同時に来た（たどる上限を超えた・やり直しを使い切った）ときは、盗まれた今のトークンで検知を消せないよう、再利用として失効させる | pryusei/kokohima-app#115 |
| 2026-11-24 | LINE ログインの経路・`provider` の値・設定値を足した（詳しくは T-32） | T-32 実装PR（docs/specs/T-32-line-login.md） |
| 2026-11-29 | `requireActiveSession` を認証の要る経路すべて（読み取りも）に通すことにし、`requireActiveSessionForWrites` を消した | T-48 実装PR（docs/specs/T-48-prelaunch-holes.md） |
| 2026-11-29 | `logout`・`logout-all` で誘いのリンクの Cookie も消し、`logout-all` で返事待ちの誘いのリンクを止めることを足した | T-37 実装PR（docs/specs/T-37-invite-from-invitation.md） |
| 2026-12-05 | `GET /me` の応答に `receivesEmail`（メールアドレスを持っているか）を足した | T-103 実装PR（docs/specs/T-103-notify-reach-notice.md） |
