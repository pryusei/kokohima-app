# T-06 仕様書：カレンダー連携（Google）と .ics

- 状態：実装済み
- タスク票：docs/tasks/T-06-calendar.md
- 関係する要件：F-02、F-03、F-06、F-13、NF-02、NF-03、NF-04、NF-06、要求定義書「状態遷移とビジネスルール」「セキュリティ設計（カレンダーの認証情報、残りの論点のGoogleのスコープ）」

## 概要
Googleカレンダーとの連携を、ログインとは別の許可として作る。Googleから読むのは空き／埋まりだけで、書き込むのはアプリが作った「ここ暇」カレンダーの予定だけ。
- 候補：連携した人には、カレンダーの空きから時間帯プリセットの候補を出し、ワンタップでここ暇にできるようにする。
- 自動取り消し：定期的に埋まりを確かめる。連携後に新しく入った実予定と重なるここ暇は自動で取り消し、その枠への未返答の誘いは「今回は難しい」にする（受信者のここ暇を取り消しの時点からずっと見られた送信者の誘いだけ。決定事項15）。
- 書き込み：成立した予定は、連携している参加者のGoogleカレンダーに書き込む。キャンセルされたときと抜けたときは消す。
  - （T-59 で変わった：自動の書き込みはやめた。本人が予定の画面の「カレンダーに追加」で、Google の追加画面か .ics で入れる。前に書いた予定の、キャンセル・抜けたときの削除だけを続ける。docs/specs/T-59-choose-calendar-add.md「振る舞い 4.」）
- .ics：連携の有無にかかわらず、参加者は .ics でも予定を追加できる。

外部とのやり取りは outbox → Queues → consumer の非同期で行う。例外は、候補の表示（読むだけ）と、連携・解除の処理（トークンの交換・失効）。

## 前提

### コンテキストの分担
- このタスクのコンテキストは `calendar`（`apps/api/src/calendar/{domain,application,infra}`）。腐敗防止層として、Googleの形式を domain に持ち込まず、「この時間が埋まっている」「この予定を書き込む・消す」に変換する。
- プロバイダは共通のインターフェース `CalendarProvider` の実装として、`calendar/infra/google/` に置く。
  - インターフェースの中身：埋まりの取得、カレンダーの作成・確認、予定の書き込み・削除、失効。
  - Apple CalDAV は T-09 で `calendar/infra/caldav/` に足す（NF-06。NF-10 の技術検証を先に行う。T-09 のタスク票は実装PRで足す）。
- ほかのコンテキストの domain は import しない（T-04 と同じ）。
  - calendar/domain が持つのは、埋まりの区間の計算（新しく入った埋まりの判定）、プロバイダの共通インターフェース（`CalendarProvider`）、.ics の組み立て。どれも純粋な TypeScript。
  - プリセットの枠の作成・重なり・くり返しの展開は availability が持つ。calendar の application から、availability の application の関数を呼ぶ。
- ここ暇（`availabilities`・`recurrence_rules`・`recurrence_exceptions`・`presets`）は `availability` のもの。
  - 自動取り消しの書き込み文は、availability の infra の関数で作る。この関数は、条件（guard）を受け取って `D1PreparedStatement[]` を返す。
  - calendar は、その文を自分の batch に入れる（「定期の確認と自動取り消し」）。
- 未返答の誘いを「今回は難しい」にするのは invitation。`AvailabilityCancelledByCalendar` を outbox から受け取って行う。
  - 送信者が受信者のここ暇を見られるかは、availability の application に新しく足す `viewersWhoCanSee(ownerId, viewerIds, since)` で確かめる（決定事項15）。invitation は `friendships`・`sharing_policies` を直接読まない（T-02 の「前提」）。

### 外部とのつなぎ方
- Google の OAuth クライアントはログイン（T-01）と同じものを使い、許可（同意画面）はログインと分ける（F-01）。
- 外部呼び出しは `AppDeps.fetch` を通す。Google の各エンドポイントの URL も `AppDeps`（`google.endpoints`）に置き、テストとE2Eで差し替える。
- 外部呼び出しのタイムアウトは5秒。

### 他タスクとの関係
- 通知は T-07。この仕様書では、通知のもとになるイベントを outbox に書くだけ。
  - T-07 で通知するもの：自動取り消しの本人への通知、連携が切れたことの通知。
- 実装PRで、次の文書を直す。
  - 要求定義書
    - ドメインイベントの表に `CalendarConnected`・`CalendarReauthRequired` を足す。
    - `CalendarBusyDetected` は outbox に書かず、calendar から availability の関数を呼ぶことにする。
    - アーキテクチャの図から、Googleの変更通知（`G -- 変更通知 --> A`）を外す。
    - F-02・F-13 の Apple は T-09 で扱うと書く。
    - セキュリティ設計の残りの論点「Googleの具体的なスコープの確定」を閉じる。
  - calendar-integration スキル：Webhook の行を「使わない（定期の確認）」に直す。
  - invitation-domain スキル。
- 退会（T-16）：後始末の段で「ここ暇」カレンダーを消し（`calendar_id` を持つ連携だけ。T-59 からの連携にはない）→ 更新用トークンを revoke し（すべての連携）→ 連携の行を消す。復号の失敗（知らない `kid`）と一時的な失敗（`ProviderUnavailable`）では投げて行を残し、やり直しても変わらない失敗（`invalid_grant`・404・410・上限によらない403・revoke の400）だけ続けて行を消す。退会から72時間を過ぎたら、revoke まで試してから諦めて行を消す（T-16 決定事項12。pryusei/kokohima-app#113）。そのため provider の revoke は投げずに結果（`"ok"`＝失効した・もう失効していた400／`"unavailable"`＝5xx・429・タイムアウト・届かない）を返す。`deleteCalendar` は `deleteEvent` と同じ判定で、上限によらない403 も成功として扱う（投げない。もうない404・410と同じ）。解除の revoke は今のとおり結果を見ない。定期の確認（割り当て・権利・記録）、失効の検知、候補、前に書いた予定の削除は、退会した人の連携を扱わない。連携の保存（callback）は退会した人には書かない。

## 用語
| 画面 | コード | 備考 |
| --- | --- | --- |
| カレンダー連携 | CalendarConnection | 1人につきプロバイダごとに1つ |
| カレンダーの空き | FreeSlot（候補） | 時間帯プリセットの枠のうち、埋まりと重ならないもの |
| 埋まり | Busy | 予定の中身を持たない時刻の範囲 |
| 自動取り消し | AvailabilityCancelledByCalendar | 本人には T-07 で通知する。誘いの相手には理由を伝えない |
| 「ここ暇」カレンダー | （Googleのセカンダリカレンダー） | アプリが作り、成立した予定だけを書く |

## Googleのスコープ（決定事項1）
- （T-59 で変わった：求めるのは `calendar.freebusy` だけ。`calendar.app.created` が付いて返っても失敗にしない。前に許可した人のトークンは、前に書いた予定の削除と退会のときのカレンダーの削除だけに使う。docs/specs/T-59-choose-calendar-add.md「5.」）
- 使うスコープは次の2つ。
  - `https://www.googleapis.com/auth/calendar.freebusy`：空き／埋まりの取得（freeBusy.query）だけができる。予定の一覧・中身は読めない。
  - `https://www.googleapis.com/auth/calendar.app.created`：アプリが作ったセカンダリカレンダーの作成と、その中の予定の管理だけができる。利用者のほかのカレンダーには書けない。
- 同意画面でどちらかが外されたら、連携は失敗にする。受け取ったトークンは失効させ、保存しない。
- 埋まりは `primary`（メインのカレンダー）だけで確かめる（決定事項2）。
  - カレンダーの一覧を読むスコープを取らないため。
  - 「ここ暇」カレンダーは確かめる対象に入らない。T-59 で自動の書き込みをやめたので、成立した予定を本人が `primary` に入れると、次の確認で重なるここ暇が取り消されうる（受け入れる。#39。docs/specs/T-59-choose-calendar-add.md「前提」）。
- 実装PRで、Googleの公式ドキュメント（developers.google.com）で次のことを確かめた。
  - スコープ：`calendar.freebusy` は「カレンダーの空きを見る」、`calendar.app.created` は「セカンダリカレンダーを作り、その中の予定を見る・作る・変える・消す」。仕様どおり
  - freeBusy.query：応答の `calendars.<id>.errors`（`notFound`・`internalError` など）があるとき、そのカレンダーの `busy` は使えない。範囲の上限は書かれていないので、範囲が長すぎて400になったときも一時的な失敗（`unavailable`・再試行）として扱う
  - 予定ID：base32hex（a〜v と 0〜9）の5〜1024文字。`kh` ＋ UUID の16進は収まる
  - revoke：「プロジェクトに与えた許可全体を失効させ、そのプロジェクトのすべてのクライアントに出したアクセストークン・更新用トークンを使えなくする」。決定事項13（使っている連携があるときは失効させない）の前提どおり

## API
`api-conventions` スキルに従う。例外は「例外」の欄に書く。スキーマは `packages/shared/src/schemas/calendar.ts` に置く。

| メソッド | パス | 認証 | 入力 | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/calendar/google/authorizations` | Bearer（`requireActiveSession`） | 本文（任意）：`calendarAuthorizationRequestSchema` `{ meetupId?: uuid }`（戻り先。T-57） | 200：`{ authorizeUrl }`、結びつけCookie | 400 `validation_failed`、401、429 `rate_limited` |
| GET | `/api/v1/calendar/google/callback` | なし（state と結びつけCookie） | query：`code`、`state`（または `error`） | 303：戻り先（`/meetups/<meetupId>` か `/settings/calendar`。T-57「戻り先」）に `?calendar=connected` か `?calendar=failed` | （常に303） |
| GET | `/api/v1/calendar/connections` | Bearer | なし | 200：`calendarConnectionsSchema` | 401 |
| DELETE | `/api/v1/calendar/connections/google` | Bearer（`requireActiveSession`） | なし | 204 | 401、404（連携していない） |
| GET | `/api/v1/calendar/free-slots` | Bearer | query：`from`、`to`（ISO 8601。最長14日） | 200：`freeSlotsSchema` | 400、401、429 `rate_limited`（T-10） |
| POST | `/api/v1/meetups/{id}/ics-links` | Bearer | なし | 200：`{ url, expiresAt }` | 401、404（参加者でない・抜けた）、429 `rate_limited`（直近5分で20本まで。T-10） |
| GET | `/api/v1/ics/{token}` | なし（URL のトークン） | なし | 200：`text/calendar; charset=utf-8` | 404（トークンがない・期限切れ・参加者でなくなった）、429（本文なし。T-10） |

### 入力
- 連携の開始・解除・.ics のリンクの発行は本文なし（本文があっても読まない）。
- `from`・`to` は T-03 の範囲と同じ規則：ISO 8601 UTC、`from < to`、`1970-01-01T00:00:00Z` 以上 `9999-01-01T00:00:00Z` 以下、最長14日。過去の部分には候補を作らない。

### 出力
- `calendarConnectionsSchema`：`{ google: { status, connectedAt } }`
  - `status` は次のどれか。
    - `connected`：使える。
    - `needs_reauth`：Google側で失効した。もう一度連携が必要。
    - `none`：連携していない。
  - DB の `status` との対応：`active` は `connected`、`needs_reauth` は `needs_reauth`、`disconnected` と行がない場合は `none`。
  - `connectedAt`：連携した日時。`none` のときは `null`。
  - Googleのアカウントのメールアドレスや名前は、返さないし保存もしない（決定事項3）。
- `freeSlotsSchema`：`{ status, items, nextCursor: null }`
  - `status` は次のどれか。`ok` 以外のとき、`items` は空。
    - `ok`
    - `none`：連携していない。
    - `needs_reauth`
    - `unavailable`：Googleが失敗・タイムアウトした。
  - `items`：`{ date, preset, startsAt, endsAt }` の配列。開始日時の古い順。
    - `date`：閲覧者のタイムゾーンでの日付。
    - `preset`：`day`・`evening`・`night` のどれか。
  - ワンタップの作成は、T-03 の `POST /api/v1/availabilities` に `{ date, preset }` を送って行う。新しい作成のAPIは作らない。
- `ics-links` の `url`：`<APIのオリジン>/api/v1/ics/<token>`。
  - token は32バイトのランダム値。保存するのはハッシュだけ。
  - 期限は5分。期限内なら何度でも使える（カレンダーのアプリが2回読むことがあるため）。
- `.ics`：RFC 5545 の `VCALENDAR` に `VEVENT` を1つ入れる（中身は「振る舞い」の .ics）。
  - ヘッダー：`Content-Disposition: attachment; filename="kokohima-<meetupId>.ics"`、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`。

### 例外
- **連携の開始を `POST` にする**：`GET` の画面遷移にしない。アクセストークンはメモリだけにあり、画面遷移では Bearer を送れないため。フロントは、受け取った `authorizeUrl` へ画面遷移する。
  - 作るリソースを1件で取得するAPIはないので、`Location` を付けずに200で返す。
- **コールバックは Bearer なしの `GET`**：Googleからのリダイレクトで届くため。閲覧者は `state` に結びつけた利用者で、結びつけCookieで同じブラウザかを確かめる（T-01 と同じ）。
- **.ics を、一時的な URL を発行する2段階にする**（決定事項10）。iOS のホーム画面の PWA では、`fetch` で作った Blob のダウンロードからカレンダーへの追加に進めないことがあるため。
  - 発行した URL を画面遷移で開けば、OS がカレンダーへの追加を出す。
  - トークンの期限は5分。参加者かどうかは、使うたびに確かめ直す。
- **候補の表示は、APIハンドラからGoogleを直接呼ぶ**（決定事項11）。
  - CLAUDE.md の「外部連携はoutbox経由」が対象にするのは、書き込みと通知。候補の表示は、閲覧者がその場で見る読み取りなので外れる。
  - 失敗しても5xxにしない。200の `status: unavailable` で返し、ここ暇の画面を止めない。
- **連携のトークンの交換・失効と、解除の失効も、APIハンドラから直接呼ぶ**（決定事項11）。
  - トークンをすぐに保存・削除するためで、outbox に暗号化したトークンを残さない。
  - 失効が失敗しても、保存したトークンは必ず消して204を返す（Google側の失効は試みるだけ）。
- **連携の開始の上限**：1人につき10分に10回。超えたら429 `rate_limited`（`Retry-After`）を返す。
  - KV がまだないので、`calendar_oauth_states` の行の数で数える（「連携の開始」）。
- **`.ics` の形式**：JSON でなく `text/calendar` を返す。エラーは他と同じ problem+json。
- **`AvailabilityCancelledByCalendar` の payload に時刻を入れる**（決定事項12）。T-04・T-05 の「payload は ID と `occurredAt` だけ」の例外。
  - 理由：手動の枠は行を消すので、invitation が重なりを判定するには時刻が要る。
  - 行動の情報が outbox に残るので、処理済みの行の掃除（別タスクの Cron の掃除）で消す。
  - Queue のメッセージには payload を載せず、outbox の行の ID と型だけを送る。consumer は ID で outbox の行を読み、その payload で処理する。行がない（掃除や退会で消えた）ときは、お知らせも「今回は難しい」もしない（docs/specs/T-48-prelaunch-holes.md「振る舞い 5.」。問い合わせ T-24 と同じ形）。
- **.ics のトークンを URL のパスに入れる**（決定事項14）。`observability` が有効なので、リクエストの URL（パスを含む）が Workers のログに残り、CLAUDE.md の「ログにトークンを出さない」の例外になる。
  - T-01 の完了コード・T-02 の招待リンクのようにフラグメントや本文に入れる方法は、OS に画面遷移で開かせる必要があるので使えない。
  - 期限は5分で、使うたびに参加者かどうかを確かめ直す。漏れても、5分を過ぎれば使えず、参加者でなくなった人には返さない。
  - アプリのログ（`console.log` など）には、トークンもパスも出さない。
  - 実装PRで確かめた結果：wrangler の `observability` で `logs.invocation_logs: false`（URL を含む呼び出しのログを出さない）にした。（`redact_query_string` は今の wrangler の設定の検証で知らない項目と警告されたので使わない）。これで、Workers のログに .ics のトークンもコールバックの `code` も残らない。アプリのログ（`console.log`）は `requestId` と種類だけを出す
- **`Idempotency-Key` は受け付けない**：T-10 で対象外にした。連携の開始は何度やり直しても害がなく、解除は2回目が404になるだけ。

## データ
マイグレーション `apps/api/migrations/0006_calendar.sql`。日時はUnixミリ秒で持つ。

### `calendar_connections`
- `user_id`（→ users、ON DELETE CASCADE）と `provider`（`google`）。主キーは `(user_id, provider)`。
- `status`：`active`・`needs_reauth`・`disconnected` のどれか。
- `refresh_token_enc`：暗号化した更新用トークン（「トークンの暗号化」）。`active` 以外のときは NULL。
- `calendar_id`：「ここ暇」カレンダーのID。まだ作っていなければ NULL。
  - 解除・連携し直しでも消さない（「連携の状態と解除」）。
- `connected_at`、`updated_at`。
- 埋まりの記録：予定の中身は持たない。まだ確かめていなければ NULL。
  - `busy_snapshot`：前回確かめた埋まり。`[[開始, 終了], ...]` の JSON。
  - `snapshot_from`・`snapshot_to`：その範囲。
- 確認の管理：
  - `last_synced_at`：前回の確認の日時。
  - `sync_id`：確認ごとのランダムな値。
  - `sync_lease_until`：同じ人の確認を同時に2つ走らせないための期限。
  - `large_change_held`：取り消しが20を超えて保留にしたら1（「定期の確認と自動取り消し」の手順6）。既定は0。
  - `dormant_since`：休眠にした時刻（NULL なら休眠でない）。T-17 で足した（「休眠中の連携」）。
- インデックス：`(status, dormant_since, last_synced_at)`（T-17 で `(status, last_synced_at)` から作り直した。休眠中の行は割り当ての範囲の外）。
- 行は解除しても `disconnected` で残り、退会のときに消す（T-16）。保持期間の一覧は docs/specs/T-17-retention.md「1.」。

### `calendar_oauth_states`
- `state_hash`（主キー）、`binding_hash`、`user_id`（→ users、CASCADE）、`provider`、`code_verifier`。
- `expires_at`（10分）、`used_at`（コールバックで使った日時）、`created_at`。
- `return_meetup_id`（NULL 可。外部キーなし）：連携の開始で受け取った予定の ID。コールバックの戻り先 `/meetups/<id>` だけに使う（T-57。マイグレーション 0021）。
- インデックス：`(user_id, created_at)`（開始の回数の上限に使う）、`(created_at)`（掃除に使う）。

### `ics_tokens`
- `token_hash`（主キー）、`user_id`（→ users、CASCADE）、`meetup_id`（→ meetups、CASCADE）、`expires_at`（5分）、`created_at`。
- インデックス：`(created_at)`、`(user_id, created_at)`（発行数の上限のため。T-10 で足す）、`(expires_at)`（期限切れの掃除のため。T-12 で足す）、`(meetup_id)`（誘い・募集の掃除で予定を消すときの CASCADE の子の検索。T-17 で足す）。

### 既存の表とトークン
- `outbox` は列を足さない。`processed_at` は「Queue に渡し終えた日時」として使う（「outbox を Queues に流す」）。型で絞って古い順に読むため、インデックス `(type, processed_at, created_at)` を足す。
- アクセストークンは保存しない。使うたびに更新用トークンで取る。

### トークンの暗号化（NF-04）
- 方式：AES-256-GCM（WebCrypto）。
  - 鍵は secret `CALENDAR_TOKEN_KEYS` に置く（`{ "<kid>": "<32バイトのbase64>" }` の JSON）。
  - 暗号化に使う鍵IDは vars `CALENDAR_TOKEN_CURRENT_KID`。
- 保存の形：`v1.<kid>.<iv（12バイト、base64url）>.<暗号文（base64url）>`。
  - 復号は行の `kid` の鍵で行う。そのため、鍵を切り替えても古い行を読める。
  - 知らない `kid` の行は、一時的な失敗として扱う。設定の誤りで利用者の連携を壊さないため、`needs_reauth` にはしない。ログには `kid` だけを出す。
- 追加の認証データ（AAD）に `calendar:<provider>:<user_id>` を入れる。別の人の行に写した暗号文は復号できない。
- 実装は `apps/api/src/shared/crypto.ts` に `encryptSecret`・`decryptSecret` を足す。暗号は自作せず、WebCrypto だけを使う。

## 振る舞い

### 連携の開始
1. 上限を確かめながら、`calendar_oauth_states` に行を足す。
   - 書き方：`INSERT ... SELECT ... WHERE (閲覧者の直近10分の行の数) < 10`。使った行も数える。
   - 0行なら429。`Retry-After` は、いちばん古い行が10分を過ぎるまでの秒数。
   - 行に入れるもの：`state` と `binding` のハッシュ、`code_verifier`、閲覧者の `user_id`、本文の `meetupId`（あれば。`return_meetup_id`。T-57）。
   - 本文が `calendarAuthorizationRequestSchema` に合わなければ、行を足さずに400 `validation_failed`。`meetupId` の予定に参加しているかは確かめない（T-57 決めたこと4）。
   - `state`・`binding`・PKCE の `code_verifier` は、それぞれ32バイトのランダム値。
2. 結びつけCookie `__Host-kh_cal=<binding>` を設定する。
   - 属性：HttpOnly、Secure、SameSite=Lax、Path=/、Max-Age=600。
   - T-01 の `__Host-kh_oauth` とは別の名前にする。ログインと同時に進めても壊さないため。
3. `authorizeUrl` を返す。パラメータは次のとおり。
   - `scope`：上の2つ。
   - `access_type=offline`。
   - `prompt=consent`：毎回、更新用トークンを受け取るため。
   - `code_challenge_method=S256`、`state`。
   - `redirect_uri`：`/api/v1/calendar/google/callback`。
   - `include_granted_scopes` は付けない。ログインの許可と混ぜないため。

### コールバック
1. `state` のハッシュで行を取り出す。
   - 書き方：`UPDATE calendar_oauth_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING ...`。同じ `state` は2回使えない。
   - 行がない・期限切れのときは失敗。
2. 結びつけCookieのハッシュを `binding_hash` と定数時間比較する。一致しなければ失敗。
   - これで、攻撃者が始めた連携を被害者のブラウザで完了させ、被害者の埋まりを攻撃者のアカウントにつなぐことを防ぐ。
   - 結果にかかわらず、結びつけCookieは消す。
3. `error` があれば（同意画面で断った）失敗。
4. 認可コードを、`code_verifier` とクライアントの認証情報でトークンエンドポイントに送る。
   - 応答の `scope` に2つのスコープがそろっていなければ失敗。受け取ったトークンの扱いは、この人の連携の状態で分ける（決定事項13）。
     - `active`：失効させずに捨てる。revoke が同じクライアントの許可全体を失効させると、今使っている連携まで `needs_reauth` になるため。
     - 行がない・`disconnected`・`needs_reauth`：失効させる。
     - revoke の範囲は、実装の最初に公式で確かめるときに、この場合もあわせて確かめる。
5. `calendar_connections` に書く。
   - 書き方：`INSERT ... ON CONFLICT DO UPDATE` で、更新用トークンを暗号化して書き、`status = 'active'` にする。
   - 埋まりの記録（`busy_snapshot`・`snapshot_from`・`snapshot_to`・`last_synced_at`）は NULL に戻す。
   - 休眠の印（`dormant_since`）も NULL に戻す（解除・Google 側の失効のあとに、休眠の印が残らないように。T-17）。
   - `calendar_id` は残す。
   - 前の行の更新用トークンは失効させない（決定事項13）。同じクライアントの許可全体が失効し、新しいトークンまで使えなくなるおそれがあるため。前のトークンは上書きして捨てる。
   - 同じ batch で、outbox に `CalendarConnected`（`{ userId, provider, occurredAt }`）を書く。
6. 成功したら戻り先に `?calendar=connected` を付けて303。失敗はすべて `?calendar=failed` へ303で、理由は区別しない。
   - 戻り先は、行の `return_meetup_id` があれば `/meetups/<id>`、なければ `/settings/calendar`（T-57「戻り先」）。行を取り出す前の失敗（`state` がない・行がない・期限切れ・使用済み）は `/settings/calendar`。
   - 行を取り出したあとの想定外の例外も、行の戻り先へ `?calendar=failed`（`completeConnect` の中で受ける）。
- ログには失敗の種類だけを出す。コード・トークン・Googleの応答の本文は出さない。

### 連携の状態と解除
- 状態は、閲覧者の `calendar_connections` の行だけから作る。
- 解除では、閲覧者の `active` か `needs_reauth` の行を `disconnected` にする。
  - 書き方：`UPDATE ... SET status = 'disconnected', refresh_token_enc = NULL, busy_snapshot = NULL, ... WHERE user_id = ? AND status != 'disconnected' RETURNING refresh_token_enc`。
  - 更新用トークンが返ってきたら、復号してGoogleの revoke に送る（タイムアウト5秒、再試行なし）。
  - 0行なら404。
- 解除しても、「ここ暇」カレンダーと、すでに書いた予定はGoogleから消さない（決定事項4）。利用者のカレンダーなので、こちらからは消さない。
  - 解除の後に予定がキャンセルされても、消せない。もう一度連携すれば、`CalendarConnected` でそろえ直す（「書き込み」）。
- 解除の後に届いた予定のイベントでは、連携が `active` でないので何もしない。

### アクセストークンの取得と失効の検知
- アクセストークンは、使うたびに更新用トークンで取る。同じ処理の中では使い回す。
- トークンエンドポイントが `invalid_grant` を返したら、連携が失効したとして扱う。
  - 書き方：`WHERE status = 'active'` の条件付き UPDATE で、`status = 'needs_reauth'`、`refresh_token_enc = NULL` にする。埋まりの記録と確認の権利も消す（連携し直すまで使わないため）。退会した人（`withdrawn_at` あり）の連携は変えず、CalendarReauthRequired も書かない（T-16。入口を止める段のあとに書いた行は消されずに残るため）。
  - outbox に `CalendarReauthRequired`（`{ userId, provider, occurredAt }`）を書く。通知は T-07。
  - それ以外の失敗は一時的な失敗として扱い、再試行する。
- `active` でない人については、候補・確認・書き込みのどれでもGoogleを呼ばない。

### カレンダーの空き（候補）
1. 連携が `active` でなければ、`status` を `none` か `needs_reauth` にして、空で返す。
   - 退会した人（`withdrawn_at` あり）は、連携の行が後始末の段まで残っていても、連携していない扱いで `none` を返し、Google を呼ばない（読み取りの条件に `withdrawn_at IS NULL` を入れる。T-16「退会のあとのアクセストークン」）。
2. availability の application で候補の枠を作る。
   - `from`〜`to` を閲覧者のタイムゾーンの日付に分け、日付ごとに閲覧者の今のプリセット（昼・夕方・夜）の枠を作る（T-03 と同じ変換）。
   - 開始が現在以前の枠と、開始が60日より先の枠は外す。T-03 では作れないため。
3. 埋まりを取る。
   - 呼び方：Googleの freeBusy.query で、`items` は `primary` だけ。
   - 範囲は、作った枠の最初の開始〜最後の終了。範囲の端にかかる枠も確かめるため。
   - HTTP の失敗、5秒のタイムアウト、応答の `calendars.primary` がない、`calendars.primary.errors` がある場合は、すべて `unavailable`。
4. 埋まりと1分以上重なる枠を外す。
5. 自分のここ暇（手動の枠とくり返しの展開）と1分以上重なる枠を外す。
   - 手動の枠と重なる枠は、作っても T-03 で409になる。
   - くり返しと重なる枠は作れるが、同じ時間の重複なので出さない。
6. 埋まりは D1 に保存しない。記録を書くのは「定期の確認」だけ。freeBusy の埋まりの時刻だけを、KV に5分キャッシュする（T-10。キーに連携の `connected_at` と範囲を入れる）。

### 定期の確認と自動取り消し（決定事項5・6）

#### 確認の割り当て
- Cron（15分ごと）で、`status = 'active'` で休眠でなく（`dormant_since IS NULL`。T-17）、`last_synced_at` が10分以上前（または NULL）の連携を選ぶ。
  - インデックス `(status, dormant_since, last_synced_at)` の、`status = 'active'` と `dormant_since IS NULL` の範囲を `last_synced_at` の順に読み、`LIMIT` で止まる（退会した人の条件は、読んだ行ごとに `users` の主キーで確かめる。T-16）。
  - 同じ Cron で、割り当ての前に、休眠にする・取りこぼしを戻す処理を走らせる（「休眠中の連携」）。
  - 古い順（確認したことがない連携が先）に最大1000件（docs/specs/T-12-data-growth.md）。1時間に確かめられるのは最大4000人分なので、連携している人が1000人を超えると、1人あたりの間隔が15分より延びる（例：2000人なら約30分ごと）。その分、自動取り消しが遅れる。人数が増えたら上限を見直す。
  - 上限で埋まったら、件数だけのログ `calendar_sync_assign_full` を出す（T-12）。
  - 1人ずつ Queue に `calendar_sync` のメッセージ（`{ userId, provider }`）を送る。`sendBatch` は100件ずつ。
  - outbox には書かない。状態の変化ではないため。
- `scheduled` は `event.cron` で処理を振り分ける。

#### consumer の手順
1. 確認の権利を取る。
   - 書き方：`UPDATE calendar_connections SET sync_lease_until = now + 5分 WHERE user_id = ? AND provider = ? AND status = 'active' AND dormant_since IS NULL AND (sync_lease_until IS NULL OR sync_lease_until < now) RETURNING ...`。
   - 退会した人の連携は取れない。条件に `EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.withdrawn_at IS NULL)` を足す（退会より前に割り当てて Queue に残っていた確認で、Google を呼ばない。T-16）。記録を進める文にも同じ条件を足す（確認の途中で退会した場合）。
   - 0行なら何もしない（休眠中も取れない。T-17）。
2. 範囲 `[now, now + 60日)` の埋まりを、freeBusy.query（`primary`）で取る。60日にするのは、ここ暇を作れるのが60日先までのため（T-03）。
   - 候補と同じ条件で失敗を判定する（HTTP の失敗、タイムアウト、`primary` がない、`errors` がある）。
   - 失敗したら記録を更新せず、何も取り消さず、権利を戻す（`sync_lease_until = NULL`）。再試行は Queue に任せる。
   - エラー付きの200を「埋まりなし」と扱うと、次の確認で埋まりがすべて「新しく入った」ことになるので、この判定が要る。
3. 前回の記録がなければ（連携した直後）、記録だけを書いて終わる。連携した時点で入っている予定では、ここ暇を取り消さない。
4. 新しく入った埋まりを求める。
   - 定義：今回の埋まりから前回の埋まりを引き、前回の範囲 `[snapshot_from, snapshot_to)` に入る部分だけを残したもの。
   - 範囲がずれて新しく見えるようになった先の日付は、新しく入ったものとして扱わない。
   - この計算は calendar/domain の純粋な関数で行う。
5. 取り消すここ暇を選ぶ（availability の application の関数）。次の3つをすべて満たすもの。
   - 終了が現在より後。
   - 前回の確認より前に作った。手動の枠は `created_at < last_synced_at`、くり返しはルールの `created_at < last_synced_at`。
     - これは、前回の確認の後に入った予定を見たうえで、重なるここ暇を作った場合に取り消さないため（決定事項6）。
   - 新しく入った埋まりと1分以上重なる。
6. 取り消す枠が20を超えたら、1回目は保留にする（決定事項6）。
   - Google側の一時的な不具合で、60日分のここ暇が一度に消えるのを防ぐため。
   - 保留：何も取り消さず、埋まりの記録（`busy_snapshot`・`snapshot_from`・`snapshot_to`）も `last_synced_at` も進めない。`large_change_held = 1` と `sync_id` を書き、権利を戻す。ログには数だけを出す。
     - 書く条件は、手順1で取った権利（`sync_lease_until`）と `status = 'active' AND dormant_since IS NULL`（T-17）。
     - `last_synced_at` を進めないのは、「前回の確認より前に作った」の基準を保留した時刻にずらすと、予定を見たうえで作ったここ暇まで対象に入るため。進めないので、次の Cron でまたすぐ確かめる
   - 次の確認は、進めなかった前回の記録と比べ直す。
     - また20を超え、`large_change_held = 1` なら、正当な大きな変更（旅行や出張をまとめて入れたなど）として、すべて取り消す。
     - 20以下なら、ふつうに処理する（一時的な不具合だった）。
     - どちらでも、記録を進めるときに `large_change_held = 0` に戻す。
   - 記録を進めずに保留するので、2回続けて同じ結果なら取り消しが必ず起きる（取り消しが二度と起きないことはない）。
7. 1つの batch で書く。
   1. 記録を更新する。
      - 書き方：`UPDATE calendar_connections SET busy_snapshot = ?, snapshot_from = ?, snapshot_to = ?, last_synced_at = ?, large_change_held = 0, sync_id = <新しいランダム値>, sync_lease_until = NULL WHERE user_id = ? AND provider = ? AND status = 'active' AND dormant_since IS NULL AND sync_lease_until = <1で書いた値>`。
      - 確認の途中で解除・連携し直し・権利切れ・休眠（T-17）があれば、0行になる。
   2. 取り消しの文を書く。availability の infra の関数が作り、どの文にも `EXISTS (SELECT 1 FROM calendar_connections WHERE user_id = ? AND provider = ? AND sync_id = <新しい値>)` を付ける。1が0行なら、どの文も何もしない（T-04 の `transition_id` と同じ書き方）。
      - 手動の枠：行を削除する（T-03 の取り消しと同じ）。
      - くり返しの展開：その日を例外に足す（`recurrence_exceptions` に `INSERT OR IGNORE`。T-03 の「この日だけ外す」と同じ）。
   3. 取り消しがあれば、outbox に `AvailabilityCancelledByCalendar` を書く（同じ `EXISTS` 付き）。
- ここ暇を作るときは、埋まりと重なっていても止めない。予定を知ったうえで作ることもあるため。ただし候補には出さない。
- 一時的な失敗は Queue の再試行に任せる。権利の期限（5分）が切れれば、次の確認で取り直せる。

#### 休眠中の連携（docs/specs/T-17-retention.md「8.」）
- 30日アプリを開いていない人（使える更新用トークンがなく、その人のセッションの `last_used_at` の一番新しいものが30日より前）の連携は休眠にする。ログアウト・失効しただけでは、最後に使ってから30日たつまで休眠にならない。退会した人の連携は休眠にしない（T-16 の後始末で消える）。
- 休眠にする（15分ごと、割り当ての前に1回に100行まで）：`dormant_since = now` にし、埋まりの記録（`busy_snapshot`・`snapshot_from`・`snapshot_to`・`last_synced_at`）を消し、`large_change_held = 0`、`sync_lease_until = NULL`、新しい `sync_id` を書く。更新用トークンと `calendar_id` は残す（Google の許可は revoke しない）。
- 休眠中は、定期の確認に割り当てない。休眠にする前に割り当てた確認があとから届いても、手順1の権利が取れないか、手順6・7の文が0行になるので、記録を書かず、ここ暇を取り消さない（自動の「今回は難しい」も起きない）。
- 休眠中も、前に書いた予定の削除（`activeConnectionsOf`）は止めない（T-59 で、成立した予定の書き込みはやめた）。
- 戻す：ログインでセッションを作る batch（T-01）で、その人の休眠中の連携を戻す（文は calendar の application の `wakeConnectionsStatement`）。15分ごとの Cron でも、`dormant_since` があるのに使える更新用トークンがあり最後に使ってから30日以内の連携を戻す（1回に100行まで）。戻すときも埋まりの記録を NULL にするので、次の確認は手順3の「記録だけ」から始まり、休眠の間に入った予定でまとめて取り消すことはない。
- 連携し直し（コールバックの手順5）でも休眠を外す。
- 受け入れること：休眠中は、カレンダーで埋まった時間のここ暇が、友達に空いているように見えることがある。

### 未返答の誘いの自動の「今回は難しい」
- `AvailabilityCancelledByCalendar` の payload は `{ userId, ranges: [{ startsAt, endsAt }], occurredAt }`。
  - `ranges` は取り消した枠の時刻だけ。
  - 1回の確認で取り消した枠をまとめて、1つのイベントにする（NF-07）。
- invitation の consumer は、次の条件をすべて満たす誘いを `declined` にする。
  - 条件：受信者が `userId`、`status = 'pending'`、返事の期限前、誘いの `created_at` が payload の `occurredAt` より前、時間が `ranges` のどれかと1分以上重なる。
  - さらに、送信者が受信者のここ暇を、取り消した時点（payload の `occurredAt`）から処理する時点まで、ずっと見られた誘いだけにする（決定事項15）。
    - 見られるとは、T-03 の「前提」の3条件：両方向の友達関係があり、受信者が送信者を「見せない」にしていない。
    - 「ずっと」は、次の条件で確かめる（列はすでにある）。
      - 両方向の `friendships` の行があり、どちらも `created_at < occurredAt`（取り消しの後に友達に戻った相手は除く）。
      - `sharing_policies` の（所有者＝受信者、相手＝送信者）の行がない。または `visible = 1` で `updated_at < occurredAt`（取り消しの後に「見せる」に戻した相手は除く）。取り消しの後に同じ「見せる」を保存し直しただけでも、`updated_at` が進むので見られなかった側に数える（断らない側に倒れ、漏れはない）。
    - 迷ったときは断らない側に倒す（誘いの `created_at < occurredAt` の条件と同じ考え方）。取り消しから処理までの間に受信者が「見せる」に戻しても、隠していた間のここ暇を知らせないため。
    - 判定は availability の `viewersWhoCanSee(受信者, 送信者の一覧, occurredAt)` で行う。3条件と時刻の条件は、availability の1つの SQL に入れる（ID の一覧は `json_each` で渡す）。`getSharingFor`（友達関係を見ず、行がなければ true）や友達関係を確かめる関数を組み合わせて、アプリ側で判定しない。
    - invitation は、返ってきた ID の送信者の誘いだけを `respondInvite` に渡す。確かめてから UPDATE するまでの数ミリ秒に「見せない」へ切り替わる隙間は受け入れる（その切り替えは取り消しの後なので、送信者から見ると、断りの後に隠されたのと同じ）。
    - 見られない送信者の誘いは変えない。`pending` のまま、受信者が手で返事をするか、返事の期限で切れる。送信者からは、受信者にその時間のここ暇がなかったときと同じに見える。
  - `created_at` の条件は、取り消してから consumer が処理するまで（outbox は1分ごと、再試行で数分遅れる）に作られた誘いを断らないため。受信者が一度も見ていない誘いに「今回は難しい」を返さない。
  - 遷移は、手で「今回は難しい」を押したときと同じ（T-04 の `respondInvite` の decline）。outbox の `DirectInviteDeclined` も同じ形。
- 送信者に返す誘いの形・項目・時刻の扱いは、手で断ったときと同じにする。自動で断ったことを区別させず、理由は保存も送信もしない。
- 次のものは変えない（決定事項7・15）。
  - `counter_proposed`（受信者が代わりの時間を出し、送信者の判断を待っている誘い）。
  - 募集への応答。
  - 受信者のここ暇を、取り消しの時点から見られなかった送信者からの誘い（「見せない」にした相手、友達でなくなった相手、取り消しの後に見せる・友達に戻した相手）。
- 条件付き UPDATE なので、同じイベントが2回届いても、2回目は何もしない。

### 成立した予定のGoogleカレンダーへの書き込み（決定事項8）
- （T-59 で変わった：この節の書き込み・カレンダーの作成と作り直し・タイトルの書き直し・`CalendarConnected` での書き直しはやめた。`MeetupCancelled`・`MeetupLeft` で、`calendar_id` のある人のカレンダーから予定を消すことだけを続ける。上限以外の403なら `calendar_id` を外し、作り直さない。docs/specs/T-59-choose-calendar-add.md「振る舞い 4.」。「書く内容」は .ics と画面の Google の追加画面の URL で使う）
- 退会した参加者（`withdrawn_at` あり。後始末の段の前）のカレンダーからは消さず、更新用トークンも使わない（`activeConnectionsOf` の条件。「ここ暇」カレンダーは T-16 の後始末の段でカレンダーごと消す）。

#### 対象とそろえ方
- consumer は、次のイベントを受け取ったら、対象の予定ごとに「あるべき状態」にそろえる。同じイベントが何度届いても、結果は同じになる。
  - `MeetupConfirmed`・`MeetupCancelled`・`MeetupLeft`：payload の予定が対象。
  - `CalendarConnected`：その人が参加者（抜けた人を含む）で、終了が現在より後の予定が対象。
    - 100件ずつ処理し、続きは Queue に送り直す（payload に、続きの位置の `after`（予定の ID）を足したメッセージ。outbox の表は通さない）。
    - 解除していた間のキャンセル・抜けも、ここで消す。
- 予定ごとの手順：参加者（抜けた人を含む。`CalendarConnected` ではその人だけ）のうち、連携が `active` の人について、書くべきなら書き、書くべきでなければ消す。
  - 書くべき予定：`confirmed`、その人が抜けていない、終了が現在より後。
- 書いた後、予定と参加者の状態を読み直す。書くべきでなくなっていたら、消す。
  - Queues は順番を守らず、同時にも届く。`MeetupConfirmed` の処理が書いている間に `MeetupCancelled` の処理が削除を終えると、予定が残ってしまう。読み直しはこれを防ぐため。

#### 「ここ暇」カレンダー
- `calendar_id` がなければ、カレンダーを作る（名前「ここ暇」、タイムゾーンは `users.timezone`）。
  - `calendar_id` は、`WHERE calendar_id IS NULL` の条件付き UPDATE で書く。
  - 0行なら（同時に別の処理が作った）、作ったカレンダーを消して、保存されている方を使う。
- `calendar_id` があっても、使えないことがある。
  - 例：利用者が消した、連携し直した Google アカウントが前と違う。
  - 予定の書き込みが404・403（上限以外）なら、`calendar_id` を NULL に戻してカレンダーを作り直す。その人のこれからの予定は、`CalendarConnected` と同じ処理で書き直す（`CalendarConnected` の形のメッセージを Queue に直接送る。outbox の表は通さない）。
  - 作ったばかりのカレンダーにも書けない（上限以外の403が続く。Workspace の管理者の制限など）ときは、作り直しをくり返さず一時的な失敗として投げる（Queue の再試行、続けば退避キュー）。カレンダーが増え続けるのを防ぐため

#### 予定のID
- 予定のIDは、予定のIDから決まる値にする：`kh` ＋ UUID のハイフンを除いた16進。Googleの予定IDに使える文字（base32hex の0-9a-v）に収まる。
- 作成が「すでにある」で失敗したら、更新する。削除済みの予定も、更新で `status: confirmed` に戻す。
- 削除が404・410なら、成功として扱う。

#### 書く内容
- タイトル：「ここ暇：<自分以外の参加者の表示名>」。自分以外の参加者がいなければ「ここ暇」。
  - 表示名は「、」でつなぐ。抜けた人は除く。
  - 表示名がない人は「名前未設定の友達」（T-02 と同じ）。
- 開始・終了。
- 場所：エリア（なければ空）。
- 説明：アプリの予定の詳細の URL（`APP_ORIGIN/meetups/<id>`）と、誘いのリンク（あれば）。
- ひとことは書かない（決定事項8）。
- 参加者が抜けたら、残った参加者の予定もタイトルを書き直す。
- 再試行の単位は、人ごとではなく1つのイベントごと。途中まで書けていても、そろえ直すので二重にならない。

### outbox を Queues に流す
- Cron（1分ごと）で、次の手順で流す。送ってから処理済みにする。
  - 1回の実行で、手順1〜3を最大10回繰り返す（1分に最大1000件）。読んだ件数が100件より少なければ終える。実行を始めてから20秒を過ぎたら次の回に入らない。打ち切ったら件数だけのログ `outbox_dispatch_capped` を出す（docs/specs/T-12-data-growth.md）。
  1. `processed_at IS NULL` で、`type` がこの仕様書で処理する型の行を、作成日時の古い順に最大100件読む。
     - 処理する型：`MeetupConfirmed`・`MeetupCancelled`・`MeetupLeft`・`CalendarConnected`・`AvailabilityCancelledByCalendar`。
  2. Queue に `sendBatch` する。
  3. 送れたら `UPDATE outbox SET processed_at = ? WHERE processed_at IS NULL AND id IN (SELECT value FROM json_each(?))` で処理済みにする。ID の一覧は JSON の配列1つで渡す（D1 の値100個の制限のため）。
- 途中で止まっても、行は未処理のまま残る。次の実行で送り直すので、イベントは消えない（少なくとも1回は届く）。
  - 二重に届くことは、consumer の冪等性で受ける（どの処理も条件付き更新か、あるべき状態にそろえる処理）。
- ほかの型の行（`DirectInviteSent`・`FriendshipEstablished` などの通知の対象）は取り出さず、未処理のまま残す。T-07 で型を足して流す。
- 同じ Cron で、期限（作成から10分）を過ぎた `calendar_oauth_states` と、期限を過ぎた `ics_tokens` を消す。
  - 処理済みになって7日を過ぎた outbox の行も消す（1回に最大1000行。T-12）。
  - Cron の各処理は互いに独立させ、1つが失敗しても後の処理は走る。失敗は `cron_step_failed` のログに出す（T-12）。
  - 毎分・15分ごとの処理の最後に、動いた時刻を `cron_runs` に記録する（T-13。深い死活確認で読む）。
- Queue のメッセージは `{ kind: "outbox", id, type, payload }` か `{ kind: "calendar_sync", userId, provider }`。consumer は `kind` と `type` で処理を振り分ける。
- 再試行は最大5回で、間隔を広げていく。それでも失敗したら退避キューに送る。
  - 退避キューのメッセージは処理しない。ログには `kind`・`type`・`id` だけを出す。
  - 失敗のログ（`job_failed`・最後の失敗の `job_dead_lettered`）は warn で出す（Monitors で数えて通知する。error にすると Workers Issues からも届き二重になる。T-13）。調べ方とやり直し方は docs/runbooks/monitoring.md。
- ログには、payload の中身（ID以外）、トークン、Googleの応答の本文を出さない。

### .ics
- リンクの発行（`ics-links`）：閲覧者が予定の参加者で、抜けていないときだけ発行する。
  - 判定の SQL は、`findMeetupFor` と同じ条件に `left_at IS NULL` を足したもの。
  - それ以外は404。予定がない・参加者でない・抜けたを区別しない。
  - 抜けた人に出さないのは、抜けた後は予定の参加者の名前を見せないため（T-05）。
  - 抜けた人が前に取り込んだ予定は、こちらからは消せない。Googleに連携していれば、Google側からは消える。
- 取得（`/ics/{token}`）：トークンのハッシュで、期限内の行を読む。読むたびに、上と同じ SQL の条件で参加者かを確かめ直す。どちらかが外れたら404。
- 予定の状態：`confirmed` は `STATUS:CONFIRMED`、`cancelled` は `STATUS:CANCELLED`。同じ `UID` なので、取り込み済みの人のカレンダーで消せる。`METHOD` は付けない（`METHOD:CANCEL` には `ORGANIZER` が要り、カレンダーのアプリが取り込みを拒むことがあるため）。
- 中身：
  - `UID:<meetupId>@kokohima`、`DTSTAMP`。
  - `DTSTART`・`DTEND`：UTC。
  - `SUMMARY`・`LOCATION`・`DESCRIPTION`：Googleに書く内容と同じ。
  - `SEQUENCE`：状態が変わるたびに増える値。キャンセル済みなら1、それ以外は0。
- 文字列は RFC 5545 のとおりエスケープする（`\`・`;`・`,`・改行）。行は75オクテットで折り返す。
  - 利用者が入れた文字列で、別のプロパティや `VEVENT` を作れないことをテストする。

### 画面（仮。最終的なデザインはデザインのタスクで差し替える）
- 最終的な見た目と画面のつながりは T-11（docs/specs/T-11-design.md）で置き換えた。下の記述は機能の決まりとして残し、置き場所が変わったものは注記する。

#### 設定のカレンダー連携（`/settings/calendar`）
- 友達タブの「アカウント」節からリンクする（T-11：設定のトップ `/settings` からリンクする）。
- Google の状態を「連携していません」「連携中」「もう一度連携してください」のどれかで出す。ボタンは「Googleカレンダーと連携」と「連携をやめる」。
- 「連携」を押すと `POST /authorizations` を呼び、`authorizeUrl` へ画面遷移する。
- 戻ってきたときの表示は静かにする（赤を使わない）。
  - `?calendar=connected`：「連携しました」。
  - `?calendar=failed`：「連携できませんでした。もう一度お試しください」。
- 読むのは空き／埋まりだけで、予定の中身は読まないことを1文で書く。成立した予定は予定の画面から自分で追加できることも書く（T-59「振る舞い 3.」）。
- Apple：「Appleカレンダーとの連携は準備中です。決まった予定は、予定の画面の「カレンダーに追加」から入れられます」（T-59）。
- 連携の開始・解除が失敗したら「連携を始められませんでした。もう一度お試しください」「連携をやめられませんでした。もう一度お試しください」を静かに出す。

#### ここ暇タブの「カレンダーの空き」
- T-55 で、日ごとの行の欄をやめ、週の帯のマスの点にした（docs/specs/T-55-availability-week-grid.md「振る舞い 6.」）。
- 連携している人にだけ読む。今日から14日分の候補を読み、候補のある空きのマス（日付とプリセットが同じ）の右上に青緑（`meet`）の小さな点を付ける。読み上げの名前に「カレンダーで空き」を入れる。
  - マスを押すと、その時間帯がここ暇になる（週の帯のほかのマスと同じ。押したらすぐ灯り、下に「取り消す」）。成功したら、自分の一覧と候補を読み直す。
  - 予定の中身は出さない（受け取らない）。「AI」とは呼ばない。連携していない人にも同じ週の帯を出し、点が出ないだけにする。
- `unavailable` は「カレンダーを読み込めませんでした」。`needs_reauth` は設定へのリンクを静かに出す。回数の上限（429）は「カレンダーの空きは、少し待ってからもう一度開くと出ます」（取り直さない）。

#### 予定の詳細
- カレンダーへの入れ方の欄（`MeetupCalendarActions`）を置く。「カレンダーに追加」を押すと、その場で「Googleカレンダーに追加」（Google の追加画面へのリンク）と端末のカレンダー（.ics。名前は「iPhoneのカレンダーに追加」など端末で変わる）が開く。連携の状態は読まない。詳しくは docs/specs/T-59-choose-calendar-add.md「振る舞い 1.」（T-57 の欄を置き換えた）。
- 取り消し・終わった予定では、欄を出さない（T-59）。
- 押すと `ics-links` を呼び、返った `url` へ画面遷移する。iOS では OS のカレンダーへの追加が開き、ほかではダウンロードになる。失敗したら「カレンダーに追加できませんでした。もう一度お試しください」。

### 設定値（Workers）
| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `CALENDAR_TOKEN_KEYS` | secret | トークンの暗号化の鍵（kid → 32バイトのbase64 の JSON） |
| `CALENDAR_TOKEN_CURRENT_KID` | vars | 暗号化に使う鍵ID |
| `JOBS` | Queue（producer・consumer） | outbox と確認のメッセージ。退避キュー付き |
| Cron | triggers | `* * * * *`（outbox と掃除）、`*/15 * * * *`（休眠にする・戻す、使えないセッションの購読の掃除、確認の割り当て。T-17） |

- `GOOGLE_CLIENT_ID`・`GOOGLE_CLIENT_SECRET` は T-01 のものを使う。リダイレクト先 `/api/v1/calendar/google/callback` を Google Cloud のクライアントに登録する（人が行う）。
- Queue の本体と退避キューは、`infra/terraform` にすでにある `cloudflare_queue.outbox`・`outbox_dlq`（`kokohima-<env>-outbox`・`kokohima-<env>-outbox-dlq`）を使う（Terraform の変更はない）。
  - wrangler の各環境（ローカル・e2e・assets（T-12）・staging・prod）に、バインディング（`JOBS`）と Cron を書く。`max_retries` は5、`dead_letter_queue` は退避キュー。
  - `infra-change` スキルに従い、apply・deploy はしない。
- 本番のエントリ（`src/index.ts`）と E2E のエントリは、どちらも `fetch`・`scheduled`・`queue` を export する。
- E2E とローカルの `CALENDAR_TOKEN_KEYS` は、`scripts/write-e2e-dev-vars.mjs` で作る。`CALENDAR_TOKEN_CURRENT_KID` は `env.e2e` の vars に置く。

### E2E用の偽のGoogle
- E2E では本物のGoogleを呼ばない。
  - E2E のエントリ（`src/e2e/entry.ts`）で、`AppDeps` の `google.endpoints` を偽の経路に向ける。認可の画面遷移の URL もこれに含める。
  - 偽の実装は `src/e2e/` に置き、本番のエントリから import しない。
- 偽の経路：
  - 偽の認可画面 `/__e2e__/calendar/google/authorize`（API の `http://localhost:8787` に置く）：`state` から利用者を引き、同意したことにして、コールバックへリダイレクトする。
  - 偽のトークン・freeBusy・カレンダー・予定は、E2E のエントリの `fetch` が `google.e2e.invalid` 宛てだけを受ける（ネットワークに出ない）。
  - 偽の埋まりを設定する `/__e2e__/calendar/busy`。
  - すぐに処理する経路：確認を実行する `/__e2e__/calendar/sync`、outbox を処理する `/__e2e__/outbox/drain`。
  - どれも `E2E_MODE=1` のときだけ有効。
- 偽の実装の状態は、E2E のエントリだけが作る表に置く。本番のマイグレーションには入れない。
- CI の本番ビルドの検査（`__e2e__|e2eLogin|e2eExpireBroadcast`）に、新しい名前（`e2eCalendar`・`e2eOutbox`・`e2eFetch`・`google.e2e.invalid`）を足す。

## 認可と秘匿

### 閲覧者IDの使い方
- すべてのAPIで、閲覧者は `requireAuth` か `requireActiveSession` から取る。コールバックでは `state` に結びつけた利用者、`/ics/{token}` ではトークンに結びつけた利用者。
- パスや本文の利用者IDは使わない。
- 連携・候補・解除では、閲覧者自身の `calendar_connections` の行だけを SQL の条件で読む。

### 他人のデータに届かないことの保証
- 連携の行は、`user_id = 閲覧者` の条件でだけ読み書きする。
- 候補は、閲覧者のトークンでだけGoogleを呼ぶ。
- .ics のリンクの発行と取得では、閲覧者（トークンの利用者）が抜けていない参加者である予定だけを、SQL の条件で読む。
- 別の人の暗号文を写しても、AAD が違うので復号できない。
- consumer は payload の `userId`・`meetupId` を使う。ただし書き込みの対象は、SQL で読んだ参加者と、その人の連携だけ。

### 予定の中身
- Googleから読むのは、freeBusy.query の `primary` の埋まり（開始・終了）だけ。
- 予定の一覧・取得、カレンダーの一覧のAPIは呼ばない。スコープでも呼べない。
- 保存するのも埋まりの時刻だけ（D1 の確認の記録と、T-10 の KV の5分のキャッシュ）。

### 区別させない応答
- 自動の「今回は難しい」は、送信者への応答とイベントが、手で断ったときと同じ。
- 受信者のここ暇を見られない送信者（「見せない」にした相手など）の誘いは、自動で断らない（決定事項15）。
  - 自動の断りが起きるかどうかで、「見せない相手」に、隠しているここ暇の有無や、カレンダーを連携していることを知らせないため（pryusei/kokohima-app#53）。
  - 見せない相手から見ると、受信者にその時間のここ暇がなかったときと同じになる（どちらも自動の断りは起きない）。
- 友達には、閲覧者が連携しているかどうかも、ここ暇が自動で取り消されたかどうかも返さない。友達から見えるのは、ここ暇が消えたことだけで、手で取り消したときと同じ。
- コールバックの失敗は、すべて同じ `?calendar=failed`。
- .ics の404は、予定がない・参加者でない・抜けた・トークンの期限切れを区別しない。
- 受け入れるリスク：自動の「今回は難しい」は、応答の形は手で断ったときと同じでも、タイミングから自動だと推測されることがある（Googleに予定を入れてから最大15分ほどで届くので、夜中や、明らかにアプリを開いていない時間に届くなど）。そこから、受信者がカレンダーを連携していることも推測されうる。どちらも、受信者のここ暇を見られる友達（もともとここ暇が消えたことは見える相手）にだけ起きる。F-06 の自動取り消しから避けにくいので受け入れる。

### トークン
- 更新用トークンは暗号化して保存する。アクセストークンは保存しない。
- ログ・エラー・problem+json の `detail` に出さない。ブラウザにも渡さない。
- .ics のトークンはハッシュだけを保存する。期限は5分で、URL に入るので `Referrer-Policy: no-referrer` を付ける。

## テスト計画

### 単体テスト（実装PRで必須）

#### 暗号化
- [x] 往復できる。
- [x] 古い鍵の行を、鍵IDで復号できる。
- [x] 知らない鍵IDは一時的な失敗になる。
- [x] AAD が違うと失敗する。
- [x] 改ざんすると失敗する。
- [x] 毎回 IV が違う。

#### 連携の開始
- [x] `authorizeUrl` のパラメータ：スコープ2つ、`access_type=offline`、`prompt=consent`、S256、`include_granted_scopes` なし。
- [x] 結びつけCookie。
- [x] 10分に10回で429になる。`Retry-After` の値。
- [x] 同時に送っても上限を超えない。
- [x] 失効したセッションでは401。

#### コールバック
- [x] 成功すると、暗号化した行と `CalendarConnected` が書かれる。
- [x] 次の場合はすべて同じ `failed` になる：`state` の使い回し、期限切れ、別のブラウザ（Cookie がない・違う）、`error`、スコープ不足。
- [x] スコープ不足のとき、連携が `active` なら失効を呼ばず今の連携が残る。行がない・`disconnected`・`needs_reauth` なら失効を呼ぶ。
- [x] 連携し直すと、`calendar_id` が残り、埋まりの記録が NULL に戻る。

#### 状態と解除
- [x] 状態：`none`・`connected`・`needs_reauth`、`disconnected` は `none`。他人の連携が見えない。
- [x] 解除すると、`disconnected` になり、トークンと記録が消え、revoke を呼ぶ。
- [x] revoke が失敗・タイムアウトしても、204になりトークンが消える。
- [x] 連携していなければ404。
- [x] 他人の連携を消せない。

#### 候補
- [x] プリセットの枠ができる。
- [x] 次の枠は外れる：埋まりと重なる、過去、60日より先、手動の枠・くり返しと重なる。
- [x] タイムゾーンで日付を分ける。
- [x] freeBusy の範囲が、枠の最初の開始〜最後の終了になる。
- [x] 次の場合は `unavailable`：HTTP の失敗、タイムアウト、エラー付きの200、`primary` がない。
- [x] `none`・`needs_reauth` を返す。
- [x] 14日を超える範囲は400。

#### 新しい埋まりの判定（domain）
- [x] 初回は取り消さない。
- [x] 前回にない埋まりだけを新しいとする。
- [x] 前回の範囲の外は除く。
- [x] 埋まりが広がった・つながった・消えた場合。
- [x] 1分の重なりの境目。

#### 自動取り消し
- [x] 手動の枠を削除し、くり返しの例外を足す。
- [x] 終わった枠は対象外。
- [x] 前回の確認の後に作った枠・ルールは取り消さない。
- [x] `AvailabilityCancelledByCalendar` を1つにまとめる。
- [x] 取り消しが20を超えたら、1回目は何も取り消さず、記録を進めずに `large_change_held = 1` にする。
- [x] 保留の次の確認でまた20を超えたら、すべて取り消して `large_change_held = 0` にする。20以下ならふつうに処理して0に戻す。
- [x] freeBusy がエラー付きの200を返したら、記録を更新せず、何も取り消さない。
- [x] 権利が取れないときは何もしない。
- [x] 確認の途中で解除・連携し直し・権利切れがあると、batch のどの文も書かない。
- [x] 友達から見える応答（みんな・友達の詳細）が、手で取り消したときと同じ。

#### 自動の「今回は難しい」
- [x] 重なる `pending` だけが `declined` になり、`DirectInviteDeclined` が書かれる。
- [x] 次の誘いは変わらない：`counter_proposed`、期限切れ、別の人宛て、重ならないもの、取り消しの後（`occurredAt` 以降）に作られたもの。
- [x] 受信者のここ暇を見られない送信者の誘いは `pending` のまま変わらず、`DirectInviteDeclined` も書かれない（決定事項15）。
  - [x] 受信者が送信者を「見せない」にしている。
  - [x] 送信者と受信者が友達でなくなっている（片方向の行だけが残っている場合も含む）。
  - [x] 誘いを送ったあと、処理するまでに「見せない」にした。
  - [x] 取り消しの後（`occurredAt` 以降）に「見せる」に戻した、または友達に戻った。
- [x] 同じイベントで、見られる送信者の誘いだけが `declined` になる（見られる人と見られない人が混ざっている）。
- [x] 判定の向き：送信者が受信者を「見せない」にしていても（所有者＝送信者の行）、受信者が送信者に見せていれば、その誘いは自動で断る。
- [x] 片方向の友達関係の行だけが残っている送信者、`since` とちょうど同じ時刻に友達になった・公開設定を変えた送信者は、見られる側に数えない。
- [x] 取り消しの後に同じ「見せる」を保存し直した送信者の誘いは、`pending` のまま。
- [x] `viewersWhoCanSee`：渡した ID のうち、所有者のここ暇を `since` の前からずっと見られる人だけを返す。他人の設定（別の所有者の「見せない」）に影響されない。`since` より前に「見せる」に戻した行・作った友達関係は見られる側に数える。
- [x] 2回届いても1回だけ処理する。
- [x] 送信者への応答が、手で断ったときと同じ。

#### 失効の検知
- [x] `invalid_grant` で `needs_reauth` になり、`CalendarReauthRequired` が書かれる。その後はGoogleを呼ばない。

#### 書き込み
- [x] 成立したら、連携している参加者だけに書く。
- [x] キャンセルで消す。
- [x] 抜けた人の予定を消し、残りの人のタイトルを直す。
- [x] 2回届いても同じ結果になる。
- [x] 「すでにある」は更新になる（削除済みも戻る）。
- [x] 404・410の削除は成功として扱う。
- [x] 解除した人には何もしない。
- [x] 同じ予定の確定とキャンセルが同時に届いても、カレンダーに予定が残らない（書いた後の読み直し）。
- [x] 「ここ暇」カレンダーについて：
  - [x] なければ作る。
  - [x] 同時に作ったら片方を消す。
  - [x] 404・403なら作り直して、これからの予定を書き直す。
- [x] `CalendarConnected` で、これからの予定を書き、解除中にキャンセルされた予定を消す。
- [x] ひとことを書かない。
- [x] 予定のIDが base32hex に収まる。

#### Googleへのリクエスト
- [x] 送る先は、許可した経路だけ：トークン、revoke、freeBusy（`items` は `primary` だけ）、カレンダーの作成・取得・削除、予定の作成・更新・削除。
- [x] 予定の一覧・取得、カレンダーの一覧を呼ばない。
- [x] `busy_snapshot` に時刻以外が入らない。

#### outbox の取り出し
- [x] 処理する型だけを、最大100件取り出す。
- [x] ほかの型は未処理のまま残る。
- [x] 送れなければ未処理のまま残る。
- [x] 処理済みにする SQL が、値100個の制限に収まる。
- [x] 期限切れの `calendar_oauth_states`・`ics_tokens` を掃除する。

#### .ics
- [x] 参加者はリンクを発行して取得できる。
- [x] 次の場合は同じ404：参加者でない、抜けた、存在しない、トークンの期限切れ、発行後に抜けた。
- [x] キャンセル済みは `STATUS:CANCELLED`。
- [x] エスケープと折り返し：改行・`;`・`,` を入れても `VEVENT` が1つ。

#### ログ
- [x] トークン・コード・Googleの応答の本文・payload の中身が出ない。

#### Web
- [x] 設定の状態の表示と、連携・解除。
- [x] `?calendar=` の表示。
- [x] 候補のワンタップでここ暇を作る。
- [x] `unavailable` の表示。
- [x] .ics のリンクへの画面遷移。

### E2Eテスト（対象にする利用者の流れ）
- [x] 連携：設定で「Googleカレンダーと連携」→ 偽の認可画面 → 「連携中」になる → 「連携をやめる」で「連携していません」に戻る。
- [x] 候補：連携した人のここ暇タブに候補が出て、押すとここ暇になる。偽の埋まりと重なる時間帯は出ない。（T-55 で、週の帯のマスの「カレンダーで空き」に直した）
- [x] 自動取り消し：
  1. A が連携し、確認を実行する（最初の確認は記録だけ）。
  2. A がここ暇を作り、確認をもう一度実行する（作った枠を「前回の確認より前」にするため）。
  3. B が A を誘う。
  4. 偽の埋まりを足して確認を実行し、outbox を処理する。
  5. A のここ暇が消え、B の誘いが「今回は難しい」になる。
- [x] .ics：成立した予定の詳細から .ics のリンクを開くと、中身に予定の時刻がある。

## スコープ外
- Apple CalDAV（T-09。NF-10 の技術検証を先に行う）、Outlook。
- 通知（T-07）。`AvailabilityCancelledByCalendar`・`CalendarReauthRequired` の本人への通知と、ほかの型の outbox の行の処理を含む。
- Googleの変更通知（Webhook）（決定事項5）。`calendar.freebusy` のスコープでは予定の変更を見張れない（見張るには予定を読むスコープが要る）ため、定期の確認で代える。
- メインのカレンダー以外の埋まり（決定事項2）。
- 誘い・募集を作る画面での空きの表示。
- 処理済みの outbox の行の掃除（別タスクの Cron の掃除）。
- 監査ログ（カレンダー連携の記録）→ T-63（docs/specs/T-63-audit-log.md。連携・連携し直し・解除を記録する）。
- Googleの審査（一般公開まで）。審査を受けるまでは、連携のときに確認されていないアプリの警告が出て、連携できる人数に上限（100人）がある（T-12 決定事項7。公開ステータスは本番なので、更新用トークンの7日の失効は起きない）。
- 最終的な画面デザイン。

## 決定事項（仕様書PRのレビューで合意）
提案として書き、仕様書PRのレビュー（pryusei/kokohima-app#31）で合意した。

1. Googleのスコープは `calendar.freebusy` と `calendar.app.created` の2つにする。どちらかが外されたら連携しない。予定は、利用者のカレンダーではなく、アプリが作る「ここ暇」カレンダーに書く。
2. 埋まりはメインのカレンダーだけで確かめる。カレンダーの一覧を読むスコープは取らない。
3. Googleのアカウントのメールアドレス・名前は、取らないし保存もしない。設定には「連携中」だけを出す。
4. 解除しても、書いた予定と「ここ暇」カレンダーは消さない。解除中の変更は、もう一度連携したときにそろえる。
5. 自動取り消しは、Webhook でなく15分ごとの確認で行う。確かめるのは60日先まで。
6. 取り消すのは、次の3つをすべて満たすここ暇だけにする。前回の埋まりは時刻だけ保存する。
   - 連携後に新しく入った埋まりと1分以上重なる。
   - 前回の確認より前に作った。
   - 1回の確認で取り消す数が20を超えたら1回目は保留にし、次の確認でも同じなら取り消す。
7. 自動で「今回は難しい」にするのは `pending` の誘いだけ（さらに、送信者が受信者のここ暇を取り消しの時点からずっと見られたものだけ。決定事項15）。`counter_proposed` と募集の応答は変えない。範囲は、要求定義書の「その枠への」のとおり、取り消した枠と重なる誘い（新しく入った埋まりと重なる誘いではない）。
8. Googleに書く内容は、タイトル（「ここ暇：相手の名前」）・時刻・エリア・アプリへのリンク・誘いのリンク。ひとことは書かない。
9. このタスクはGoogleだけにする。Apple CalDAV は、NF-10 の技術検証とあわせて T-09 にする。それまで、Apple の人と連携しない人には .ics を出す。
10. .ics は、5分の一時的な URL を発行してから開く2段階にする（iOS の PWA で、カレンダーへの追加につなげるため）。
11. 次の処理は、CLAUDE.md の「外部連携はoutbox経由」の例外として、APIハンドラからGoogleを直接呼ぶ。
    - 候補の表示（読むだけ）。
    - 連携のトークンの交換・スコープ不足のときの失効（連携が `active` でないときだけ）。
    - 解除の失効。
12. `AvailabilityCancelledByCalendar` の payload に、取り消した枠の時刻を入れる（payload は ID だけ、の例外）。
13. 連携し直したとき、前の更新用トークンは失効させずに捨てる。スコープ不足で受け取ったトークンも、連携が `active` なら失効させずに捨てる。revoke が同じクライアントの許可全体を失効させるおそれがあるため。実装の最初に公式で確かめる。
14. .ics のトークンは URL のパスに入れ、Workers のログに残ることを「ログにトークンを出さない」の例外にする（期限5分、使うたびに参加者を確かめ直す）。実装PRで `observability` の設定により、ログに URL のパスとクエリ文字列が残らないようにした。

15. 自動の「今回は難しい」は、送信者が受信者のここ暇を、取り消した時点から処理する時点までずっと見られた誘いだけにする（pryusei/kokohima-app#53）。「見せない」にした相手・友達でなくなった相手・取り消しの後に見せる／友達に戻した相手の誘いは `pending` のまま残し、返事の期限で切れる。仕様書PR（pryusei/kokohima-app#67）で合意した。
   - あわせて、自動の断りをランダムに遅らせること・お知らせの時刻を粗くすることは行わない。見せない相手への漏れは上の条件でなくなり、残るのは見せている相手に自動だと推測されるという受け入れ済みのリスクだけで、どちらも効果が薄いため（時刻を粗くしてもプッシュは実際の時刻に届き、見せている友達は「みんな」でここ暇が消えた時刻を見られる。数分〜十数分の遅延では確認の間隔に比べて相関がほとんど薄まらず、取り消しから処理までの間が広がる）。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-10-25 | 初版 | |
| 2026-11-12 | スコープ不足のときの失効を `active` 以外に限る、自動の断りを取り消し前に作った誘いに限る、20件を超える取り消しを保留にして次の確認で判定し直す、.ics のトークンのログの例外、確認の上限と推測されうるリスクを追記。確認事項を決定事項にし、合意済みにした | 仕様書PRのレビュー |
| 2026-11-12 | 実装PR：Google の公式ドキュメントで確かめた結果を書いた。Queue は Terraform の既存の outbox・outbox_dlq を使う。outbox のインデックスを足す。E2E の偽の認可画面の置き場所と、偽の Google の受け方を書いた | 実装 |
| 2026-11-12 | 実装PRのセキュリティレビュー：`observability` で呼び出しのログを出さない（.ics のトークンとコールバックの `code` を残さない）。作ったばかりのカレンダーにも書けないときは、作り直しをくり返さず一時的な失敗にする | 実装PRのレビュー |
| 2026-11-12 | 実装PRの仕様レビュー：保留では `last_synced_at` も進めない。.ics に `METHOD` を付けない。calendar/domain の中身、`CalendarConnected` の続きと作り直しのメッセージ、needs_reauth で消すもの、画面の文言を実装に合わせて書いた | 実装PRのレビュー |
| 2026-11-15 | 自動の「今回は難しい」を、送信者が受信者のここ暇を取り消しの時点から見られた誘いだけにする（決定事項15の提案）。availability に `viewersWhoCanSee` を足す。区別させない応答・受け入れるリスク・テスト計画を足した | セキュリティの点検（pryusei/kokohima-app#53） |
| 2026-11-16 | 決定事項15を実装した（availability の `viewersWhoCanSee`、invitation の `declineForCancelledAvailability` で絞る）。確認事項を決定事項15にまとめて消した。要求定義書と invitation-domain スキルを直した | 実装PR（pryusei/kokohima-app#53） |
| 2026-11-17 | 候補のキャッシュと上限、`ics-links` の発行数の上限、`.ics` の上限を T-10 で行うことにした（API の表・`ics_tokens` のインデックス・埋まりの保存・スコープ外を直した） | T-10 の仕様書PR（docs/specs/T-10-idempotency-cache-ratelimit.md） |
| 2026-11-21 | テスト計画のチェックを付けた（すべての項目に対応する単体テスト・E2Eがあることを確かめた）。「知らない鍵IDは一時的な失敗」の単体テストがなかったので足した | 全体の点検（pryusei/kokohima-app#50） |
| 2026-11-21 | 画面の最終デザイン（T-11）に合わせ、画面の節に注記を足し、置き場所が変わった画面（お知らせ・設定・ログアウト・プリセット・招待リンクの発行など）を直した | T-11 実装PR |
| 2026-11-21 | 確認の割り当てを最大1000件に、outbox の送出を1回の実行で最大10回の繰り返しにし、処理済みの行の掃除と Cron の各処理の独立を足す | docs/specs/T-12-data-growth.md |
| 2026-11-21 | Cron の動いた記録、`job_failed`・`job_dead_lettered` を warn で出すことを書いた | T-13 の実装PR（docs/specs/T-13-monitoring.md） |
| 2026-11-23 | 休眠中の連携（判定、割り当ての条件とインデックス、埋まりの記録を消す、確認の権利・記録・保留の文の条件、ログインと15分ごとに戻す、連携し直しで休眠を外す）と、`ics_tokens (meetup_id)` のインデックスを足した | T-17 実装PR（docs/specs/T-17-retention.md） |
| 2026-11-23 | T-12 決定事項7の変更（Google の OAuth を審査なしで本番に）に合わせ、スコープ外の「Googleの審査」の記述を直した | T-12 の仕様書の変更 |
| 2026-11-23 | ここ暇タブの「カレンダーの空き」を、日ごとに1行・時間帯のボタンに変えた（最大21行で下まで見にくかったため） | 利用者の指摘 |
| 2026-11-23 | カレンダーの空きを日ごとに1行・時間帯のボタンにする変更を実装した（`CalendarCandidates.tsx`。ボタンの高さは44px） | 実装PR |
| 2026-11-24 | ここ暇タブの「カレンダーの空き」を、週の帯のマスの点にした。読む範囲を今日から14日にした（API の上限の中） | T-55（docs/specs/T-55-availability-week-grid.md） |
| 2026-11-24 | 連携の開始で予定の ID（戻り先）を受け取り、コールバックで成立した予定の画面へ戻せるようにした。予定の詳細に Google カレンダーの欄を足した | T-57（docs/specs/T-57-meetup-google-calendar.md） |
| 2026-11-28 | 成立した予定の自動の書き込みをやめ、スコープを `calendar.freebusy` だけにした。前に書いた予定の削除だけを残した。予定の詳細の欄を「カレンダーに追加」にした | T-59（docs/specs/T-59-choose-calendar-add.md） |
| 2026-11-28 | `from`・`to` の下限と上限（T-03 と同じ）を書いた | pryusei/kokohima-app#118 |
| 2026-11-28 | 退会した人の連携は、確認の権利・記録を進める文・失効の検知（`needs_reauth` と `CalendarReauthRequired`）・候補・前に書いた予定の削除で扱わない（候補は `none`）と書いた | pryusei/kokohima-app#114 |
| 2026-11-28 | 退会の後始末で、一時的な失敗では連携の行を消さないことにした。カレンダーの削除は `calendar_id` を持つ連携だけ（T-59）。`deleteCalendar` は上限によらない403 を `"calendar_missing"` で返す（「他タスクとの関係」の退会の行） | T-16 の仕様書PR（pryusei/kokohima-app#113） |
| 2026-11-29 | `AvailabilityCancelledByCalendar` の Queue のメッセージから payload（取り消した枠の時刻）を外し、consumer が outbox の行から読むことにした | T-48 実装PR（docs/specs/T-48-prelaunch-holes.md） |
| 2026-11-29 | 画面の文言を引いているところを「決まった」「決まった予定を見る」に合わせた（画面の「成立」を「決まった」にした） | T-65 実装PR（docs/specs/T-65-review-small-fixes.md「7.」） |
| 2026-11-29 | 退会の行：revoke が `"ok"`／`"unavailable"` を返す形、`deleteCalendar` の上限によらない403を成功にすること、72時間を過ぎても revoke は試すことを、実装に合わせた | T-16 決定事項12 の実装（pryusei/kokohima-app#113） |
