# T-70 仕様書：募集の outbox の行の ID を UUID の形にそろえる

- 状態：下書き
- タスク票：docs/tasks/T-70-outbox-uuid.md
- 関係する要件：NF（ログに個人情報を出さない・運用で気づける）
- 関係する仕様書：T-05（docs/specs/T-05-broadcast.md。募集の作成の batch）、T-64（docs/specs/T-64-log-allowlist.md。ログの許可リストと値の型）、T-17（docs/specs/T-17-retention.md。outbox の保存期間）

## 決めたこと
持ち主の決定と、この仕様書で推奨として決めたもの。推奨のものは PR の「判断してほしいこと」に選択肢と一緒に書いた。返事がなければ推奨のとおり。

1. **募集の作成で書く `BroadcastSent` の outbox の行の ID を、ほかの outbox の行と同じ小文字の UUID の形にする**（持ち主の決定）。T-64 の値の型 `uuid`（`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`）はゆるめない。
2. **（推奨）ID は JS 側の `crypto.randomUUID()` で作り、同じ batch の文に bind する**（「1.」）。宛先ごとの `{ userId, id }` を JSON で渡し、SQL では `broadcast_recipients` と `json_each` を `user_id` で突き合わせて行を作る。ほかの outbox の行（`shared/outbox/schema.ts` の `outboxRow` など）と作り方がそろい、T-64 の「ID はすべて `crypto.randomUUID()`」という前提がそのまま正しくなる。
   > **判断してほしいこと**：ID をどこで作るか
   > - A（推奨）：JS 側で宛先の数だけ `crypto.randomUUID()` を作り、bind する。作り方がほかの行と同じで、UUID v4 の版と variant の桁も正しい。
   > - B：SQL の中で `randomblob` からハイフン入りの形に組み立てる（`printf` と `substr` で 8-4-4-4-12 にし、版の `4` と variant の桁も書く）。bind する値は増えないが、SQL だけ作り方が違うまま残り、版と variant を手で書く式が要る。
3. **`randomblob` で ID を作っているのは、この1か所だけ**（`git grep randomblob` で `apps/`・`packages/` を調べた。ほかの outbox の行と、ほかの表の ID はすべて JS 側の `crypto.randomUUID()` を bind している）。範囲はこの1か所にする。
4. **すでに書かれた行（ハイフンのない32桁の16進の ID）は直さない**（「3.」）。outbox の ID は `notifications.event_id` に写して二重の通知を防ぐ鍵に使っているため、書き換えると、処理中の行で同じお知らせが2回できうる。処理済みの行は7日（`processedOutboxDays`）、流れないままの通知だけの型の行は30日（`staleNotificationOutboxDays`）で消えるので、古い形の行は自然になくなる。
5. **古い形の行の `job_failed`・`job_dead_lettered` で `id` が落ち、`rejectedFields: 1` が出るのは受け入れる**（「3.」）。再試行は最大5回で、間隔は最長1時間なので、デプロイから数時間でおさまる。そのための例外の型や移行の処理は作らない。
6. **（推奨）`INSERT INTO outbox` の ID を SQL の乱数で作る書き方が戻らないよう、ソースを読む単体テストを足す**（「テスト計画」）。T-64 の `INSERT INTO outbox` の `type` を読むテスト（`shared/log/log.test.ts`）と同じ読み方にする。

## 概要
募集の作成（T-05）で宛先ごとに書く `BroadcastSent` の outbox の行だけ、ID を SQL の `lower(hex(randomblob(16)))`（ハイフンのない32桁の16進）で作っている。T-64 のログの許可リストでは `id` を `uuid` の型でしか出さないため、この行の処理が失敗したときの `job_failed`・`job_dead_lettered` で `id` が落ち、どの行が失敗したかを追えない。ID の作り方をほかの outbox の行と同じ `crypto.randomUUID()` にそろえる。

## API
変更なし。

## データ
- 表・列・マイグレーションの変更はない。
- `outbox.id` に入る値の形だけが変わる：募集の作成で書く `BroadcastSent` の行が、32桁の16進から小文字の UUID（`crypto.randomUUID()`）になる。
- すでにある行は書き換えない（決めたこと4）。

## 振る舞い
1. 作成の batch（`apps/api/src/invitation/infra/broadcastRepository.ts` の `insertBroadcast`）
   - アプリ側で、宛先（`row.recipientIds`）ごとに `crypto.randomUUID()` で ID を作り、`[{ userId, id }]` の JSON にして、`BroadcastSent` を書く文に bind する。
   - SQL は、今と同じく `broadcast_recipients WHERE broadcast_id = ?` から行を作り、`json_each` を `user_id` で突き合わせて ID を取る。募集の行がないとき（友達でない宛先・送信上限）は、今と同じく宛先の行も outbox の行もできない。
   - payload（`{ userId, broadcastId, actorId, occurredAt }`）、`type`、`created_at`、宛先ごとに1行であることは変えない。
   - 宛先は最大 `BROADCAST_MAX_RECIPIENTS` 人で、bind する JSON はそのぶんの大きさに収まる。
2. ログ
   - 新しく書く `BroadcastSent` の行の処理に失敗したとき、`job_failed`・`job_dead_lettered` に `id` が出て、`rejectedFields` は出ない。
   - T-64 の許可リスト・値の型（`uuid`）・`jobs/consumer.ts` の出し方は変えない。
3. 古い形の行
   - デプロイの前に書かれた行は、今のまま配送・通知される（`notifications.event_id` も32桁のまま）。
   - その行の処理に失敗したときは、今と同じく `id` が落ちて `rejectedFields: 1` が出る（決めたこと5）。保存期間（7日・30日）で消える。

## 認可と秘匿
- 閲覧者IDの使い方：変えない（募集者 ID・宛先の友達の判定は今の batch のまま）。
- 他人のデータに届かないことの保証：変えない。新しい API はない。
- 区別させない応答：変えない。ID は outbox の中だけで使い、応答には出ない。
- ログ：`id` に出るのは乱数の UUID だけで、利用者の ID や payload は出さない（T-64 のまま）。

## テスト計画

### 単体テスト（実装PRで必須）
- [ ] 正常系：募集を作ると、宛先ごとの `BroadcastSent` の行の `id` がすべて小文字の UUID の形（T-64 の `uuid` と同じ正規表現）で、互いに重ならない（`apps/api/src/invitation/broadcast.test.ts`）
- [ ] 正常系：payload・宛先ごとに1行・行の数（宛先100人で100行）は今のテストのまま通る
- [ ] 作成の404・429：募集の行ができないときは、今のとおり outbox の行もできない（今のテストがそのまま通る）
- [ ] ログ：`BroadcastSent` の行（新しい作り方の ID）の処理が失敗したとき、`job_failed` と `job_dead_lettered` に `id` が出て、`rejectedFields` が出ない（`handleBatch` に渡して確かめる。consumer のログを見る今のテスト（`apps/api/src/calendar/calendar.test.ts`）と同じ書き方で、`broadcast.test.ts` に置く。行は `insertBroadcast` で作る）
- [ ] ソースを読むテスト：`apps/api/src`（テストを除く）の `INSERT INTO outbox` の文に `randomblob` が現れない（`shared/log/log.test.ts` の、`INSERT INTO outbox` の `type` を読むテストと同じ読み方）
- [ ] 他人のIDでは取得・更新できない：API を足さないので新しいテストはない。今の募集のテストがそのまま通る

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。画面と API の振る舞いは変わらず、変わるのは outbox の中の ID の形とログだけで、単体テストで確かめられるため。

## スコープ外
- すでにある32桁の ID の行を書き換えること、そのための移行（決めたこと4）。
- 古い形の ID を通すために、ログの `uuid` の型をゆるめること（決めたこと1・5）。
- outbox のほかの行・ほかの表の ID の作り方（すでに `crypto.randomUUID()`。決めたこと3）。
- `rejectedFields` を Monitors で数えること（T-64 のスコープ外のまま）。

## 実装PRで直す文書
- docs/specs/T-05-broadcast.md：作成の batch の「3.」（outbox に宛先ごとに1行の `BroadcastSent`）に、ID を `crypto.randomUUID()` で作って bind することを書き足す。変更履歴に1行。
- `broadcastRepository.ts` の「行ごとの id は SQL の乱数で作る」のコメントを、新しい作り方に直す。
- この仕様書の状態と変更履歴。

## 確認事項（合意前に解消する）
- なし（ID をどこで作るかは、PR の「判断してほしいこと」。返事がなければ推奨の A）

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-29 | 作成 | T-64 実装PR（#263）のレビューで、`BroadcastSent` の行の ID が `uuid` の型に合わずログで落ちることがわかった |
