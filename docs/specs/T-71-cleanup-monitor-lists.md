# T-71 仕様書：掃除の上限の監視とテストの一覧の漏れを直す

- 状態：実装済み（実装PR pryusei/kokohima-app#336。仕様書PR pryusei/kokohima-app#280。マージ前なので、台帳 docs/tasks/REGISTRY.md では「作業中」）
- タスク票：docs/tasks/T-71-cleanup-monitor-lists.md
- 関係する要件：NF-02・NF-03（監視）
- 関係する仕様書：T-17（docs/specs/T-17-retention.md「9.」。`cleanup_capped` と2つのモニター）、T-13（docs/specs/T-13-monitoring.md「4.」アラートの一覧）、T-64（docs/specs/T-64-log-allowlist.md「テスト計画」。`CRON_STEPS` の定数のテスト）、T-12（docs/specs/T-12-data-growth.md。step の名前の一覧）、T-22（行きたい）、T-29（行きたいのAI提案）、T-63（監査ログ）
- 関係する手順書：docs/runbooks/monitoring.md「1-3.」

## 決めたこと（2026-12-02、推奨としていたものは、すべて推奨のとおりに決めた）
持ち主と合意したこと（「別の小さなタスクで直す」）と、この仕様書で推奨として出し、推奨のとおりに決めたもの（「（推奨）」の印のもの）。

1. **`runCappedStep` で動く段は、どれも `cleanup_capped_minutely`・`cleanup_capped_15min` のどちらかの並びに入れる**（持ち主と合意）。上限に届いたことをログに出しているのに、モニターが数えないままにしない。今の漏れは、行きたいの2つ（`cleanup_wish_posts`・`cleanup_wish_suggestion_attempts`）。
2. **（推奨のとおり決定）並びを書くのは手順書（docs/runbooks/monitoring.md「1-3.」）の1か所にし、T-13「4.」と T-17「9.」は手順書への参照にする**（「振る舞い 2.」）。手順書は「設定の内容（モニターの名前・条件・閾値・通知先）はこの手順書を正とする」と決めてある。3か所に同じ並びがあると、段を足すたびに1か所ずつ漏れる（今回の漏れも、T-63 は3か所に足したが T-64 のテストに足さず、行きたいはどこにも足さなかった）。
3. **（推奨のとおり決定）漏れを機械で防ぐ単体テストを足す**（「振る舞い 3.」）。ソースの `runCappedStep("<名前>"` の名前と、手順書の2つのモニターの行の `"step":"<名前>"` が、毎分・15分ごとに分けて、同じ集まり（足りないものも余るものもない）であることを確かめる。
4. **（推奨のとおり決定）T-64 の定数のテスト（`log.test.ts` の「`CRON_STEPS` に、手順書 1-3 の … step が入っている」）は、名前を手で並べるのをやめ、手順書の2つの行から読んだ名前が `CRON_STEPS` に入っていることを確かめる形にする**（「振る舞い 4.」）。今の手書きの一覧には `cleanup_audit_events`（T-63）が入っていない。
5. **（推奨のとおり決定）開いている PR で増える段は、その PR に手順書の並び（と、決めたこと2を採らないときは T-13・T-17 の並び）へ足してもらう**（「振る舞い 5.」）。この仕様書の実装PRより先にその PR が足さずにマージされたら、この実装PRで足す。この実装PRが先にマージされたら、決めたこと3のテストがその PR で落ちるので、その PR が足す。
6. **（推奨のとおり決定）T-12 と T-17「9.」の step の名前の一覧（`cron_step_failed` の `step`）も、同じ実装PRで今のコードに合わせる**（「振る舞い 6.」）。モニターの絞り込みには使っていないが、同じ種類の漏れ。

## 概要
- 毎分の掃除と15分ごとの処理のうち、上限つきの段（`apps/api/src/jobs/dispatch.ts` の `runCappedStep`）は、上限いっぱいまで処理すると `{ event: "cleanup_capped", step, count }` を出す。Monitors は、本文の `"step":"<名前>"` の並びで、毎分の段（`cleanup_capped_minutely`）と15分ごとの段（`cleanup_capped_15min`）に分けて数える（T-17「9.」）。
- 並びに入っていない段は、上限に届き続けても鳴らない。今の main では、行きたいの2つの段が並びにない。並びは T-17「9.」・T-13「4.」・手順書「1-3.」の3か所に手で書いてあり、T-64 の定数のテストにも手書きの一覧がある。段を足すたびに、どこかが漏れている。
- この仕様書では、漏れを直し、並びを書く場所を1か所にし、ソースと手順書が食い違ったら単体テストで落ちるようにする。ログの形・閾値・モニターの数は変えない。

## 今の main の突き合わせ
`runCappedStep` で動く段（apps/api/src のテスト以外）と、3つの文書の並び・テストの一覧（○＝入っている、×＝入っていない）。

**毎分（`apps/api/src/jobs/dispatch.ts` の `cleanupExpired`）**

| 段 | T-17「9.」 | T-13「4.」 | 手順書「1-3.」 | `log.test.ts` の一覧 | T-64 のテスト計画 |
| --- | --- | --- | --- | --- | --- |
| `cleanup_notifications` | ○ | ○ | ○ | ○ | ○ |
| `cleanup_invitations` | ○ | ○ | ○ | ○ | ○ |
| `cleanup_broadcasts` | ○ | ○ | ○ | ○ | ○ |
| `cleanup_invite_links` | ○ | ○ | ○ | ○ | ○ |
| `cleanup_recurrence_exceptions` | ○ | ○ | ○ | ○ | ○ |
| `cleanup_stale_notification_outbox` | ○ | ○ | ○ | ○ | ○ |
| `cleanup_wish_posts`（T-22） | × | × | × | × | × |
| `cleanup_wish_suggestion_attempts`（T-29） | × | × | × | × | × |
| `cleanup_audit_events`（T-63） | ○ | ○ | ○ | × | × |

**15分ごと（`apps/api/src/worker.ts` の `runScheduled` の `CRON_CALENDAR_SYNC` の分岐）**

| 段 | T-17「9.」 | T-13「4.」 | 手順書「1-3.」 | `log.test.ts` の一覧 | T-64 のテスト計画 |
| --- | --- | --- | --- | --- | --- |
| `mark_dormant_connections` | ○ | ○ | ○ | ○ | ○ |
| `wake_dormant_connections` | ○ | ○ | ○ | ○ | ○ |
| `cleanup_push_subscriptions` | ○ | ○ | ○ | ○ | ○ |

- 15分ごとの段に漏れはない。並びにあってコードにない名前（余り）もない。
- 実装PRを作った 2026-12-02 の時点で、下の表の #269・#271・#272 は main に入っていて、それぞれの段（`cleanup_rings`・`cleanup_daily_counts`・`cleanup_link_invites`）は手順書の並びに入っていた。残っていた漏れは行きたいの2つだけ。
- 行きたいの2つの段は、仕様書（T-22「期限と保存期間」・T-29「データ」）に step の名前も `cleanup_capped` も書かれていない。コードでは `runCappedStep` で動き、`cleanup_capped` を出す。
- `runCappedStep` の `step` の型は `CronStep` なので、コードの段の名前はどれも `CRON_STEPS` に入っている（型チェックで決まる）。

**開いている PR で増える段（2026-11-29 時点）**

| PR | 増える段（毎分） | T-17「9.」 | T-13「4.」 | 手順書「1-3.」 | `log.test.ts`・T-64 |
| --- | --- | --- | --- | --- | --- |
| #271（T-48） | `cleanup_daily_counts` | × | × | × | × |
| #272（T-37） | `cleanup_link_invites` | ○ | ○ | ○ | ○ |
| #269（T-38） | `cleanup_rings` | ○ | ○ | × | × |
| #277（T-68。#269 の上） | `cleanup_ring_left_members`・`cleanup_ring_link_issues` | × | × | × | × |

## API
変えない。

| メソッド | パス | 認証 | 入力（Zodスキーマ名） | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |

## データ
変えない。マイグレーションなし。

## 振る舞い
1. **手順書の並びを直す**：`cleanup_capped_minutely` の行に `"step":"cleanup_wish_posts"`／`"step":"cleanup_wish_suggestion_attempts"` を足す。閾値（1時間に30件以上）と `cleanup_capped_15min` の行は変えない。並びの順は、`cleanupExpired` で動く順にそろえる。
2. **並びを書く場所を1か所にする**（決めたこと2）：
   - T-13「4.」の `cleanup_capped` の2行は、見出しの列の「（毎分の step：…）」「（15分ごとの step：…）」を「（毎分の step。並びは手順書「1-3.」の `cleanup_capped_minutely`）」「（15分ごとの step。並びは手順書「1-3.」の `cleanup_capped_15min`）」にする。条件と意味の列は変えない。
   - T-17「9.」の `cleanup_capped_minutely`・`cleanup_capped_15min` の項は、step の名前を並べるのをやめ、「`runCappedStep` で動く毎分の段（15分ごとの段）。並びは手順書「1-3.」を正とし、単体テストでコードと突き合わせる」にする。閾値と数え方の説明は残す。「step を足したら、どちらかのモニターの並びに足す」は「`runCappedStep` で動く段を足したら、手順書の並びに足す（足さないと単体テストが落ちる）」にする。
   - 決めたこと2を採らないときは、T-13「4.」と T-17「9.」の並びにも、1. と同じ2つを足す。
3. **漏れを防ぐ単体テスト**（決めたこと3）：
   - ソース：`apps/api/src` のテスト以外の `.ts` を `import.meta.glob` の `?raw` で読み（`log.test.ts`・`audit.test.ts` と同じ）、`runCappedStep(` の第1引数の文字列 `"<名前>"` を集める（`runCappedStep\(\s*"([a-z0-9_]+)"`。関数の定義 `runCappedStep(step` は当たらない）。
   - 分け方：`jobs/dispatch.ts` の `cleanupExpired` の本文にあるものを毎分、`worker.ts` の `if (cron === CRON_CALENDAR_SYNC)` の分岐の本文にあるものを15分ごととする。どちらにもない `runCappedStep` の呼び出しがあったら、それだけで落とす（どちらのモニターに入れるかを決めないまま足させない）。
   - 手順書：`apps/api/vitest.config.ts` の `define` に `__MONITORING_RUNBOOK__`（docs/runbooks/monitoring.md の中身。`__WAF_TF__` と同じ読み方）を足す。`| \`cleanup_capped_minutely\` |` と `| \`cleanup_capped_15min\` |` で始まる行から `"step":"<名前>"` を集める。行が見つからないとき（2行以上あるときも）、名前が1つもないときは落とす。
   - 確かめること：毎分の集まりと `cleanup_capped_minutely` の集まり、15分ごとの集まりと `cleanup_capped_15min` の集まりが、それぞれ同じ（足りない名前・余る名前を、失敗のメッセージに出す）。2つのモニターの並びに重なりがない。
   - 置き場所：`apps/api/src/jobs/cleanupCappedMonitors.test.ts`。
   - 文書だけを変える PR は CI を飛ばす（T-30）ので、手順書だけを直す PR でこのテストが落ちる変更をしても、その PR では落ちず、main への push で落ちる。受け入れる（並びを直すのは段を足すコードの PR で、そちらは CI が回る）。
4. **T-64 の定数のテスト**（決めたこと4）：`apps/api/src/shared/log/log.test.ts` の「`CRON_STEPS` に、手順書 1-3 の `cleanup_capped_minutely`・`cleanup_capped_15min` の step が入っている」は、手書きの配列をやめ、3. と同じ読み方で手順書の2つの行から集めた名前が、すべて `CRON_STEPS` に入っていることを確かめる。手順書を読む関数は3. のテストと共有する（`apps/api/test/` に置く）。
   - 決めたこと4を採らないときは、手書きの配列に `cleanup_audit_events`・`cleanup_wish_posts`・`cleanup_wish_suggestion_attempts` を足す。
5. **開いている PR の段**（決めたこと5）：
   - #271 の `cleanup_daily_counts`、#277 の `cleanup_ring_left_members`・`cleanup_ring_link_issues` は、手順書の `cleanup_capped_minutely` の並び（決めたこと2を採らないときは T-13・T-17 の並びも）と、決めたこと4を採らないときは `log.test.ts` の一覧・T-64 のテスト計画に、それぞれの PR で足してもらう。#269 の `cleanup_rings` は、手順書の並び（と、決めたこと4を採らないときは `log.test.ts`・T-64）に足してもらう。#272 の `cleanup_link_invites` は足りている。
   - この実装PRを作るときに、すでに main に入っていて並びにない段があれば、この実装PRで足す。この実装PRのあとにマージする PR は、3. のテストで漏れに気づく。
6. **step の名前の一覧**（決めたこと6）：
   - T-12「定期処理の独立とログ」の `step` の名前に、今の main のコードにあって書かれていない `cleanup_avatars`（T-27）・`cleanup_wish_posts`（T-22）・`cleanup_wish_suggestion_attempts`（T-29）・`retry_withdrawals`（T-16）を足す。
   - T-17「9.」の「step の名前」に、行きたいの2つ（T-22・T-29）を足す。
   - T-22「期限と保存期間」と T-29「データ」の掃除の行に、step の名前（`cleanup_wish_posts`・`cleanup_wish_suggestion_attempts`）と、上限いっぱいで `cleanup_capped` を出すこと（T-17「9.」）を書く。

## 認可と秘匿
- 閲覧者IDの使い方：変えない。データの取得を足さない。
- 他人のデータに届かないことの保証：API を追加しないので、既存のテストがそのまま通ることで確かめる。
- 区別させない応答：変えない。ログの形と項目（`step`・`count`）は変えない。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 突き合わせ：`runCappedStep` の毎分の段と `cleanup_capped_minutely` の並び、15分ごとの段と `cleanup_capped_15min` の並びが、それぞれ同じ集まりである（今の main で、行きたいの2つを手順書に足すと通り、足さないと落ちる）
- [x] 突き合わせ：`cleanupExpired` と `CRON_CALENDAR_SYNC` の分岐のどちらでもない場所の `runCappedStep` の呼び出しは落ちる。手順書の行が見つからない・名前が1つもないときは落ちる（読み取りの関数に、作った文字列を渡して確かめる）
- [x] 突き合わせ：2つのモニターの並びに同じ名前がない
- [x] 定数（T-64）：手順書の2つの行から集めた名前が、すべて `CRON_STEPS` に入っている（`cleanup_audit_events` を含む）
- [x] 上限：`cleanup_wish_posts`・`cleanup_wish_suggestion_attempts` が、1回に1000行まで消し、上限いっぱいなら `{ event: "cleanup_capped", step, count: 1000 }` を出す（`apps/api/src/wish/wish.test.ts`・`suggestion.test.ts`。今は掃除の期間だけを確かめている）
- [x] 他人のIDでは取得・更新できない：API を足さないので対象なし

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。利用者の画面と API の応答は変わらない。

## 実装PRで書き換える仕様書と文書
- docs/runbooks/monitoring.md「1-3.」：`cleanup_capped_minutely` の並びに行きたいの2つ（「振る舞い 1.」）。`cleanup_capped` の説明の「step を足したら、どちらかの並びに足す」に、単体テスト（`apps/api/src/jobs/cleanupCappedMonitors.test.ts`）で突き合わせていることを足す。
- docs/specs/T-13-monitoring.md「4.」：`cleanup_capped` の2行を手順書への参照に（「振る舞い 2.」）。
- docs/specs/T-17-retention.md「9.」：2つのモニターの並びを手順書への参照に（「振る舞い 2.」）。step の名前に行きたいの2つ（「振る舞い 6.」）。
- docs/specs/T-64-log-allowlist.md「テスト計画」：定数のテストの項を、手順書から読んだ名前で確かめる形に書き直す（「振る舞い 4.」）。
- docs/specs/T-12-data-growth.md・T-22-wishlist.md・T-29-wish-suggestion.md：step の名前（「振る舞い 6.」）。
- 書き換えた日と T-71 を、それぞれの変更履歴に足す。

## 人の作業（実装PRのマージのあと）
- Cloudflare の管理画面（Notifications → Monitors）で、`cleanup_capped_minutely` の絞る本文に `"step":"cleanup_wish_posts"`／`"step":"cleanup_wish_suggestion_attempts"` を足し、手順書「1-3.」の行と同じにする。そのとき、`"step":"cleanup_audit_events"`（T-63）が入っていることも確かめる（なければ足す）。
- `cleanup_capped_15min` は変えない。手順書の行と同じであることだけを確かめる。
- 開いている PR（「今の main の突き合わせ」の表）の段は、その PR がマージされたあとに、同じように足す。
- 足したあと、管理画面のモニターの条件をもう一度手順書と見比べる。この仕様書のテストはリポジトリの中の手順書とコードを突き合わせるだけで、管理画面の設定は確かめない。

## スコープ外
- Monitors の設定を Terraform などでコードにすること（今は手順書を正として手で変える。`infra/README.md` の例外）。
- 閾値（1時間に30件・3件）とモニターの数の見直し。
- `runStep` で動く段（`cleanup_outbox`・`cleanup_availabilities` など）に上限のログを付けること（T-17「9.」のまま付けない）。
- 管理画面のモニターの条件と手順書が同じであることを、自動で確かめること。

## 確認事項（合意前に解消する）
- なし

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-29 | 初版 | 他の PR のマージで見つかった、`cleanup_capped_minutely` とテストの一覧の漏れ |
| 2026-12-02 | 実装済みに。推奨としていた決めたこと2〜6を推奨のとおりに決めた。手順書の行が2行以上あるときも落とすことを書き、実装の時点の main の突き合わせ（#269・#271・#272 のマージ後）を足した | 実装PR |
