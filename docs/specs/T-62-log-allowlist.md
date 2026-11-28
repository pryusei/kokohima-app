# T-62 仕様書：ログの許可リスト（共通のロガー）

- 状態：下書き
- タスク票：docs/tasks/T-62-log-allowlist.md
- 関係する要件：NF-02・NF-03（監視）、CLAUDE.md「セキュリティ」（ログとエラーメッセージに、個人情報・トークン・カレンダーの認証情報を出さない）
- 関係する issue：pryusei/kokohima-app#87
- 関係する仕様書：T-13（docs/specs/T-13-monitoring.md「3.」ログの重さ、「4.」アラートの一覧）、T-12（docs/specs/T-12-data-growth.md「ログの一覧」）、T-18（docs/specs/T-18-client-errors.md「1.」。下書き）、T-06（決定事項14。呼び出しのログを切っている）

## 概要
- 今の API のログは、`apps/api/src` の18のファイルにある35か所の `console.*` が、それぞれ `JSON.stringify({ event, ... })` を組み立てている（ほかに、ファイルの中の小さな関数 `log()` が2つ。`notification/application/delivery.ts` と `calendar/application/connections.ts`）。
- 出してよい項目は、各仕様書に「ひとこと・URL・トークン・メールアドレスなどを出さない」と個別に書いてあるだけで、コードには決まりがない。新しいコードが個人情報やトークンを出しても、テストやレビューで機械的に見つけられない。
- この仕様書では、次の4つを決める。
  1. **ロガー**：`event` ごとに、出してよい項目の名前と値の型を1か所（許可リスト）に書き、それ以外を落とす共通の関数 `logEvent`。
  2. **置き換え**：今の35か所と2つの `log()` を、出力を変えずに `logEvent` に置き換える。
  3. **lint**：`apps/api/src` で `console` の直接の利用を止める（ロガーとテストを除く）。
  4. **テスト**：落とすことの単体テストと、ソースに `console` が残っていないことを確かめるテスト。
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
- 落とした項目があったら、`rejectedFields`（落とした数。項目の名前は出さない）を末尾に足す。判断してほしいこと2。
- `undefined` の項目は出さない（今の `JSON.stringify` と同じ）。`null` は、許可リストで「`null` を許す」とした項目だけ出す（今の `wish_suggest_call` が `null` を出している）。

### 3. 値の型
出してよい値は、ID・決まった値（enum）・数・いくつかの決まった形だけにする。自由な文字列（例外のメッセージ、URL、本文、名前、メールアドレス、IP、User-Agent、トークン）を入れられる型は作らない。

| 型 | 決まり | 使う項目の例 |
| --- | --- | --- |
| `uuid` | 小文字の UUID（`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`） | `sessionId`、`id`（outbox の行・お知らせ・受付番号）、`requestId` |
| `enum` | 許可リストに並べた値のどれか。コードに定数や union の型があるもの（定期処理の `step`、outbox の `type`、お知らせの `kind`、回数の上限の `group` など）は、その定数から作る | `reason`、`kind`、`type`、`step`、`provider`、`outcome`、`channel`、`group`、`limiter`、`stopReason` |
| `count` | 0以上の整数（`Number.isSafeInteger`） | `sent`、`count`、`assigned`、`attempts`、`inputTokens`、`candidates`、`ms` |
| `httpStatus` | 100〜599 の整数 | `status` |
| `errorName` | 例外の名前（`^[A-Za-z][A-Za-z0-9_]{0,63}$`）か `unknown` | `name`、`error` |
| `label` | 設定から来る短い記号（`^[A-Za-z0-9._-]{1,64}$`）。使ってよい項目は許可リストで決めた2つだけ | `model`（AI 提案のモデル名）、`kid`（鍵のID） |
| `enumCounts` | キーが決まった値、値が `count` のオブジェクト | `dropped`（AI 提案で捨てた候補の、理由ごとの数） |

- `requestId` は `uuid` だけを許す。Hono の `requestId` ミドルウェアは、要求の `X-Request-Id`（英数字・`_`・`-`・`=` の255文字まで）をそのまま使うので、利用者が送った文字列がログに入りうるため。UUID でない `requestId` は落とす（応答の `X-Request-Id` は変えない）。判断してほしいこと3。
- `errorName` に合わない例外の名前は、落とさずに `unknown` にする（今の `e instanceof Error ? e.name : "unknown"` と同じ）。

### 4. 許可リストの中身（今のログ）
今のログを、名前・項目・重さを変えずに載せる。実装PRで、この表と `LOG_EVENTS` を同じにする。表にない項目を足すときは、この仕様書（または、その機能の仕様書と、この表）を同じPRで直す。

| event | 重さ | 項目（型。`?` は出さないことがある、`null` は null を許す） | 出すところ |
| --- | --- | --- | --- |
| `user_withdrew` | info | なし | identity/application/withdrawal.ts |
| `withdrawal_retry_failed` | warn | `error`（errorName） | 同上 |
| `avatar_url_key_invalid` | log | なし | identity/application/avatar.ts |
| `avatar_cleanup_failed` | log | `name`（errorName） | 同上 |
| `login_failed` | warn | `provider`（enum）、`reason`（enum：`LoginFailed` の理由と `unexpected`） | identity/application/auth.ts |
| `refresh_token_reuse` | warn | `sessionId`（uuid） | 同上 |
| `outbox_dispatch_capped` | log | `reason`（`count`・`time`）、`sent`（count） | jobs/dispatch.ts |
| `cron_step_failed` | warn | `step`（enum）、`name`（errorName） | 同上 |
| `cleanup_capped` | log | `step`（enum）、`count`（count） | 同上 |
| `job_failed`・`job_dead_lettered` | warn | `kind`（enum）、`type?`（enum）、`id?`（uuid）、`attempts`（count）、`error`（errorName） | jobs/consumer.ts |
| `notification_push_plain` | log | `kind`（enum）、`reason`（enum） | notification/application/delivery.ts |
| `notification_push_skipped` | log | `kind`、`reason`（enum） | 同上 |
| `notification_push_rejected` | log | `kind`（enum）、`status`（httpStatus） | 同上 |
| `notification_mail_global_limit` | log | `kind`（enum） | 同上 |
| `notification_mail_rejected` | log | `kind`（enum）、`status`（httpStatus） | 同上 |
| `notification_delivered` | log | `kind`、`channel`、`outcome`（enum） | 同上 |
| `health_degraded` | warn | `reason`（enum。T-13「2.」の表） | http/health.ts |
| `rate_limit_skipped` | log | `group?`・`limiter?`（enum）、`reason`（`no_client_ip`・`no_binding`・`error`）、`name?`（errorName） | http/rateLimit.ts、app.ts |
| `rate_limited` | log | `group`（enum） | http/rateLimit.ts、contact/routes.ts |
| `link_preview_fetch` | log | `outcome`（enum）、`status?`（httpStatus）、`name?`（errorName） | link-preview/application/fetchPreview.ts |
| `link_preview_skipped` | log | `reason`（enum） | 同上 |
| `link_preview_cleanup_failed` | log | `name`（errorName） | link-preview/application/previews.ts |
| `wish_suggest_config_invalid`・`wish_suggest_global_limit` | log | なし | wish/application/suggestions.ts |
| `wish_suggest_call` | log | `outcome`（enum）、`reason`・`stopReason`（enum、null）、`status`（httpStatus、null）、`model`（label）、`inputTokens`・`outputTokens`・`cacheReadTokens`・`cacheWriteTokens`・`searches`（count、null）、`candidates`（count）、`dropped`（enumCounts、null）、`ms`（count） | 同上 |
| `report_delivered_after_withdrawal`・`contact_delivered_after_withdrawal` | warn | `id`（uuid） | contact/application/report.ts・deliver.ts |
| `unhandled_error` | error | `requestId`（uuid）、`name`（errorName） | app.ts |
| `calendar_connect_failed` | `reason` が `unexpected` なら error、ほかは log | `reason`（enum）、`name?`（errorName） | calendar/routes.ts、calendar/application/connections.ts |
| `calendar_connected` | log | `provider`（enum） | calendar/application/connections.ts |
| `calendar_revoke_skipped` | log | `kid?`（label、null） | 同上 |
| `calendar_decrypt_failed` | log | `kid`（label、null） | 同上 |
| `calendar_reauth_required` | log | `provider`（enum） | 同上 |
| `calendar_delete_skipped` | log | なし | 同上 |
| `calendar_sync_assign_full` | log | `assigned`（count） | calendar/application/sync.ts |
| `calendar_sync_held` | log | `count`（count） | 同上 |
| `log_event_unknown`・`log_failed` | warn | なし | shared/log/log.ts（上の「1.」「2.」） |

- `stopReason` は Anthropic の応答の値。今の SDK の型にある値（`end_turn`・`max_tokens`・`stop_sequence`・`tool_use`・`pause_turn`・`refusal` など）を並べ、知らない値は「2.」のとおり落とす。
- enum の値の一覧はコードの定数から作るので、この表には並べない（`reason` の値など、定数がないものは `events.ts` に並べる）。

### 5. 名前の決まり（これから足すログ）
- `event`：小文字の英数字と `_`（`^[a-z][a-z0-9_]{2,63}$`）。「何が・どうした」の順（`calendar_connected`、`notification_mail_rejected`）。今の名前は変えない。
- 項目：小文字で始まる camelCase。例外の名前は `name` にする（今の `job_failed`・`job_dead_lettered`・`withdrawal_retry_failed` の `error` は変えない。判断してほしいこと1）。
- 共通の項目は `event` だけ。`requestId` は、要求の中で起きた想定外の例外（`unhandled_error`）にだけ付ける（今のまま）。ほかのログに自動で付けることはしない（判断してほしいこと3）。
- ログを足すときは、`LOG_EVENTS` に1行足し、その機能の仕様書のログの欄と、上の「4.」の表を同じPRで直す。Monitors で数えたいものは T-13「4.」にも足す。

### 6. 置き換え
- 実装PR1つで、35か所の `console.*` と2つの `log()` をすべて `logEvent` に置き換え、2つの `log()` は消す。
- 出力は変えない（同じ `event`・同じ項目・同じ重さ。項目の並びだけは許可リストの順になる）。今の単体テストは `console.log`・`console.warn` などを `vi.spyOn` で見て JSON を読んでいるので、そのまま通ることで確かめる。
  - 項目の並びに頼るテスト（本文の文字列を丸ごと比べるもの）があれば、`JSON.parse` して比べる形に直す。
- `apps/api/src/e2e/` も対象にする（今は `console` がない）。

### 7. lint
- `eslint.config.js` に、`apps/api/src/**/*.ts` を対象に `no-console: "error"` を足す。
  - 除くもの：`apps/api/src/shared/log/log.ts`、テスト（`**/*.test.ts`）。
- `no-console` は `console.log(...)` の形だけを見る。`globalThis.console`・`const c = console` などのすり抜けは、下の「テスト計画」のソースを読むテストで止める。

## 認可と秘匿
- 閲覧者IDの使い方：変えない（API を足さない）。
- 他人のデータに届かないことの保証：API を足さないので、既存の「他人のIDでは取得できない」テストがそのまま通ることで確かめる。
- 区別させない応答：変えない。応答の形・項目・エラーは変えない。
- ログ：出してよいのは「3.」の型の値だけ。利用者ID・表示名・メールアドレス・IP・User-Agent・URL・トークン・カレンダーの認証情報・予定の中身・ひとこと・例外のメッセージとスタックは、どの `event` の許可リストにも入れない。利用者ID を出さないのは今のまま（T-13「9.」）。
- `refresh_token_reuse` の `sessionId` と `job_*` の `id` は、今も出している内部のID（UUID）。利用者を直接は表さず、D1 の行を引くためだけに使う（T-13「8.」「9.」）。

## テスト計画

### 単体テスト（実装PRで必須）
- [ ] ロガー：許可リストの項目だけが、`event` を先頭にした1行の JSON で、許可リストの重さ（`console.log`・`info`・`warn`・`error`）で出る
- [ ] ロガー：許可リストにない項目（`email`・`token`・`url`・`userId`・`message`・`ip`・`userAgent`・`body`）を渡すと出ない。`rejectedFields` に落とした数が出て、落とした項目の名前は出ない
- [ ] ロガー：型に合わない値は、その項目だけが落ちる（enum にない文字列・メールアドレスの形の文字列、UUID でない `id`、負の数・小数・文字列の数、100未満や600以上の `status`、64文字を超える・空白を含む `label`、キーが決まった値でない `enumCounts`、オブジェクトや配列）
- [ ] ロガー：`requestId` は UUID なら出て、`X-Request-Id` で送れる UUID でない文字列（`tanaka_example_com` など）は落ちる
- [ ] ロガー：`errorName` に合わない例外の名前は `unknown` になる
- [ ] ロガー：`null` は許した項目だけで出る。`undefined` の項目は出ない
- [ ] ロガー：`calendar_connect_failed` は `reason: "unexpected"` で `console.error`、ほかの `reason` で `console.log`
- [ ] ロガー：許可リストにない `event` は `{"event":"log_event_unknown"}` だけが出て、渡した名前は出ない
- [ ] ロガー：検査の途中で例外が起きる値（読むと例外を投げる getter、`BigInt`）でも例外を投げず、`{"event":"log_failed"}` だけが出る
- [ ] ソースを読むテスト：`apps/api/src` の `.ts`（テストと `shared/log/log.ts` を除く）に `console` という語がない（`import.meta.glob` の `?raw` で読む。Workers のランタイムで使えなければ、`vitest.config.ts` の `define` で渡す。今の `__WAF_TF__` と同じ）
- [ ] ソースを読むテスト：`LOG_EVENTS` のどの `event` も、`apps/api/src` のどこかで `logEvent("<名前>"` として使われている（使わなくなった `event` を許可リストに残さない。`log_event_unknown`・`log_failed` を除く）
- [ ] lint の設定：ESLint の `calculateConfigForFile` で、`apps/api/src` のファイルに `no-console` が `error` で効き、`shared/log/log.ts` とテストでは効かない（`scripts/ci` のテストと同じ node のプロジェクトに置く）
- [ ] 置き換え：今のログのテスト（T-12・T-13・T-16・T-17・T-24・T-27・T-29 など）が、手を入れずに通る（並びに頼るものは `JSON.parse` の形に直してから）

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。利用者の画面と API の応答は変わらない。

## 実装PRで書き換える仕様書と文書
- docs/specs/T-13-monitoring.md「3.」：「これから足すログも、この分け方に従う」に、重さは `LOG_EVENTS` で決めることと、この仕様書への参照を足す。
- docs/specs/T-12-data-growth.md「ログの一覧」：この仕様書の「4.」への参照を足す。
- docs/specs/T-18-client-errors.md「1.」（下書き）：`console.warn(JSON.stringify(...))` を `logEvent("client_error", ...)` に直し、`client_error` の項目（`kind`・`name`・`route`・`appVersion`。型は T-18 の表）を、T-18 を実装するときに許可リストに足すと書く。
- CLAUDE.md「セキュリティ」：「API のログは `apps/api/src/shared/log/` の `logEvent` だけで出す。出す項目は許可リスト（docs/specs/T-62-log-allowlist.md）に足す」を1行足す。
- `.claude/skills/new-api-endpoint/SKILL.md` のチェックリスト：ログを足すときは許可リストに足す、を1行足す。
- 書き換えた日と T-62 を、それぞれの変更履歴に足す。

## スコープ外
- 画面（`apps/web`）のログ。画面のエラーは T-18 で API に送り、API の側でこのロガーを通る。
- `apps/api/scripts/` などのビルドと検査のスクリプト（Node で手元と CI で動き、Workers のログに出ない）。
- 今の `event` の名前と項目の名前を揃え直すこと（判断してほしいこと1）。
- `requestId` をすべてのログに自動で付けること（判断してほしいこと3）。
- Workers Issues に上がる例外の要約・スタック・要求の URL（アプリのログを通らない。T-13「4.」の確かめ方のまま）。
- 呼び出しのログ（T-06 決定事項14 で切っている）。
- 監査ログ（#41）、ログを7日より長く残す仕組み（T-13 のスコープ外のまま）。
- `log_event_unknown`・`log_failed`・`rejectedFields` を Monitors で数えること（出たら単体テストの漏れ。T-13「4.」の表を直すときに足すかを決める）。

## 確認事項（合意前に解消する）
- ID がすべて UUID か：`job_*` の `id`（outbox の行、`notification_deliver` の `notificationId`）、受付番号、`sessionId` が `crypto.randomUUID()` で作られていることを実装PRで確かめる。違うものがあれば、その形の型を足してこの表を直す。
- `kid` の形：`secretKid` が返す鍵のIDが、設定で決めた短い記号（`label` の形）であることを実装PRで確かめる。
- `import.meta.glob` の `?raw` が `@cloudflare/vitest-pool-workers` で使えるか（使えなければ `define` で渡す）。

## 判断してほしいこと
1. **今の項目の名前の揺れを揃えるか**（例外の名前が `error` と `name`、回数の上限が `group` と `limiter`）
   - A：揃えない。これから足すログだけ `name` にする（推奨。Monitors は `event` だけで絞るので揃えても困らないが、T-13 の手順書と退避キューの調べ方が `error` を読むので、直す範囲が広がる。この PR は「出力を変えない置き換え」にしておく）
   - B：この実装PRで `name`・`group` に揃え、T-13 の仕様書と手順書も直す
2. **落とした項目があったことを、ログに残すか**
   - A：落とした数を `rejectedFields` で残す（推奨。名前は出さないので漏れず、Workers Logs で `rejectedFields` を探せば漏れに気づける）
   - B：黙って落とす（ログの形が今と完全に同じになる）
3. **`requestId` の扱い**
   - A：`unhandled_error` にだけ今のまま付け、UUID の形だけを許す（推奨。利用者が `X-Request-Id` で送った文字列がログに入らない。応答は変えない）
   - B：A に加えて、要求の中のすべてのログに `requestId` を自動で付ける（`AsyncLocalStorage`。障害の追いやすさは上がるが、要求の外（Cron・Queue）との違いと、テストの書き直しが増える。別のタスクにする）

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-28 | 初版 | #87 |
