# T-64 仕様書：ログの許可リスト（共通のロガー）

- 状態：実装済み（実装PR pryusei/kokohima-app#263。仕様書PR pryusei/kokohima-app#251。マージ前なので、台帳 docs/tasks/REGISTRY.md では「作業中」）
- タスク票：docs/tasks/T-64-log-allowlist.md
- 関係する要件：NF-02・NF-03（監視）、CLAUDE.md「セキュリティ」（ログとエラーメッセージに、個人情報・トークン・カレンダーの認証情報を出さない）
- 関係する issue：pryusei/kokohima-app#87
- 関係する仕様書：T-13（docs/specs/T-13-monitoring.md「3.」ログの重さ、「4.」アラートの一覧）、T-12（docs/specs/T-12-data-growth.md「ログの一覧」）、T-18（docs/specs/T-18-client-errors.md「1.」。下書き）、T-17（docs/specs/T-17-retention.md「9.」。`cleanup_capped` の step）、T-06（決定事項14。呼び出しのログを切っている）

## 決めたこと（仕様書PRのレビューの回答）
1. 今の項目の名前の揺れ（例外の名前が `error` と `name`、回数の上限が `group` と `limiter`）は揃えない。これから足すログだけ `name` にする。手順書（docs/runbooks/monitoring.md「2.」「3.」）と T-13 が `error` の値を読んでいるので、この実装PRは「出力を変えない置き換え」にする（「5.」）。
2. 落とした項目があったら、落とした数を `rejectedFields` で残す。項目の名前は出さない（「2.」）。許可リストや定数の欠けにも、本番のログで気づけるようにする。
3. `requestId` は `unhandled_error` にだけ今のまま付け、UUID の形だけを許す（「3.」）。利用者が `X-Request-Id` で送った文字列をログに入れない。応答は変えない。すべてのログに自動で付けることはしない（スコープ外）。
4. `enum` の値は実行時の定数から作る。今は定数がない定期処理の `step`・outbox の `type` と、型だけの回数の上限の `group` は、この実装PRで定数（`CRON_STEPS`・`OUTBOX_TYPES`・`RATE_LIMIT_GROUPS`）を作り、引数の型をその定数から作る（「3.」）。
5. `console` の直接の利用は lint（`no-restricted-globals` と `no-restricted-properties`）で止める（「7.」）。ソースの中の `console` という語を探すテストは置かない。

## 概要
- 今の API のログは、`apps/api/src` の18のファイルにある35か所の `console.*` が、それぞれ `JSON.stringify({ event, ... })` を組み立てている（ほかに、ファイルの中の小さな関数 `log()` が2つ。`notification/application/delivery.ts` と `calendar/application/connections.ts`）。
- 出してよい項目は、各仕様書に「ひとこと・URL・トークン・メールアドレスなどを出さない」と個別に書いてあるだけで、コードには決まりがない。新しいコードが個人情報やトークンを出しても、テストやレビューで機械的に見つけられない。
- この仕様書では、次の4つを決める。
  1. **ロガー**：`event` ごとに、出してよい項目の名前と値の型を1か所（許可リスト）に書き、それ以外を落とす共通の関数 `logEvent`。
  2. **置き換え**：今の35か所と2つの `log()` を、出力を変えずに `logEvent` に置き換える。
  3. **lint**：`apps/api/src` で `console` の直接の利用を止める（ロガーとテストを除く）。`globalThis.console`・`const c = console` も止める。
  4. **テスト**：落とすことの単体テスト、許可リストの `event` がコードで使われていることと、Monitors が絞る値が定数に入っていることを確かめるテスト。
- ログの書き方（1行の JSON、先頭が `event`）、`event` の名前、項目の名前、ログの重さは変えない。Monitors（T-13）の条件と手順書はそのまま効く。

## API
変えない。

| メソッド | パス | 認証 | 入力（Zodスキーマ名） | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| （なし） | | | | | |

## データ
なし（マイグレーションなし。何も保存しない）。

## 振る舞い

### 1. ロガーの形
- 置き場所：`apps/api/src/shared/log/`。
  - `events.ts`：許可リスト `LOG_EVENTS`（下の「3.」）。
  - `log.ts`：`logEvent(event, fields)`。`apps/api/src` で `console` を使ってよいのは、このファイルだけ。
- 呼び方：`logEvent("login_failed", { provider, reason })`。
  - `event` の型は `LOG_EVENTS` のキー。項目の型は `LOG_EVENTS` から作る。許可リストにない `event`・項目・型の違う値は、型チェックで止まる。
  - 型チェックをすり抜けた値（`as`・`any`・`...fields` の広げ方）は、実行時の検査で落とす（下の「2.」）。
- 出力：`console[level](JSON.stringify({ event, ...残った項目 }))`。
  - `event` を先頭にする（Monitors は本文が `"event":"<名前>"` を含むことで絞る。T-13「3.」）。項目の並びは許可リストの順。
  - `level` は `event` ごとに許可リストで決める（`log`・`info`・`warn`・`error`）。呼ぶ側では選ばない。T-13「3.」の分け方（Monitors が数えるものは warn 以下、想定外の例外は error）を、許可リストの1か所で守る。
  - 例外：`calendar_connect_failed` は、今のとおり `reason` が `unexpected` のときだけ `error`、ほかは `log`。許可リストに「`reason` の値で重さを変える」と書ける形にし、この `event` だけで使う。
- `logEvent` は例外を投げない。値の検査や `JSON.stringify` で失敗したら、`{"event":"log_failed"}` だけを `warn` で出す（`event` の名前も項目も出さない）。ログのせいで処理を止めない。
- `domain/` からは呼ばない（今も `domain/` にログはない。ログは `application/`・`infra/`・`http/`・`jobs/` で出す）。

### 2. 落とす決まり
- 許可リストにない `event`：`{"event":"log_event_unknown"}` だけを `warn` で出す（渡された名前は出さない。名前に値が混ざることがあるため）。
- 許可リストにない項目：落とす。
- 許可リストにある項目でも、値が型に合わない：その項目だけ落とす（1行全部は落とさない。残りの項目で原因を追えるように）。
- 落とした項目があったら、`rejectedFields`（落とした数。項目の名前は出さない）を末尾に足す（決めたこと2）。
- `undefined` の項目は出さない（今の `JSON.stringify` と同じ）。`null` は、許可リストで「`null` を許す」とした項目だけ出す（今の `wish_suggest_call` が `null` を出している）。

### 3. 値の型
出してよい値は、ID・決まった値（enum）・数・いくつかの決まった形だけにする。自由な文字列（例外のメッセージ、URL、本文、名前、メールアドレス、IP、User-Agent、トークン）を入れられる型は作らない。

| 型 | 決まり | 使う項目の例 |
| --- | --- | --- |
| `uuid` | 小文字の UUID（`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`） | `sessionId`、`id`（outbox の行・お知らせ・受付番号）、`requestId` |
| `enum` | 許可リストに並べた値のどれか。値は実行時の定数から作る。今は定数がないもの（定期処理の `step`、outbox の `type`）と、型だけのもの（回数の上限の `group`。`contact_messages`・`reports` も足す）は、実装PRで定数（`CRON_STEPS`・`OUTBOX_TYPES`・`RATE_LIMIT_GROUPS`）を作り、引数の型をその定数から作る（`runStep(step: CronStep)` など）。Monitors が本文で絞る値（手順書 1-3 の `step`、2. の `type`）が定数に入っていることを単体テストで確かめる | `reason`、`kind`、`type`、`step`、`provider`、`outcome`、`channel`、`group`、`limiter`、`stopReason` |
| `count` | 0以上の整数（`Number.isSafeInteger`） | `sent`、`count`、`assigned`、`attempts`、`inputTokens`、`candidates`、`ms` |
| `httpStatus` | 100〜599 の整数か 0（送る前に断ったとき。`notification/infra/push.ts` の宛先の検証が `status: 0` を返す） | `status` |
| `errorName` | 例外の名前（`^[A-Za-z][A-Za-z0-9_]{0,63}$`）か `unknown` | `name`、`error` |
| `label` | 設定から来る短い記号（`^[A-Za-z0-9._-]{1,64}$`）。使ってよい項目は許可リストで決めた2つだけ | `model`（AI 提案のモデル名）、`kid`（鍵のID） |
| `enumCounts` | キーが決まった値、値が `count` のオブジェクト | `dropped`（AI 提案で捨てた候補の、理由ごとの数） |
| `appVersion` | 画面のアプリのバージョン：git の短い SHA かビルドの日時（`^([0-9a-f]{7,12}\|\d{12})$`。`packages/shared` の `APP_VERSION_PATTERN`） | `appVersion`（画面のエラー。T-18） |

- `requestId` は `uuid` だけを許す（決めたこと3）。Hono の `requestId` ミドルウェアは、要求の `X-Request-Id`（英数字・`_`・`-`・`=` の255文字まで）をそのまま使うので、利用者が送った文字列がログに入りうるため。UUID でない `requestId` は落とす（応答の `X-Request-Id` は変えない）。
- `errorName` に合わない例外の名前は、落とさずに `unknown` にする（今の `e instanceof Error ? e.name : "unknown"` と同じ）。

#### enum の定数（実装PRで作る）
今の main では、次の3つの値が実行時の一覧になっていない。一覧から欠けた値は「2.」の決まりで黙って落ちる（`rejectedFields` の数だけが残る）ので、定数を作り、値を使う側の型をその定数から作る。定数にない値は型チェックで止まる。

| 定数 | 今の main | 実装PRでやること |
| --- | --- | --- |
| `CRON_STEPS`（`apps/api/src/jobs/cronSteps.ts`） | `runStep(step: string, …)`・`runCappedStep(step: string, …)`（`jobs/dispatch.ts`）。名前は `jobs/dispatch.ts` の `cleanupExpired` と `worker.ts` の `scheduled` に文字列で散らばっている | 今の名前をすべて並べた定数を作り、`type CronStep = (typeof CRON_STEPS)[number]` にして `runStep(step: CronStep, …)`・`runCappedStep(step: CronStep, …)` にする。`heartbeat` のように2か所で使う名前は1つにまとめる |
| `OUTBOX_TYPES`（`apps/api/src/shared/outbox/types.ts`） | `JobMessage` の outbox の `type: string`（`env.ts`）。全部をまとめた定数はない（一部だけの `PERSONAL_OUTBOX_TYPES` が `identity/infra/repository.ts` にある） | 今の outbox の行の `type` をすべて並べた定数を作り、outbox の行を作る関数（`shared/outbox/schema.ts`）と `JobMessage` の `type` をその型にする。`PERSONAL_OUTBOX_TYPES` は `OUTBOX_TYPES` の部分であることを型で示す |
| `RATE_LIMIT_GROUPS`（`apps/api/src/http/rateLimitGroups.ts`。`http/rateLimit.ts` からも読める） | `RateLimitGroup` は union の型だけ。問い合わせと通報（`contact/routes.ts`）が `rate_limited` に出す `contact_messages`・`reports` が入っていない | 今の `RateLimitGroup` の値に `contact_messages`・`reports` を足した定数を作り、`RateLimitGroup` をその定数から作る |

- 3つの定数は、ほかを import しないファイルに置く。`events.ts` がこれらを読み、これらを使うファイル（`jobs/dispatch.ts`・`http/rateLimit.ts` など）が `logEvent` を読むので、使うファイルに置くと import が輪になり、`LOG_EVENTS` を作るときに定数がまだ読めないため。
- ほかの enum の項目も、実行時の一覧から作る。お知らせの `kind` は `CATEGORY_OF`（`notification/domain/kinds.ts`。`Record<NotificationKind, …>` なので値がすべてそろう）のキーから作る。定数がないもの（`reason` の値など）は `events.ts` に並べる。
- 定数を足すときに値を変えない（今のログ・D1 の行・Monitors の条件に出ている名前のまま）。

### 4. 許可リストの中身（今のログ）
今のログを、名前・項目・重さを変えずに載せる。実装PRで、この表と `LOG_EVENTS` を同じにする。表にない項目を足すときは、この仕様書（または、その機能の仕様書と、この表）を同じPRで直す。

| event | 重さ | 項目（型。`?` は出さないことがある、`null` は null を許す） | 出すところ |
| --- | --- | --- | --- |
| `user_withdrew` | info | なし | identity/application/withdrawal.ts |
| `withdrawal_retry_failed` | warn | `error`（errorName） | 同上 |
| `withdrawal_calendar_abandoned` | warn | `step`（enum）、`reason`（enum）、`kid?`（label、null。復号の失敗のときだけ） | calendar/application/connections.ts（T-16 決定事項12） |
| `avatar_url_key_invalid` | log | なし | identity/application/avatar.ts |
| `avatar_cleanup_failed` | log | `name`（errorName） | 同上 |
| `login_failed` | warn | `provider`（enum）、`reason`（enum：`LoginFailed` の理由と `unexpected`） | identity/application/auth.ts |
| `refresh_token_reuse` | warn | `sessionId`（uuid） | 同上 |
| `outbox_dispatch_capped` | log | `reason`（`count`・`time`）、`sent`（count） | jobs/dispatch.ts |
| `cron_step_failed` | warn | `step`（enum）、`name`（errorName） | 同上 |
| `cleanup_capped` | log | `step`（enum）、`count`（count） | 同上 |
| `meetup_reminders_queued` | log | `queued`（count）、`skipped`（count） | invitation/application/meetupReminders.ts（T-110） |
| `job_failed`・`job_dead_lettered` | warn | `kind`（enum）、`type?`（enum）、`id?`（uuid）、`attempts`（count）、`error`（errorName） | jobs/consumer.ts |
| `notification_push_plain` | log | `kind`（enum。お知らせの種類と、朝のまとめの `morning_digest`（T-105））、`reason`（enum） | notification/application/delivery.ts |
| `notification_push_skipped` | log | `kind`、`reason`（enum） | 同上 |
| `notification_push_rejected` | log | `kind`（enum）、`status`（httpStatus） | 同上 |
| `notification_mail_global_limit` | log | `kind`（enum） | 同上 |
| `notification_mail_actor_limit` | log | `kind`（enum） | 同上（T-48「振る舞い 2.」） |
| `notification_mail_rejected` | log | `kind`（enum）、`code`（label。Resend は状態コードの文字列、Cloudflare は `E_…`・`invalid_argument`・`invalid_from`。T-60「2.」） | 同上 |
| `notification_mail_provider_limit` | log | `kind`（enum） | 同上 |
| `notification_delivered` | log | `kind`、`channel`、`outcome`（enum） | 同上 |
| `notification_morning_digest` | log | `outcome`（enum：`sent`・`no_push`・`nothing`・`late`・`duplicate`） | notification/application/morningDigest.ts（T-105） |
| `health_degraded` | warn | `reason`（enum。T-13「2.」の表） | http/health.ts |
| `rate_limit_skipped` | log | `group?`・`limiter?`（enum）、`reason`（`no_client_ip`・`no_binding`・`error`）、`name?`（errorName） | http/rateLimit.ts、app.ts |
| `rate_limited` | log | `group`（enum） | http/rateLimit.ts、contact/routes.ts |
| `link_preview_fetch` | log | `outcome`（enum）、`status?`（httpStatus）、`name?`（errorName） | link-preview/application/fetchPreview.ts |
| `link_preview_skipped` | log | `reason`（enum） | 同上 |
| `link_preview_cleanup_failed` | log | `name`（errorName） | link-preview/application/previews.ts |
| `wish_suggest_config_invalid`・`wish_suggest_global_limit` | log | なし | wish/application/suggestions.ts |
| `wish_suggest_call` | log | `outcome`（enum）、`reason`・`stopReason`（enum、null）、`status`（httpStatus、null）、`model`（label）、`inputTokens`・`outputTokens`・`cacheReadTokens`・`cacheWriteTokens`・`searches`（count、null）、`candidates`（count）、`dropped`（enumCounts、null）、`fallback`（enum。`none`・`used`。T-76）、`ms`（count） | 同上 |
| `landing_count_failed`・`signup_count_failed` | log | `name`（errorName） | analytics/application/counts.ts（T-83） |
| `funnel_count_failed` | log | `name`（errorName） | analytics/application/counts.ts（T-85） |
| `admin_access_denied` | info | `reason`（enum：`no_config`・`no_token`・`invalid_token`・`not_allowed`） | admin/http/handler.ts（T-118） |
| `report_delivered_after_withdrawal`・`contact_delivered_after_withdrawal` | warn | `id`（uuid） | contact/application/report.ts・deliver.ts |
| `unhandled_error` | error | `requestId`（uuid）、`name`（errorName） | app.ts |
| `client_error` | warn | `kind`・`name`・`route`（enum。`packages/shared` の `CLIENT_ERROR_KINDS`・`CLIENT_ERROR_NAMES`・`CLIENT_ERROR_ROUTES`）、`appVersion`（appVersion） | http/clientErrors.ts（T-18） |
| `client_error_dropped` | warn | なし | 同上 |
| `calendar_connect_failed` | `reason` が `unexpected` なら error、ほかは log | `reason`（enum）、`name?`（errorName） | calendar/routes.ts、calendar/application/connections.ts |
| `calendar_connected` | log | `provider`（enum） | calendar/application/connections.ts |
| `calendar_revoke_skipped` | log | `kid?`（label、null） | 同上 |
| `calendar_decrypt_failed` | log | `kid`（label、null） | 同上 |
| `calendar_reauth_required` | log | `provider`（enum） | 同上 |
| `calendar_sync_assign_full` | log | `assigned`（count） | calendar/application/sync.ts |
| `calendar_sync_held` | log | `count`（count） | 同上 |
| `log_event_unknown`・`log_failed` | warn | なし | shared/log/log.ts（上の「1.」「2.」） |

- `stopReason` は Anthropic の応答の値。今の SDK のベータの型（`BetaStopReason`。T-76 でベータの `messages.stream` にした）にある値（`end_turn`・`max_tokens`・`stop_sequence`・`tool_use`・`pause_turn`・`compaction`・`refusal` など）を並べ、知らない値は「2.」のとおり落とす。
- enum の値の一覧は実行時の定数（上の「enum の定数」）から作るので、この表には並べない（`reason` の値など、定数がないものは `events.ts` に並べる）。
- `rate_limit_skipped` の `limiter` は `RateLimiterName`（`apps/api/src/env.ts`）と同じ値（`RL_PUBLIC`・`RL_USER`・`RL_CLIENT_ERRORS_IP`・`RL_CLIENT_ERRORS_GLOBAL`）。`RATE_LIMIT_GROUPS` には画面のエラーの受け口の `client_errors` も入る（T-18）。

### 5. 名前の決まり（これから足すログ）
- `event`：小文字の英数字と `_`（`^[a-z][a-z0-9_]{2,63}$`）。「何が・どうした」の順（`calendar_connected`、`notification_mail_rejected`）。今の名前は変えない。
- 項目：小文字で始まる camelCase。例外の名前は `name` にする（今の `job_failed`・`job_dead_lettered`・`withdrawal_retry_failed` の `error` は変えない。決めたこと1）。
- 共通の項目は `event` だけ。`requestId` は、要求の中で起きた想定外の例外（`unhandled_error`）にだけ付ける（今のまま）。ほかのログに自動で付けることはしない（決めたこと3）。
- ログを足すときは、`LOG_EVENTS` に1行足し、その機能の仕様書のログの欄と、上の「4.」の表を同じPRで直す。Monitors で数えたいものは T-13「4.」にも足す。

### 6. 置き換え
- 実装PR1つで、35か所の `console.*` と2つの `log()` をすべて `logEvent` に置き換え、2つの `log()` は消す。
- 出力は変えない（同じ `event`・同じ項目・同じ重さ。項目の並びだけは許可リストの順になる）。今の単体テストは `console.log`・`console.warn` などを `vi.spyOn` で見て JSON を読んでいるので、そのまま通ることで確かめる。
  - 項目の並びに頼るテスト（本文の文字列を丸ごと比べるもの）があれば、`JSON.parse` して比べる形に直す。
- `apps/api/src/e2e/` も対象にする（今は `console` がない）。
- `job_failed`・`job_dead_lettered` は、今のとおり第1引数を式で選ぶ（`logEvent(message.attempts > MAX_RETRIES ? "job_dead_lettered" : "job_failed", …)`。`jobs/consumer.ts`）。式の型が `LOG_EVENTS` のキーの union になるので、型チェックはそのまま効く。

### 7. lint
- `eslint.config.js` に、`apps/api/src/**/*.ts` を対象に次の2つを足す（決めたこと5）。
  - `no-restricted-globals: ["error", "console"]`：`console.log(...)` だけでなく、`const c = console` のように `console` を値として使うところも止める（`no-console` は `console.x()` の形しか見ないので使わない）。
  - `no-restricted-properties`：`globalThis.console` と `self.console`（Workers では `self` もグローバル）を止める。`globalThis["console"]` のような文字列の書き方も、この規則で止まる。
  - 除くもの：`apps/api/src/shared/log/log.ts`、テスト（`**/*.test.ts`）。
- 今の `no-restricted-syntax`（zod の読み方）と `no-restricted-imports`（E2E 用のコード）の設定は変えない（同じ規則を別のブロックで上書きしない）。
- lint の外のすり抜け（`eslint-disable` のコメント）は、PR のレビューで見る（`security-reviewer`。下の「実装PRで書き換える仕様書と文書」）。

## 認可と秘匿
- 閲覧者IDの使い方：変えない（API を足さない）。
- 他人のデータに届かないことの保証：API を足さないので、既存の「他人のIDでは取得できない」テストがそのまま通ることで確かめる。
- 区別させない応答：変えない。応答の形・項目・エラーは変えない。
- ログ：出してよいのは「3.」の型の値だけ。利用者ID・表示名・メールアドレス・IP・User-Agent・URL・トークン・カレンダーの認証情報・予定の中身・ひとこと・例外のメッセージとスタックは、どの `event` の許可リストにも入れない。利用者ID を出さないのは今のまま（T-13「9.」）。
- `refresh_token_reuse` の `sessionId` と `job_*` の `id` は、今も出している内部のID（UUID）。利用者を直接は表さず、D1 の行を引くためだけに使う（T-13「8.」「9.」）。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] ロガー：許可リストの項目だけが、`event` を先頭にした1行の JSON で、許可リストの重さ（`console.log`・`info`・`warn`・`error`）で出る
- [x] ロガー：許可リストにない項目（`email`・`token`・`url`・`userId`・`message`・`ip`・`userAgent`・`body`）を渡すと出ない。`rejectedFields` に落とした数が出て、落とした項目の名前は出ない
- [x] ロガー：型に合わない値は、その項目だけが落ちる（enum にない文字列・メールアドレスの形の文字列、UUID でない `id`、負の数・小数・文字列の数・`BigInt`、1〜99 や600以上の `status`（0 は許す）、64文字を超える・空白を含む `label`、キーが決まった値でない `enumCounts`、オブジェクトや配列）
- [x] ロガー：`requestId` は UUID なら出て、`X-Request-Id` で送れる UUID でない文字列（`tanaka_example_com` など）は落ちる
- [x] ロガー：`errorName` に合わない例外の名前は `unknown` になる
- [x] ロガー：`null` は許した項目だけで出る。`undefined` の項目は出ない
- [x] ロガー：`calendar_connect_failed` は `reason: "unexpected"` で `console.error`、ほかの `reason` で `console.log`
- [x] ロガー：許可リストにない `event` は `{"event":"log_event_unknown"}` だけが出て、渡した名前は出ない
- [x] ロガー：検査の途中で例外が起きる値（読むと例外を投げる getter、キーを読むと例外を投げる Proxy）でも例外を投げず（`console` が例外を投げても投げない）、`{"event":"log_failed"}` だけが出る
- [x] ソースを読むテスト：`LOG_EVENTS` のどの `event` も、`apps/api/src`（テストと、許可リストを置く `shared/log/` を除く）のどこかで、`logEvent(` の第1引数の中に `"<名前>"` の文字列として現れる（`logEvent\([^;]*?"<名前>"` で探す。`job_failed`・`job_dead_lettered` のように第1引数を三項演算子で選ぶところも当たり、problem の code に同じ名前がある `rate_limited` の消し忘れにも気づける）。使わなくなった `event` を許可リストに残さない。`log_event_unknown`・`log_failed` を除く。ソースは `import.meta.glob` の `?raw` で読む（Workers のランタイムで使えなければ、`vitest.config.ts` の `define` で渡す。今の `__WAF_TF__` と同じ）
- [x] 定数：Monitors と手順書が本文で絞る値が定数に入っている。`CRON_STEPS` に、手順書（docs/runbooks/monitoring.md）1-3 の `cleanup_capped_minutely`・`cleanup_capped_15min` の行から読んだ `step` の名前が、すべて入っている（名前は手で並べず、手順書から読む。`cleanup_audit_events`（T-63）を含む。T-71「振る舞い 4.」）。`OUTBOX_TYPES` に、手順書 2. の `job_dead_lettered` の `type`（`ContactMessageSubmitted`）。`RATE_LIMIT_GROUPS` に `contact_messages`・`reports`・`ring_lookup`（T-38）・`link_invite_lookup`（T-37）
- [x] 定数：ソースの `INSERT INTO outbox` に直接書いた `type` の名前（`'FriendshipEstablished'` など。`OutboxType` の型を通らない）が、すべて `OUTBOX_TYPES` に入っている
- [x] 定数：`cron_step_failed`・`cleanup_capped` の `step`、`job_failed` の `type`、`rate_limited` の `group` が、定数の値で落ちずに出る（今の値を1つずつ通す）
- [x] lint の設定：ESLint の `calculateConfigForFile` で、`apps/api/src` のファイルに `no-restricted-globals`（`console`）と `no-restricted-properties`（`globalThis.console`・`self.console`）が `error` で効き、`shared/log/log.ts` とテストでは効かない。`lintText` で `console.log(1)`・`const c = console`・`globalThis.console.log(1)`・`globalThis["console"]`・`self.console` が、どれもエラーになる（`scripts/ci` のテストと同じ node のプロジェクトに置く）
- [x] 置き換え：今のログのテスト（T-12・T-13・T-16・T-17・T-24・T-27・T-29 など）が、手を入れずに通る（並びに頼るものは `JSON.parse` の形に直し、UUID でない仮の `id` は UUID に直してから）。consumer のログを見るテスト（`calendar.test.ts`）は、`rejectedFields` が出ないことも確かめる

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。利用者の画面と API の応答は変わらない。

## 実装PRで書き換える仕様書と文書
- docs/specs/T-13-monitoring.md「3.」：「これから足すログも、この分け方に従う」に、重さは `LOG_EVENTS` で決めることと、この仕様書への参照を足す。
- docs/specs/T-12-data-growth.md「ログの一覧」：この仕様書の「4.」への参照を足す。
- docs/specs/T-18-client-errors.md「1.」（下書き）：`client_error` と `client_error_dropped` の `console.warn(JSON.stringify(...))` を `logEvent` に直す。`appVersion`（`^([0-9a-f]{7,12}|\d{12})$`）の型は、T-18 の実装PRでこの仕様書の「3.」の表に1行足す、と書く。T-18 で足す回数の上限の `client_errors` は `RATE_LIMIT_GROUPS` に足す、とも書く（開いている仕様書PR #254 も T-18 を書き換えているので、先にマージされた方に合わせる）。
- `.claude/agents/security-reviewer.md`：差分に `console` の直接の利用や、許可リストにない項目の追加がないかを見る、を1行足す。
- CLAUDE.md「セキュリティ」：「API のログは `apps/api/src/shared/log/` の `logEvent` だけで出す。出す項目は許可リスト（docs/specs/T-64-log-allowlist.md）に足す」を1行足す。
- `.claude/skills/new-api-endpoint/SKILL.md` のチェックリスト：ログを足すときは許可リストに足す、を1行足す。
- 書き換えた日と T-64 を、それぞれの変更履歴に足す。

## スコープ外
- 画面（`apps/web`）のログ。画面のエラーは T-18 で API に送り、API の側でこのロガーを通る。
- `apps/api/scripts/` などのビルドと検査のスクリプト（Node で手元と CI で動き、Workers のログに出ない）。
- 今の `event` の名前と項目の名前を揃え直すこと（決めたこと1）。
- `requestId` をすべてのログに自動で付けること（決めたこと3。`AsyncLocalStorage` を使い、要求の外（Cron・Queue）との違いとテストの書き直しが増えるので、別のタスクにする）。
- Workers Issues に上がる例外の要約・スタック・要求の URL（アプリのログを通らない。T-13「4.」の確かめ方のまま）。
- 呼び出しのログ（T-06 決定事項14 で切っている）。
- 監査ログ（#41）、ログを7日より長く残す仕組み（T-13 のスコープ外のまま）。
- `log_event_unknown`・`log_failed`・`rejectedFields` を Monitors で数えること（出たら単体テストの漏れ。T-13「4.」の表を直すときに足すかを決める）。

## 確認事項（合意前に解消する）
- （解消）`kid` の形：`secretKid` は、保存した値（`v1.<鍵のID>.…`）の2つ目の区切りを返す。鍵のIDは `CALENDAR_TOKEN_KEYS` のキー（例：`cal-1`）で、`label` の形に入る。形に合わないときは「2.」のとおり落ちる。
- （解消）`import.meta.glob` の `?raw` は `@cloudflare/vitest-pool-workers` で使える（`define` は使わない）。型は `apps/api/test/raw.d.ts` に足した。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-28 | 初版 | #87 |
| 2026-11-28 | タスク番号を T-62 から T-64 に変えた。判断してほしいことの回答を「決めたこと」に移した。`enum` を実行時の定数から作り、今はない `CRON_STEPS`・`OUTBOX_TYPES`・`RATE_LIMIT_GROUPS`（`contact_messages`・`reports` を足す）を実装PRで作ることにした。ソースを読むテストを `"<名前>"` の文字列が現れることにし、`console` の語を探すテストをやめて lint を `no-restricted-globals`・`no-restricted-properties` にした。書き換える文書に T-18 の `client_error_dropped`・`appVersion` の型と `security-reviewer` を足した。確認事項から ID の形を消した（すべて `crypto.randomUUID()`） | 仕様書PRのレビュー（#251） |
| 2026-11-28 | `httpStatus` に 0（送る前に断ったとき。今の `notification_push_rejected` が出している）を足した。3つの定数の置き場所を、import が輪にならないファイル（`jobs/cronSteps.ts`・`shared/outbox/types.ts`・`http/rateLimitGroups.ts`）にした。`BigInt` は型に合わない値として落ちる（`log_failed` にはならない）ことをテスト計画に書いた。確認事項を解消した | T-64 実装PR |
| 2026-11-29 | テスト計画の「置き換え」に、UUID でない仮の `id` を UUID に直すことと、`calendar.test.ts` で `rejectedFields` が出ないことを確かめることを書いた。ソースを読むテストを `logEvent(` の第1引数の中で探す形にした。`INSERT INTO outbox` に直接書いた `type` が `OUTBOX_TYPES` に入っていることを確かめるテストを足した。AI 提案のモデルの ID の上限を `label` と同じ64文字にした（T-29 も直した） | 実装PRのレビュー（#263） |
| 2026-11-29 | 表に `notification_mail_actor_limit` を足し、`CRON_STEPS` に `cleanup_daily_counts` を足した | T-48 実装PR（docs/specs/T-48-prelaunch-holes.md） |
| 2026-11-29 | 手順書の `cleanup_capped_minutely` の step の並びに、T-38 の `cleanup_rings` を足した | T-48 実装PR（main の T-38 を取り込んだとき。docs/specs/T-38-ring-link.md） |
| 2026-11-29 | 定数に `cleanup_link_invites`（`CRON_STEPS`）と `link_invite_lookup`（`RATE_LIMIT_GROUPS`）を足した。main に入った T-38 の `cleanup_rings`・`ring_lookup` も確かめの一覧に足した | T-37 実装PR（docs/specs/T-37-invite-from-invitation.md） |
| 2026-11-29 | 「3.」の値の型に `appVersion`、「4.」に `client_error`・`client_error_dropped` を足した。`rate_limit_skipped` の `limiter` に `RL_CLIENT_ERRORS_IP`・`RL_CLIENT_ERRORS_GLOBAL`、`RATE_LIMIT_GROUPS` に `client_errors` を足したことを書いた | T-18 実装PR（docs/specs/T-18-client-errors.md） |
| 2026-11-29 | `wish_suggest_call` に `fallback` を足し、`stopReason` の値にベータの `compaction` を足した | T-76 実装PR（docs/specs/T-76-wish-connect-place.md「ログ」） |
| 2026-11-29 | `withdrawal_calendar_abandoned` を足し、使わなくなった `calendar_delete_skipped` を消した | T-16 決定事項12 の実装（pryusei/kokohima-app#113） |
| 2026-11-30 | 「4.」に `landing_count_failed`・`signup_count_failed` を足した | T-83 実装PR（docs/specs/T-83-landing-source-count.md「振る舞い 3.」「4.」） |
| 2026-12-01 | 「4.」に `funnel_count_failed` を足した | T-85 実装PR（docs/specs/T-85-signup-funnel.md 決めたこと4） |
| 2026-12-02 | 定数のテストの `CRON_STEPS` の項を、手順書の2つの行から読んだ名前で確かめる形に書き直した | T-71 実装PR（docs/specs/T-71-cleanup-monitor-lists.md「振る舞い 4.」） |
| 2026-12-05 | 表に `notification_morning_digest` を足し、プッシュのログの `kind` に `morning_digest` を足した。`CRON_STEPS` に `queue_morning_digests`、`OUTBOX_TYPES` に `MorningDigestDue` を足した | T-105 実装PR（docs/specs/T-105-morning-digest.md） |
| 2026-12-05 | 表に `meetup_reminders_queued` を足した。お知らせの種類に `meetup_reminder`、`CRON_STEPS` に `queue_meetup_reminders`、`OUTBOX_TYPES` に `MeetupReminderDue` を足した | T-110 実装PR（docs/specs/T-110-meetup-reminder.md） |
| 2026-12-11 | 「4.」に `admin_access_denied` を足した | T-118 実装PR（docs/specs/T-118-admin-dashboard.md 決めたこと4） |
