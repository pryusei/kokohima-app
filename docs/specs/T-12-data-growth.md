# T-12 仕様書：データの増加への備え（outbox・カレンダーの確認・ここ暇の検索・毎分の掃除）

- 状態：実装済み（実装PRマージ）
- タスク票：docs/tasks/T-12-data-growth.md
- タスクID：同じ日に別のタスク（docs/specs/T-12-release.md）も T-12 を使った。T-13 も監視とアラート（docs/specs/T-13-monitoring.md）が使い、そちらの仕様書がこのタスクを「T-12（データの増加への備え）」と参照しているため、T-12 のままにする（ファイル名で区別する）
- 関係する要件：F-06、NF-02、NF-03、NF-09。docs/specs/T-03-availability.md「過去の枠の掃除（Cron）」、docs/specs/T-06-calendar.md「定期の確認と自動取り消し」「outbox を Queues に流す」
- 関係する issue：pryusei/kokohima-app#38 の一部（処理済みの outbox と終わったここ暇の掃除）、#86（Cron の各処理の独立と失敗のログ）。#85（監視とアラート）に、この仕様書で足すログを引き継ぐ

## 概要
- いまの定期処理は、outbox を1分に100件までしか流せない。カレンダーの確認も15分に200人まで（1時間に800人）しか割り当てられない。利用者が増えると、通知と自動取り消しが遅れる。
- 処理済みの outbox の行と、終わったここ暇の行が消えずに増え続ける。ここ暇を探す SQL は、その人の過去の行まで毎回読む。
- 毎分の掃除の一部は、インデックスがないため表全体を読む。D1 は書き込みを1本で処理するので、ほかの書き込みを待たせる。
- 定期処理の1つが例外を投げると、後の処理（掃除を含む）が走らず、ログも出ない（#86）。掃除を足すので、あわせて直す。
- この仕様書では、上を直す。API・画面・応答の形は変えない。

## API
変更なし。

## データ
- マイグレーション `0011_data_growth.sql` で、インデックスを足す。表と列は変えない。
  - `ics_tokens (expires_at)`：期限切れのトークンの掃除（`DELETE ... WHERE expires_at <= ?`）に使う。
  - `notification_daily_counts (day)`：古い日の数の掃除（`DELETE ... WHERE day < ?`）に使う。主キー `(user_id, day, channel)` は先頭が `user_id` なので、この条件には使えない。
  - `link_previews (status, fetched_at)`・`link_previews (status, claimed_at)`：古い結果の行の掃除に使う。
- outbox の処理済みの行の掃除には、既存の `outbox_unprocessed (processed_at, created_at)` を使う。
- 終わったここ暇の掃除には、既存の `availabilities_starts (starts_at)` を使う（T-03 で掃除のために作ったもの）。
- 足したインデックスのぶん、行を足すときの書き込みが少し増える。どれも書き込みの少ない表なので受け入れる。

## 振る舞い

### 1. outbox を Queues に流す（T-06「outbox を Queues に流す」の変更）
- 1回の Cron の中で、「最大100件を読む → `sendBatch` → 処理済みにする」を繰り返す。
  - 読んだ件数が100件より少なければ、そこで終える（未処理の行がもうない）。
  - 繰り返しは最大10回とする。1分に流せるのは最大1000件（いまの10倍）になる。
  - 実行を始めてから20秒を過ぎたら、次の回に入らずに終える。次の Cron の実行（1分後）と重ならないようにするため。
- 1回分の手順（読む・送る・処理済みにする）と、「送ってから処理済みにする」「途中で止まっても次の実行で送り直す」は変えない。
- 打ち切ったときは、件数だけのログを出す（「5. 定期処理の独立とログ」）。
  - 10回で打ち切った（未処理の行が残っている見込み）：`{ event: "outbox_dispatch_capped", reason: "count", sent }`
    - 10回目でちょうど未処理の行がなくなった場合も出る（11回目の読み取りはしない）。1分に1000件に達したこと自体が見直しの目安なので、そのまま出す。
  - 20秒で打ち切った：`{ event: "outbox_dispatch_capped", reason: "time", sent }`
- 次の実行との重なり：20秒で打ち切った後も掃除が続くので、実行全体は20秒より長くなりうる。次の Cron の実行と重なり、同じ行を2回送ることがある。
  - これは今の「送ってから処理済みにする」でも起きうることで、consumer はどの処理も冪等なので結果は変わらない（T-06「二重に届くことは、consumer の冪等性で受ける」）。
- 同じ Cron の掃除で、`processed_at` が7日より前の行を消す。
  - 1回の実行で消すのは最大1000行（`DELETE FROM outbox WHERE id IN (SELECT id FROM outbox WHERE processed_at < ? LIMIT 1000)`）。
  - 未処理の行（`processed_at IS NULL`）は消さない。流す型がまだない行も残す（ほかのタスクで型を足したときに流すため）。
  - 7日にする理由：退避キューに入ったメッセージを調べるとき、元の行を見られるようにするため。退避キューの既定の保持期間（4日）より長くしておく。`AvailabilityCancelledByCalendar` の payload に入る時刻などの行動の情報は、7日で消える（T-06 決定事項12で先送りした掃除）。
  - 退避キューの調べ方と、outbox の行からのやり直し方は docs/runbooks/monitoring.md（T-13）。

### 2. カレンダーの確認の割り当て（T-06「定期の確認と自動取り消し」の変更）
- 15分ごとに割り当てる数の上限を、200人から1000人に上げる。1時間に確かめられるのは最大4000人分になる。連携している人が1000人までなら、1人あたりの間隔は15分のまま。
  - 1000人を超えると間隔が延びる（例：2000人なら約30分ごと）。そのときは上限を見直す（T-06 と同じ）。
  - 超えたことに気づけるよう、選んだ数が上限（1000）に達したら、件数だけのログを出す：`{ event: "calendar_sync_assign_full", assigned }`。
  - Google Calendar API の呼び出しは、15分に1000人で1分あたり約67回の freeBusy になる。
- 選ぶ SQL の並び替えを `ORDER BY last_synced_at` だけにする。
  - SQLite は昇順で NULL を先に並べるので、確認したことがない連携が先に選ばれる点は変わらない。
  - これで、インデックス `calendar_connections_sync (status, last_synced_at)` の順に読んで LIMIT で止まれる。いまの `ORDER BY last_synced_at IS NOT NULL, last_synced_at` では、並び替えのために対象の行を全部読む。
- Queue に送るのは、いままでどおり100件ずつの `sendBatch`。確認の権利（lease）と、確認そのものの手順は変えない。

### 3. ここ暇（手動の枠）の検索と掃除（T-03 の変更）
- 手動の枠は長さが最大24時間（T-03「24時間超は400」）。この性質を使って、範囲と重なる枠を探す SQL に開始日時の条件を足す。
  - 範囲 `[from, to)` と1分以上重なる枠は、必ず `from - 24時間 < starts_at < to` を満たす。この条件を、いまの重なりの条件に **足す**（置き換えない）。
  - これで、インデックス `availabilities_user_starts (user_id, starts_at, id)` の範囲だけを読む。結果は変わらない。
  - 対象：自分の一覧（`listMyManual`）、友達の空き（`visibleManual`）、自動取り消しの対象（`myManualWithCreatedAt`）、追加するときの重なりの判定（`insertManualWithinLimits` の `NOT EXISTS`）。
  - 追加するときの「未来の枠が100個まで」の数え方は、`ends_at > now` に `starts_at > now - 24時間` を足す。
  - 24時間は、ここ暇の長さの上限と同じ定数を使う。上限を変えるときは、この条件も一緒に変わる。
- 終わったここ暇の掃除を、毎分の Cron の掃除に足す。
  - `starts_at` が2日より前の行を消す。長さは最大24時間なので、どれも終わってから1日以上たっている。
  - 期間は「1日＋ここ暇の長さの上限」として決める（コードの `AVAILABILITY_RETENTION_MS`）。長さの上限を変えると、この期間も一緒に変わる。
  - 1回の実行で消すのは最大1000行。
  - 終わった枠は一覧・友達の空き・重なりの判定・自動取り消しのどれにも使わない（T-03「過去の枠は表示しない」）。消しても見え方は変わらない。
  - 誘い・募集・成立は、ここ暇の行を参照していない（時刻を自分で持つ）。消しても影響しない。
  - 匿名の集計（NF-08、#46）で、ここ暇の設定数を数える場合は、行が消える前（作ったとき）に数える必要がある。いまは集計の仕組みがないので、#46 に申し送る。

### 4. 毎分の掃除のインデックス
- 「データ」で足したインデックスを使う。掃除の SQL の条件と、1回に扱う数の上限は変えない。
- 台帳から参照されない画像を探す処理（`orphanImages`）は変えない。結果の行から画像を引く条件は `link_previews.image_id` の UNIQUE のインデックスで引ける。画像の台帳の行の数は、結果の行の数を超えない。

### 5. 定期処理の独立とログ（#86）
- `runScheduled` の毎分の処理（outbox を流す、各掃除）と15分ごとの割り当てを、1つずつ独立させる。
  - 各処理を個別に `try` で囲み、1つが例外を投げても、後の処理は走る。
  - `cleanupExpired` の中の掃除（連携の state、.ics のトークン、ログインの記録、セッションと更新用トークン、冪等キー、お知らせ、リンクのプレビュー、この仕様書で足す outbox とここ暇、T-17 で足す誘い・募集・招待リンク・くり返しの例外・流れないままの通知の記録）も、1つずつ独立させる。15分ごとの処理（T-17 で足す休眠にする・戻す・購読の掃除と、割り当て）も同じ。
- 失敗したら、構造化したログを1行出す：`{ event: "cron_step_failed", step, name }`。warn で出す（Monitors で数えて通知する。T-13「3.」）。
  - `step` は処理の名前。`dispatch_outbox`・`assign_syncs`・`cleanup_oauth_states`・`cleanup_ics_tokens`・`cleanup_login_records`・`cleanup_sessions`・`cleanup_idempotency_keys`・`cleanup_notifications`・`cleanup_link_previews`・`cleanup_avatars`（T-27）・`cleanup_outbox`・`cleanup_availabilities`・`heartbeat`（定期処理が動いた記録。docs/specs/T-13-monitoring.md「1.」）。T-17 で `cleanup_invitations`・`cleanup_broadcasts`・`cleanup_invite_links`・`cleanup_recurrence_exceptions`・`cleanup_stale_notification_outbox`（毎分）と `mark_dormant_connections`・`wake_dormant_connections`・`cleanup_push_subscriptions`（15分ごと）を足した（docs/specs/T-17-retention.md「9.」）。T-63 で `cleanup_audit_events`（毎分）を足した（docs/specs/T-63-audit-log.md「4.」）。T-37 で `cleanup_link_invites`（毎分。誘いのリンク）を足した。T-83 で `cleanup_landing_counts`（毎分）を足した（docs/specs/T-83-landing-source-count.md「振る舞い 5.」）。T-22 で `cleanup_wish_posts`、T-29 で `cleanup_wish_suggestion_attempts`（どちらも毎分）を、T-16 で `retry_withdrawals`（毎分。退会の後始末の取りこぼし）を足した。T-38 で `cleanup_rings`、T-68 で `cleanup_ring_left_members`・`cleanup_ring_link_issues`（どれも毎分。グループ）を足した（docs/specs/T-68-ring-group.md）。T-105 で `queue_morning_digests`（毎分。日本時間の7時台だけ朝のまとめを outbox に積む。`dispatch_outbox` の前）を足した（docs/specs/T-105-morning-digest.md）。
  - `name` は例外の名前（`Error.name`）だけ。`Error` でない値が投げられたときは `"unknown"`。メッセージ・スタック・SQL の値・payload は出さない（個人情報やトークンを含みうるため）。
  - T-110 で `queue_meetup_reminders`（毎分。会う前日・当日の知らせを outbox に積む。`dispatch_outbox` の次）を step の名前に足した（docs/specs/T-110-meetup-reminder.md「振る舞い 2.」）。
- 例外を握りつぶしたあとも、Cron の実行自体は成功として終える。失敗はログで気づく（ログのアラートは docs/specs/T-13-monitoring.md）。

### ログの一覧（アラートの条件と通知先は docs/specs/T-13-monitoring.md「アラートの一覧」）
| event | 出すとき | 項目 |
| --- | --- | --- |
| `outbox_dispatch_capped` | outbox を10回か20秒で打ち切った | `reason`（`count`・`time`）、`sent` |
| `calendar_sync_assign_full` | カレンダーの確認の割り当てが上限で埋まった | `assigned` |
| `cron_step_failed` | 定期処理の1つが例外を投げた | `step`、`name` |
| `cleanup_capped` | 保持期間の掃除・休眠の処理が上限いっぱいまで処理した（T-17「9.」。アラートは毎分の step と15分ごとの step の2つに分ける。T-13） | `step`、`count` |

- ログは `logEvent` で出し、項目の型と重さは許可リスト（docs/specs/T-64-log-allowlist.md「4.」）で決める。`step` の値は `CRON_STEPS`（`apps/api/src/jobs/cronSteps.ts`）に並べる。

## 認可と秘匿
- 閲覧者IDの使い方：変えない。友達の空き（`visibleManual`）は、いままでどおり `VISIBLE_OWNERS`（両方向の友達と「見せない」の設定）で絞る。足すのは時刻の条件だけ。
- 他人のデータに届かないことの保証：API を追加しないので、既存の「他人のIDでは取得できない」テストがそのまま通ることで確かめる。
- 区別させない応答：変えない。時刻の条件は、結果を変えないもの（「振る舞い」3）だけを足す。
- 消すデータ：outbox の行動の情報（7日）と、終わったここ暇の行が消える。残す期間が短くなる方向の変更。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] outbox：未処理の行が250件あると、1回の実行で250件が送られ、すべて処理済みになる（3回で終わる）
- [x] outbox：未処理の行が1500件あると、1回の実行で1000件だけが送られ、残りは次の実行で送られる
- [x] outbox：実行が20秒を過ぎたら、次の回に入らない（時刻は `deps.now` で進める）
- [x] outbox：`sendBatch` が失敗した回の行は未処理のまま残る（既存のテストが通る）
- [x] outbox：処理済みになって7日を過ぎた行が消え、7日以内の行と未処理の行は残る。1回で消すのは最大1000行
- [x] カレンダー：1200人が対象のとき、1回の割り当てで1000人が Queue に送られる。`last_synced_at` が NULL の連携が先、次に古い順
- [x] ここ暇：範囲の始まりの24時間前の直後に始まり、範囲と重なる枠が、一覧・友達の空き・自動取り消しの対象に入る（境界値）
- [x] ここ暇：範囲の終わりちょうどに始まる枠は入らない（いままでどおり）
- [x] ここ暇：重なりの判定と「未来の枠が100個まで」の数え方が、いままでと同じ結果になる（既存のテストが通る）
- [x] ここ暇の掃除：始まりが2日より前の行が消え、それより新しい行は残る。1回で消すのは最大1000行
- [x] インデックス：次の SQL の `EXPLAIN QUERY PLAN` に、表全体の読み取り（`SCAN <表名>` で、インデックスを使わないもの）と `USE TEMP B-TREE FOR ORDER BY` が出ない
  - 期限切れの `ics_tokens` の削除、古い `notification_daily_counts` の削除、古い `link_previews` の削除の内側の SELECT、処理済みの outbox の削除、終わったここ暇の削除、カレンダーの確認の割り当て、ここ暇の4つの検索
- [x] ログ：outbox を10回で打ち切ると `outbox_dispatch_capped`（`reason: "count"`）、20秒で打ち切ると（`reason: "time"`）が出る。打ち切らなければ出ない
- [x] ログ：割り当てが1000人で埋まると `calendar_sync_assign_full` が出る。999人なら出ない
- [x] 定期処理の独立：outbox を流す処理が例外を投げても、掃除が走る。掃除の1つが例外を投げても、残りの掃除が走る。割り当てが例外を投げても `runScheduled` は投げない
- [x] 定期処理の独立：失敗したら `cron_step_failed` が `step` と `name` だけで出て、例外のメッセージは出ない
- [x] 他人のIDでは取得・更新できない（既存のテストが通る）

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。画面と API の振る舞いは変わらない。既存の E2E（誘い〜成立、カレンダー連携など）が通ることで、流れが壊れていないことを確かめる。

## スコープ外
- queue の consumer の並列化（いまは1件ずつ順に処理する）、お知らせの配信の D1 往復の削減。
- フロントエンドのページの遅延読み込み（`React.lazy`）と TanStack Query の `staleTime`（T-49 で扱った。docs/specs/T-49-perf-small-fixes.md）。
- 回数の上限（Rate Limiting）を付ける経路の追加、リンクのプレビューの DNS の確認と接続先のずれ。
- くり返しの例外（`recurrence_exceptions`）の過去の日付の掃除（T-17 で対応。docs/specs/T-17-retention.md「6.」）。
- 流す型がまだない outbox の未処理の行の扱い。
- `availabilities_starts` 以外の、使われていないインデックスの整理。
- #38 のうち、この仕様書で扱わない掃除：終わった誘い・募集・予定、使い切った `invite_links`、くり返しの例外。保持期間は T-17（docs/specs/T-17-retention.md）で決め、保持期間の一覧もそこに置いた。
  - 期限切れの `oauth_transactions`・`login_codes`（`deleteExpiredLoginRecords`）と、失効・期限切れから30日を過ぎた `sessions`・`refresh_tokens`（`deleteDeadSessions`。pryusei/kokohima-app#82）は、すでに掃除している。
- ログを集める経路とアラートの設定、退避キューを読む手段（#85）。

## 確認事項（合意前に解消する）
すべて解消済み（2026-11-21）。

- [x] Google Calendar API の割り当て：15分に1000人（1分あたり約67回の freeBusy）で進める。通常の初期の割り当てで足りる見込み。本番で上限を上げる前に、Google Cloud の画面で実際の上限を確かめる。足りなければ割り当ての上限を下げるか、割り当ての引き上げを申請する。
- [x] 処理済みの outbox の行を残す期間：7日とする。退避キューを調べる手段は #85 で用意する。それまでは調べる流れがないことを受け入れる。
- [x] 終わったここ暇：始まりが2日より前（終わってから1日以上）の行を消す。#38 の「保存するデータを減らす」の方向と合う。設定数を数える場合は、作ったときに数える（#46 に申し送り）。

## 実装PRで書き換える仕様書
- docs/specs/T-06-calendar.md：「定期の確認と自動取り消し」の「古い順に最大200件」と、「outbox を Queues に流す」の手順と掃除。
- docs/specs/T-03-availability.md：「過去の行の掃除はCronで行う（別タスク。今回はインデックスだけ）」と、スコープ外の「過去の枠の掃除（Cron）」。
- docs/specs/T-07-notification.md：`notification_daily_counts` のインデックス `(day)`。
- docs/specs/T-08-link-preview.md：`link_previews` のインデックス `(status, fetched_at)`・`(status, claimed_at)`。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-21 | 下書き | 性能の見直しで見つかった「中」の4つ（outbox・カレンダーの確認・ここ暇の検索と掃除・毎分の掃除のインデックス） |
| 2026-11-21 | 定期処理の独立と失敗のログ（#86）、上限で打ち切ったときのログ、次の実行との重なり、#38・#46・#85 への参照を足す | PR のレビュー（保持とログの監視の観点） |
| 2026-11-21 | 確認事項を解消し、合意済みにする | 3つの確認事項をすべて案のとおりに決定 |
| 2026-11-21 | 実装済みにする。掃除の一覧にセッションを足し、`step` の名前を確定する。タスクIDが他のタスクと重なることを書く | 実装PR。セッションの掃除が #82 で入ったため |
| 2026-11-21 | ちょうど1000件のときのログ、`Error` でない例外の `name`、掃除の期間の決め方を書き、T-07・T-08 のインデックスの記述も直す対象に足す | 実装PRの仕様レビュー |
| 2026-11-21 | アラートと退避キューの調べ方の参照を T-13 に直し、`cron_step_failed` を warn で出すことを書いた | T-13 の実装PR（docs/specs/T-13-monitoring.md） |
| 2026-11-23 | 掃除の一覧と step の名前に T-17 の掃除を足し、スコープ外のくり返しの例外と #38 の残りを T-17 への参照に直した | T-17 実装PR（docs/specs/T-17-retention.md） |
| 2026-11-28 | 「ログの一覧」に、許可リスト（T-64「4.」）と `CRON_STEPS` への参照を足した | T-64 実装PR（docs/specs/T-64-log-allowlist.md） |
| 2026-11-29 | step の一覧に `cleanup_link_invites` を足した | T-37 実装PR（docs/specs/T-37-invite-from-invitation.md） |
| 2026-11-30 | step の名前に `cleanup_landing_counts` を足した | T-83 実装PR（docs/specs/T-83-landing-source-count.md「振る舞い 5.」） |
| 2026-12-02 | step の名前に、T-38 の `cleanup_rings` と T-68 の `cleanup_ring_left_members`・`cleanup_ring_link_issues` を足した | T-68 実装PR（docs/specs/T-68-ring-group.md） |
| 2026-12-02 | step の名前に `cleanup_avatars`・`cleanup_wish_posts`・`cleanup_wish_suggestion_attempts`・`retry_withdrawals` を足した（今のコードに合わせた） | T-71 実装PR（docs/specs/T-71-cleanup-monitor-lists.md「振る舞い 6.」） |
| 2026-12-05 | step の名前に `queue_morning_digests` を足した | T-105 実装PR（docs/specs/T-105-morning-digest.md） |
| 2026-12-05 | step の名前に `queue_meetup_reminders` を足した | T-110 実装PR（docs/specs/T-110-meetup-reminder.md） |
