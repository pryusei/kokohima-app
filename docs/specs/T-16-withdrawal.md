# T-16 仕様書：退会

- 状態：実装済み
- タスク票：docs/tasks/T-16-withdrawal.md
- 関係する要件：F-17、要求定義書のイベント表「UserWithdrew」、データの最小化。issue pryusei/kokohima-app#37

## 概要
- 利用者が設定のアカウントから退会できるようにする。直前にもう一度 Google でログインしてもらい、確認の画面のあと、その場で退会させる（取り消しの猶予は設けない）。
- 今の外部キーはどれも `ON DELETE CASCADE` なので、利用者の行を消すと、相手の誘い・募集・成立した予定まで消える。F-17 の「相手側の履歴は『退会したユーザー』と表示」と逆の動きになる（#37）。
- そこで、利用者の行は **ID だけを残した「抜け殻」** にし、本人のデータを消す。相手の履歴は残り、相手の画面には「退会したユーザー」と出る。
- 退会は2段に分ける。**入口を止める段**（要求の中で、1つの batch）で、ログイン・セッション・友達・本人の設定を消して、新しい書き込みと新しい誘いを止める。**後始末の段**（outbox の `UserWithdrew` を consumer で処理。失敗しても再試行で終わりまで進む）で、カレンダー・進行中の誘いと予定・書いた内容を片付ける。

## 決めたこと（利用者の回答）
1. 利用者の行は ID だけ残す（行ごと消して参照を空にする形にはしない）。
2. 退会した人が書いた、過去の誘い・募集の「ひとこと」「エリア」「リンク」は消す。
3. これからの成立した予定と、返事待ちの誘い・募集は「やっぱり難しい」と同じ扱いにする。
4. すぐに消す。同じ Google でまたログインすると、新しい利用者になる。
5. 退会の直前のログインを求める（10分以内にログインしたセッションだけが退会できる）。盗まれたアクセストークンなどで勝手に退会させられないように。
6. まだ決まっていない募集に応じていた人が退会しても、応じた人数は変えない。「決める」で予定を作るときに、退会した人を参加者から外す（募集者に、誰が応じていたかを推測させないため。T-05 の「決まる前は人数だけ」）。

## API
`api-conventions` に従う。動作なのでサブリソースの POST にする。

| メソッド | パス | 認証 | 入力（Zodスキーマ名） | 出力 | 主なエラー |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/me/withdrawal` | Bearer＋有効なセッション＋同じオリジン | body：`withdrawRequestSchema` `{ confirm: "withdraw" }` | 204（更新用トークン・結びつけ・招待の Cookie を消す） | 400 `validation_failed`（確認の値が違う）、401、403 `reauth_required`（セッションのログインが10分より前。本文に `reauthProvider`） |

- 退会させられるのは閲覧者本人だけ。経路にも本文にも利用者の ID を受けない。
- `requireAuth`・`requireActiveSession`・`requireSameOrigin` を通す。
- **直前のログイン**：閲覧者のセッションの `created_at`（ログインした時刻。更新用トークンの回転では変わらない）が、今から10分以内でなければ403 `reauth_required`。何も変えない。
- 確認の値 `"withdraw"` は、ほかの経路のつもりの要求や二重の押下で退会しないための目印。
- `Idempotency-Key` は受け付けない（T-10 決定事項2の対象外の表に足す。2回目はセッションがないので401になり、何も変わらない）。
- `GET /api/v1/me` は、退会した人（`withdrawn_at` あり）を404にする（T-01 の「404（退会の直後など）」）。
- 履歴の相手のプロフィール `historyProfileSchema`＝`publicProfileSchema`（T-02）＋`withdrawn: boolean` を足し、誘い・募集・予定・お知らせの DTO で使う。退会した人は `withdrawn: true` で、名前とアイコンは null。友達に関わる応答（友達の一覧・ここ暇・招待）は今の `publicProfileSchema` のまま（`withdrawn` を出さない）。アイコンは `avatarUrl`（T-27 の署名つき URL。友達にだけ入る）。項目の追加なので互換は壊れない。
- エラーの code に `reauth_required`（403）を足す（`api-conventions` スキルの表）。

## データ（マイグレーション：その時点の次の空いている番号）
- `users` に `withdrawn_at INTEGER`（NULL なら利用中）と `withdrawal_completed_at INTEGER`（後始末が終わった時刻）を足す。
- `users` に `withdrawal_retried_at INTEGER`（毎分の掃除が最後に呼び直した時刻。NULL なら呼び直していない）を足す（決定事項12。pryusei/kokohima-app#113。マイグレーションはその時点の次の空いている番号）。毎分の掃除が、カレンダーの一時的な失敗で終わらない同じ5人だけを呼び直し続けて、ほかの人の後始末を止めないようにするため。
- 外部キーの CASCADE は変えない（利用者の行を消さないので、相手の行は消えない）。

## 振る舞い

### 入口を止める段（`POST /me/withdrawal` の中。1つの batch）
D1 の batch は前の文の結果で後続を止められない（T-01）。どの文も何度実行しても同じ結果になる。`withdrawn_at` は最初の時刻を残す。
- `users`：`withdrawn_at` を今に（`COALESCE(withdrawn_at, ?)`）、`display_name`・`avatar_id`（T-27。画像は T-27 の掃除が消す）・`email` を NULL、`timezone` を初期値に。
- 行を消す：`sessions`（更新用トークンも CASCADE で消える）、`user_identities`、`login_codes`、`invite_links`、輪（T-38：本人が作った `rings` と、その `ring_members`・`ring_connections`。本人が入っていた `ring_members` の行と、本人が入った `ring_connections` の行と、本人が入った組の輪の中の解除の記録 `ring_unfriended_pairs`（T-89。作った輪の記録は `rings` の削除の CASCADE で消える）。入っていた人の輪の一覧から消え、リンクは404。`users` の行は残るので CASCADE には頼らない）、`link_invites`（本人が送った誘いのリンク。返事待ちのリンクも開くと使えないリンクになる。T-37）、`friendships`（両方向）、`blocks`（本人がした・された、の両方向。T-33）、`sharing_policies`（両方向）、`presets`、`availabilities`、`recurrence_rules`（例外も）、`push_subscriptions`、`notification_preferences`、`notification_daily_counts`（本人の行）、`notifications`（本人あて）、`idempotency_keys`、`ics_tokens`、`calendar_oauth_states`、行きたい（本人の `wishes`。`wish_exclusions` と `link_preview_refs` の参照は CASCADE で消える。本人が見せない相手になっている `wish_exclusions`、本人の `wish_posts`。T-22。友達関係と同じ batch で消すので、相手からはすぐに見えなくなる）。行きたいのAI提案の回数の記録（本人の `wish_suggestion_attempts`。T-29）は、消さずに `user_id` を NULL にする（サービス全体の1日の上限を、退会とログインし直しで戻せないようにするため。ログインの身元から作った `subject_key` も残し、同じ身元で入り直しても1人の上限を戻さない。T-48「振る舞い 1.」。行は3日で掃除される）。1日の数（`daily_counts` の本人の行。アイコンを変えた回数。T-48「振る舞い 3.」）。
- outbox の本人だけに関わる行を消す：`type IN ('SessionStarted','CalendarConnected','CalendarReauthRequired','AvailabilityCancelledByCalendar','ContactMessageSubmitted','UserReported','MorningDigestDue') AND json_extract(payload, '$.userId') = ?`（処理済み・未処理とも。端末の情報やここ暇の時刻、問い合わせ・通報の内容が入るため。`ContactMessageSubmitted` は T-24、`UserReported`（通報した人の ID）は T-33、`MorningDigestDue`（朝のまとめ）は T-105。まだ届けていない問い合わせ・通報も届かなくなる。本人について他の人がした通報は消さない）。
- outbox に `UserWithdrew` `{ userId, occurredAt }` を書く（後始末の段のきっかけ。dispatch の「常に流す型」に足す）。
- 会う前日・当日の知らせ（`MeetupReminderDue`。T-110）も、上の outbox の本人だけに関わる行として `$.userId` で消す（`PERSONAL_OUTBOX_TYPES`。まだ届けていない知らせは届かない）。
- 監査ログは消さない（T-63）。この段の batch の最初に `account_withdrawn` の1行を足すだけ（まだ退会していないときだけ書く）。記録は利用者の ID のまま、起きてから30日で掃除で消える（docs/specs/T-63-audit-log.md「5.」）。
- `calendar_connections` は、この段では消さない（後始末でカレンダーを消して revoke するのに、トークンが要る）。定期の確認と書き込みは、退会した人の連携を扱わない（下の「退会した人を扱わない処理」）。
- 応答で Cookie を消す。ログを `user_withdrew`（warn 未満の情報のログ。利用者の ID・メール・名前は出さない）で出す。

### 後始末の段（consumer で `UserWithdrew` を処理）
どの手順も何度呼んでも同じ結果になり、失敗したら投げて Queue の再試行に任せる。全部が終わったら `users.withdrawal_completed_at` を今にする。
1. **カレンダー**：連携があれば、更新用トークンを revoke し、連携の行を消す。`calendar_id` を持つ連携（T-59 の前に「ここ暇」カレンダーを作った人だけ。T-59 からの連携は `calendar.freebusy` だけで、`calendar_id` は NULL のまま）は、revoke の前に「ここ暇」カレンダーを消す（T-06 の `deleteCalendar`）。Google 側の許可（空き／埋まりを読む許可）を誰にも残さず、前に作った人の Google カレンダーに、取り消した予定（タイトルに友達の表示名、場所にエリア）が残らないようにする。失敗は、やり直しても結果が変わらないもの（続ける）と、一時的なもの（投げる）に分ける（決定事項12。下の「カレンダーの失敗の分け方」）。
2. **これからの成立した予定**：退会した人が参加者（抜けていない）で、開始が今より後（`starts_at > now`。開始ちょうどは触らない）の `confirmed` の予定ごとに、本人が「やっぱり難しい」を押したのと同じ遷移を行う（`cancelMeetup` を退会した人を閲覧者として呼ぶ。募集の予定は中で `leaveMeetup` に振り分けられる。T-04・T-05）。
   - 個別の誘いの予定：`cancelled` で `MeetupCancelled`。相手に定型文で知らせ、相手のカレンダーから消える。
   - 募集の予定：退会した人だけが抜けて `MeetupLeft`。ただし、退会した人が募集者のとき、または残りが1人以下になるときは、予定ごと `cancelled` で `MeetupCancelled`（T-05 決定事項3）。
3. **返事待ちの誘い**（期限前のものだけ。期限を過ぎたものは触らない）：
   - 退会した人が受信者の `pending`：「今回は難しい」と同じ遷移（`declined`、`DirectInviteDeclined`。送信者に知らせる）。
   - 退会した人が送信者の `pending`：新しい遷移「退会による打ち切り」で、期限 `expires_at` を今にする（`UPDATE direct_invites SET expires_at = ?now WHERE sender_id = ? AND status = 'pending' AND expires_at > ?now`）。通知なし。相手には期限切れに見え、「返事の期限」が退会した時刻になる。
   - 退会した人が送信者の `counter_proposed`（代わりの時間の開始前のものだけ）：決める人がいなくなるので `skipped` にする（`WHERE sender_id = ? AND status = 'counter_proposed' AND counter_starts_at > ?now` の条件付き UPDATE。通知なし）。受信者には「見送りになりました」と出る。
   - 退会した人が受信者の `counter_proposed`：触らない。`skipped` は送信者が見送った状態で、送信者に「見送りました」と事実と違う表示になるため。代わりの時間の開始で期限切れ（読むときに決まる）になり、それまでの送信者の「決める」は、退会した人を含むので409。
4. **募集**：退会した人が募集者で、期限前の募集（`open` と `decided` のどちらも）：「退会による打ち切り」で期限を今にする（`UPDATE broadcasts SET expires_at = ?now WHERE owner_id = ? AND status IN ('open', 'decided') AND expires_at > ?now`）。通知なし。予定の参加者でない宛先の人には、決まった募集も決まっていない募集も同じく「締め切りました」（決定事項11）。
   - `status` は変えない。募集者と予定の参加者には、期限にかかわらず今までどおり `decided` が返る（T-05「状態」の表）。決まった募集の予定は、2 で取り消し済み（募集者が抜けると予定ごと `cancelled`）。
   - `open` だけを打ち切ると、参加者でない宛先の人から見て、期限が早まった募集（決まっていない）と、元の期限のまま応じられる募集（決まった）に分かれ、誰かが応じて決まったことが伝わる（pryusei/kokohima-app#112。T-05 決定事項6）。
   - 退会した人が宛先の人で応じていた募集は、応じた状態のまま残す（決めたこと6）。
5. **書いた内容**：退会した人が送信者の `direct_invites`、募集者の `broadcasts` の `area`・`message`・`url` を NULL に。その誘い・募集の `link_preview_refs` を消す（結果の行は T-08 の掃除で消える）。
- 2・3 は1回の処理で扱う数に上限（各100件）を付け、残っていれば投げて再試行で続きを進める（D1 の呼び出しの上限に当たらないように）。3〜5 は集合の SQL で行う。
- 1 が一時的な失敗で投げたときも、2〜5 は先に進めてから投げる（相手への「やっぱり難しい」などを、Google の障害や鍵の設定の誤りで遅らせない）。2〜5 はどれも冪等なので、次の試行でもう一度通っても同じ結果になる。2〜5 のどれかが投げたら、その例外を投げる（1 の失敗はログに出ているので、どちらを投げてもよい）。
- 最後の再試行でも終わらなければ退避キューに入る（T-13 の監視で気づく）。あわせて、毎分の掃除で「`withdrawn_at` から1時間を過ぎて `withdrawal_completed_at` が NULL」の利用者の後始末を、1回に5人まで直接呼び直す。
  - 選ぶのは `withdrawal_retried_at` が NULL か15分より前の人だけで、順は `withdrawal_retried_at` の古い順（NULL が先）、同じなら `withdrawn_at` の古い順。呼び直す前に `withdrawal_retried_at` を今にする（失敗しても次の回はほかの人が先になる）。
  - Queue の再試行（`max_retries` 5、間隔は30秒から倍に広げる）は、最初の試行から約15分で使い切る。そのあとは毎分の掃除だけが呼び直す。

#### カレンダーの失敗の分け方（決定事項12。pryusei/kokohima-app#113）
連携の行を消すと、暗号化した更新用トークンも消えて、二度と revoke もカレンダーの削除もできない。そのため、一時的な失敗では行を消さない。

| 手順 | 続ける（やり直しても結果が変わらない） | 投げる（一時的な失敗。行を残す） |
| --- | --- | --- |
| 更新用トークンの復号（すべての連携） | ― | 失敗はすべて（知らない `kid`、鍵の設定の誤り。T-06「トークンの暗号化」のとおり一時的な失敗として扱う）。ログは今の `calendar_decrypt_failed`（`kid` だけ） |
| アクセストークンの取得（`calendar_id` を持つ連携だけ。カレンダーの削除に使う） | 400 `invalid_grant`（本人がもう許可を取り消した。カレンダーの削除と revoke はできないので飛ばし、行を消す。`needs_reauth` にも `CalendarReauthRequired` にもしない） | それ以外の失敗（5xx・429・タイムアウト・届かない・応答の形の誤り。今の `ProviderUnavailable`） |
| カレンダーの削除（`calendar_id` を持つ連携だけ） | 2xx・404・410（もうない）、上限によらない403（T-59「振る舞い 4.」の予定の削除と同じ判定。連携し直して `calendar.app.created` がないときもここ。カレンダーを消せない状態で、やり直しても変わらない） | それ以外（5xx・429・上限による403・タイムアウト・届かない・そのほかの4xx） |
| revoke（すべての連携） | 200、400（`invalid_token` など。もう失効している。本人が許可を取り消していたときもここ） | それ以外（5xx・429・タイムアウト・届かない） |

- 連携がない、または `refresh_token_enc` が NULL（解除した・`needs_reauth` になった）なら、Google を呼ばずに行を消す（今のとおり）。
- `calendar_id` が NULL の連携（T-59 から新しく連携した人）は、アクセストークンを取らず、復号 → revoke → 行を消す（今のとおり）。一時的な失敗の扱いは同じ（復号と revoke の行）。
- 順番は今のとおり、カレンダーの削除 → revoke → 行を消す（revoke のあとはカレンダーを消せないため）。カレンダーの削除が一時的な失敗なら、revoke せずに投げる。revoke が一時的な失敗なら投げ、次の試行はカレンダーの削除を呼び直す（404 なので続ける）。
- revoke の結果を見るため、provider の revoke に結果を返す形を足す（T-06「退会」）。解除（T-06「連携の状態と解除」）の revoke は今のとおり結果を見ない。
- **諦める**：退会（`withdrawn_at`）から72時間を過ぎても一時的な失敗が続くときは、続ける側として扱う（アクセストークンの取得・カレンダーの削除で失敗しても、revoke は試す。通れば、前に作った「ここ暇」カレンダーだけが残る）。行が消えるのは、72時間を過ぎた次の試行（Queue の再試行か毎分の掃除）のとき。ログ `withdrawal_calendar_abandoned`（warn。項目は手順の名前と失敗の理由、復号の失敗なら `kid` だけ。利用者の ID・トークン・`calendar_id` は出さない）を出し、行を消して後始末を終える。
  - 72時間にするのは、`calendar_decrypt_failed`・`job_dead_lettered` の通知（T-13）から鍵の設定や Google の障害を直すのに、週末をはさんでも足りる時間をとりつつ、退会した人の暗号化した更新用トークンを長く持ち続けないため。
  - 判定の時刻は `ctx.deps.now()` と `users.withdrawn_at` で行う（Queue の試行の回数では決めない。毎分の掃除からも同じ判定になるように）。
- 残すもの：誘い・募集・予定・参加者・宛先の行（相手の履歴）、相手あてのお知らせ（`actor_id` は退会した人の ID のまま）、相手に関わる outbox の行（処理済みの行は T-12 の掃除で消える）。誘い・募集・予定は、ほかの人のものと同じく、時間の終わりから30日で消え、お知らせも作ってから30日で消える（docs/specs/T-17-retention.md「2.」「3.」）。

### 退会した人を扱わない処理（同時の操作で、行が作り直されないように）
入口を止める段と同時に進んでいた要求や、あとで処理されるイベントが、抜け殻に本人のデータを作り直さないようにする。
- **予定ができる遷移**：`acceptInvite`（行く）、`decideAccept`（この時間で決める）の条件に、送信者と受信者のどちらも `withdrawn_at IS NULL` を足す。退会したあとは 409 `invalid_state`（今の「状態が変わった」と同じ）。募集の `decide` は、参加者を `withdrawn_at IS NULL` の応じた人だけにし、それが0人なら今の「応じた人が0人」と同じ 409。
- **ログイン**：`findOrCreateUser` のメールの更新、`saveLoginCode`、`createSessionRows` は `withdrawn_at IS NULL` の利用者だけ。`isSessionActive` と更新用トークンの確認は `users` を見て、退会した人なら無効。
- **カレンダー**：`saveConnection` は `withdrawn_at IS NULL` の利用者だけに書く（進行中の連携の callback が、抜け殻に連携を作り直さない）。書けなかったら、callback はコードと交換して受け取った更新用トークンを revoke してから失敗（`?calendar=failed`）にする（Google 側に許可を残さない）。定期の確認の割り当て（`assignSyncs`）と確認の権利（`takeSyncLease`）・記録を進める文、前に書いた予定の削除（`activeConnectionsOf`。退会した人の「ここ暇」カレンダーは後始末の段でカレンダーごと消す）、失効の検知（`markNeedsReauth`。`CalendarReauthRequired` も書かない）、カレンダーの空き（候補）は、退会した人の連携を扱わない（退会より前に割り当てて Queue に残っていた確認でも、Google を呼ばない）。
- **本人の表への書き込み**：`users` の表示名の更新、`presets`・`availabilities`・`recurrence_rules`・`notification_preferences`・`ics_tokens`・`idempotency_keys`・`push_subscriptions`・`invite_links`・`calendar_oauth_states` への書き込みは、`EXISTS (SELECT 1 FROM users WHERE id = ? AND withdrawn_at IS NULL)` の条件付き。`sharing_policies` と友達になる（`friendships`）は、両方の利用者が退会していないときだけ書く。
- **お知らせ**：退会した人あてのお知らせは作らない（今の `INSERT ... WHERE EXISTS users` の条件に `withdrawn_at IS NULL` を足す）。
- **リンクのプレビュー**：`insertRef` の条件に、誘い・募集の `url IS NOT NULL` を足す（書いた内容を消したあとに参照が作り直されないように）。
- **公開プロフィール**：`findPublicProfiles` は、`withdrawn_at` があれば列の値によらず名前とアイコンを null、`withdrawn: true` で返す。

### 退会のあとのアクセストークン
- アクセストークンは最長10分有効（T-01）で、退会しても手元に残る。
- 認証の要る経路は、読み取りも書き込みも、すべて `requireActiveSession` を通す（セッションがないので401。docs/specs/T-48-prelaunch-holes.md「振る舞い 4.」）。冪等キーの処理より前に置く。下の表は、この仕様書で `requireAuth` だけで通っていたのを止めた書き込みの経路（読み取りは T-48 で足した）：
  | context | 経路 |
  | --- | --- |
  | identity | `PATCH /me`、`PUT`・`DELETE /me/avatar`（T-27） |
  | social | `POST /invite-links/:id/revoke`、`DELETE /friends/:friendId`、`apps/api/src/social/routes.ts` のそのほかの POST |
  | availability | `PUT /me/presets`、`POST`・`DELETE /availabilities`、`POST`・`DELETE /recurrence-rules`、`POST`・`DELETE /recurrence-rules/:id/exceptions` |
  | invitation | `POST /direct-invites`、`POST /direct-invites/:id/responses`、`POST /direct-invites/:id/decide`、`POST /broadcasts`、`POST`・`DELETE /broadcasts/:id/responses(/me)`、`POST /broadcasts/:id/decide`、`POST /meetups/:id/cancel` |
  | calendar | `POST /meetups/:id/ics-links`。`GET /calendar/google/callback` は Bearer を持たない（state に結びつけた利用者で書く）ので、`saveConnection` の条件（`withdrawn_at IS NULL`）で止める |
  | notification | `POST /notifications/read`、`PATCH /me/notification-preferences`、`DELETE /push/subscriptions`（`POST /push/subscriptions` はもとから確かめる） |
| wish | `POST /wishes`、`PUT /wishes/:id/exclusions`、`DELETE /wishes/:id`（T-22） |
- 読み取りも401（`GET /me` を含む）。トークンが切れるまでの間も、自分の履歴・友達のここ暇・行きたい・お知らせは読めない（T-48「振る舞い 4.」）。
- KV の埋まりのキャッシュ（`freebusy:v1:<userId>:...`）は、最長5分で切れるまで残る（受け入れる。T-10）。
- `GET /calendar/free-slots` は、トークンが切れるまでの間も401で、Google を呼ばない（T-48「振る舞い 4.」。経路の中でも、退会した人の連携は扱わず `status: "none"` にする。T-06）。

### 相手の画面での表示
- 公開プロフィールは、退会した人を `withdrawn: true` で返す。`withdrawn` が出るのは、履歴の DTO（誘い・募集・予定の相手・参加者・宛先、お知らせの `actor`）だけ。
- 友達に関わる応答（ここ暇・友達の一覧・誘いの送り先）では、退会した人は友達でない人と区別できない（友達の行がないため。今の404などと同じ）。
- お知らせの `actor`：T-07 は相手が読めなければ `actor: null`（名前のない文言）にしている。退会した人は、`actor` を `withdrawn: true` のプロフィールで返し、文言は「退会したユーザー」にする（「〇〇さん」の「さん」は付けない。例：「退会したユーザーは今回は難しいみたい」）。もとから相手を持たないお知らせ（`meetup_cancelled`・`meetup_left` など）は今の文言のまま。
- Web は、`withdrawn` のとき名前の代わりに「退会したユーザー」と出す（「名前未設定の友達」とは区別する）。誘い・募集・予定・お知らせの一覧と詳細、`.ics` の本文のどれも同じ。赤やエラー色は使わない。
- 募集者の宛先の一覧では、退会した人も「退会したユーザー」と出るが、応じた人数は変わらない（決めたこと6）。

### 画面（設定のアカウント `/settings/account`）
- 「退会する」のボタンを、ほかの操作から離して置く（T-11 で作らなかった欄）。
- 押すと確認の画面：消えるもの（名前とアイコン・ここ暇・友達・連携・お知らせ・書いたひとこと・行きたい）、相手の履歴には「退会したユーザー」と残ること、これからの予定は「やっぱり難しい」になること、取り消せないこと、直前にもう一度ログインすることを書く。「退会する」と「やめる」。
- 403 `reauth_required` なら、今と同じログインの方法へ移る（`returnTo=/settings/account?withdraw=1`）。別の方法でログインすると別の利用者になる（F-01）ので、方法は API が403 の本文の拡張の項目 `reauthProvider`（`google`・`apple`・`line`（T-32）。ほかの方法なら null で、ログインの画面へ移す）で返す。戻ったら確認の画面をもう一度出す。確認の画面には今の表示名（「〇〇さんのアカウントを退会します」）を出し、違うアカウントで戻ってきたことに気づけるようにする。
- 204 なら：この端末のプッシュの購読をブラウザでも解除し（T-01 のログアウトと同じ）、手元のアクセストークンと TanStack Query のキャッシュを消して、ログインの画面に「今まで使ってくれてありがとう。またいつでも待ってるね。」と静かに出す（表示名は出さない。文言は T-54）。
- 401（応答が届かずに押し直した場合など）なら、ログインの画面へ（文言は出さない）。そのほかの失敗は「退会できませんでした。もう一度お試しください」（赤を使わない）。

## 認可と秘匿
- 閲覧者IDの使い方：退会させるのは閲覧者本人だけ。経路にも本文にも利用者の ID を受けない。直前のログインを求める。
- 他人のデータに届かないことの保証：消す行はどれも `user_id = 閲覧者`（友達・公開設定は両方向で閲覧者が片方）の条件で選ぶ。相手の行（誘い・予定の参加者・相手あてのお知らせ・相手の outbox の行）は消さない。
- 区別させない応答：友達に関わる応答では、退会した人は友達でない人と区別できない。履歴の相手が退会したことは分かる（F-17）。決まる前の募集で、応じていた人を推測させない（決めたこと6）。
- 募集者が退会したとき、予定の参加者でない宛先の人が受け取る募集の本文（`status`・`expiresAt` を含む）と、応じる・やめるの応答（409 `expired`）は、その募集が決まっていたかどうかで変わらない（決定事項11。T-05 決定事項6）。
- 受け入れるリスク：決まる前の募集で、応じていたのが退会した人だけのとき、募集者の「決める」は409（応じた人が0人と同じ）になる。募集者は人数と宛先の「退会したユーザー」から、応じていたのが退会した人だと推測できる。ほかに応じた人がいる場合も、決める前に見えていた人数と、決めたあとの予定の参加者の数が1人分ずれるので、宛先の「退会したユーザー」が応じていたと推測できる。どちらも、分かるのはもう退会した人のことだけなので受け入れる。
- 募集者の「決める」・誘いの「行く」「この時間で決める」は、どちらかが退会していたら予定を作らない（退会と同時に送られた要求でも）。
- 秘密の扱い：Google の更新用トークンは、カレンダーを消したあと revoke してから消す（T-06）。一時的な失敗のあいだは、暗号化したまま、退会から72時間を過ぎた次の試行まで残す（決定事項12）。ログに利用者の ID・メール・名前・トークン・`calendar_id` を出さない。
- 区別させない応答：カレンダーの後始末の結果（成功・一時的な失敗・諦めた）は、相手の画面にも応答にも出さない。相手に見える変化（「やっぱり難しい」など）は、カレンダーの失敗があっても同じ時刻に起きる（1 の失敗でも 2〜5 を先に進めるため）。
- 受け入れるリスク（カレンダー）：
  - `calendar_id` を持つ連携で、本人がもう Google で許可を取り消していた（`invalid_grant`）とき、または連携し直して `calendar.app.created` がない（上限によらない403）ときは、「ここ暇」カレンダーを消せずに残る（T-59「5.」の限界と同じ）。アクセストークンを取れないので避けられない。本人の Google アカウントの中のもので、本人が消せる。
  - 72時間を過ぎて諦めたときは、revoke も失敗していれば Google 側の許可が残り、カレンダーの削除が失敗していれば「ここ暇」カレンダーが残る。`withdrawal_calendar_abandoned` の warn で運用者が気づけるが、トークンは消えているので、こちらからは直せない。
  - 一時的な失敗が続く間に、同じ Google で登録し直して連携した人は、あとから通った revoke で新しい連携も失効し、`needs_reauth` になる（もう一度連携すれば直る）。revoke が Google 側の許可全体を失効させるため（T-06 決定事項13）。退会の直後に登録し直す人は少ないので受け入れる。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 入口を止める段：`users` が抜け殻（名前・メール・アイコンが NULL、`timezone` が初期値、`withdrawn_at` あり）。表の行が消え、相手の誘い・予定・参加者・宛先・相手あてのお知らせは残る。本人の outbox の行（`SessionStarted` など）が消え、相手の行は残る。`UserWithdrew` が書かれる。
- [x] 直前のログイン：セッションのログインが10分より前なら403 `reauth_required` で何も変わらない。10分以内なら退会できる。境界（ちょうど10分）。
- [x] 入力：確認の値がない・違うと400 `validation_failed` で何も変わらない。同じオリジンでなければ拒否。
- [x] 他人のIDでは取得・更新できない：経路に ID を渡す口がなく、ほかの利用者のデータ（その人の友達・ここ暇・お知らせ）は消えない。
- [x] カレンダー：連携していれば「ここ暇」カレンダーを消し、revoke し、連携の行が消える。
- [x] `calendar_id` が NULL の連携（T-59 からの連携）：アクセストークンの取得とカレンダーの削除を呼ばず、revoke し、連携の行が消える。revoke が500・タイムアウトなら投げて行が残る。
- [x] カレンダーの一時的な失敗（決定事項12）：次のどれでも、投げて、連携の行と `refresh_token_enc` が残り、`withdrawal_completed_at` が入らない。2〜5（これからの予定の取り消し・返事待ち・募集・書いた内容）は進んでいる。
  - [x] 復号の失敗（`CALENDAR_TOKEN_KEYS` にない `kid`）。ログは `kid` だけ。
  - [x] アクセストークンの取得が500・タイムアウト（`calendar_id` を持つ連携）。
  - [x] カレンダーの削除が500・429・上限による403（`calendar_id` を持つ連携。このとき revoke を呼ばない）。
  - [x] revoke が500・タイムアウト。
- [x] 一時的な失敗のあと、次の試行で成功すると、カレンダーが消え、revoke され、行が消えて `withdrawal_completed_at` が入る（カレンダーの削除が済んで revoke で失敗した場合は、次の試行のカレンダーの削除が404で続ける）。
- [x] カレンダーの続ける失敗：アクセストークンの取得が `invalid_grant`（削除と revoke を呼ばない。`needs_reauth` にならず `CalendarReauthRequired` も書かれない）、カレンダーの削除が404・410・上限によらない403、revoke が400。どれも行が消えて後始末が終わる。
- [x] 諦める：退会から72時間を過ぎて一時的な失敗が続くと、アクセストークンの取得・カレンダーの削除で失敗しても revoke を試し、`withdrawal_calendar_abandoned`（warn。利用者の ID・トークン・`calendar_id` が出ない）を出し、行を消して後始末が終わる。境界（ちょうど72時間の前後）。72時間より前は投げる。
- [x] 遅れて通った revoke（受け入れるリスク）：一時的な失敗で行が残っている間に、同じ Google で登録し直した新しい利用者が連携し、そのあと退会した人の revoke が通ると、新しい利用者の連携が次の利用で `needs_reauth` になる。退会した人の行だけが消え、新しい利用者の行は消えない（もう一度連携すれば `connected` に戻る）。
- [x] これからの予定：個別の予定は `cancelled` と `MeetupCancelled`。募集の予定は退会した人だけが抜けて `MeetupLeft`。退会した人が募集者のとき、残りが1人以下になるときは `MeetupCancelled`。開始ちょうど・開始後の予定、抜けた予定は触らない。
- [x] 返事待ち：受けた `pending` は `declined` と `DirectInviteDeclined`。送った `pending` は通知なしで期限切れ。`counter_proposed` はどちら側でも `skipped`（通知なし）。期限を過ぎた誘いは触らない。募集者の `open` の募集は期限切れ（宛先の人には `closed`）。
- [x] 書いた内容：退会した人が送った誘いと作った募集の `area`・`message`・`url` が NULL になり、リンクのプレビューの参照も消える。相手が送った誘いの内容は残る。
- [x] 後始末の再試行：1回で扱う件数の上限に当たると投げ（`withdrawal_completed_at` は入らない）、次の試行で終わりまで進んで入る（受けた誘いを上限より多く作って確かめる）。毎分の掃除が、1時間を過ぎて終わっていない後始末を呼び直す。
- [x] 毎分の掃除の順番（決定事項12）：呼び直した人の `withdrawal_retried_at` が今になり、カレンダーの一時的な失敗で終わらない人が6人以上いても、次の回は前の回に呼んでいない人が先に選ばれる。`withdrawal_retried_at` が15分以内の人は選ばれない。境界（ちょうど15分の前後）。
- [x] 予定ができない：退会のあと、相手の「行く」（受けていた誘い）・「この時間で決める」が409で、予定ができない。応じていたのが退会した人だけの募集の「決める」は409。ほかに応じた人がいれば、退会した人を除いて予定ができる。退会の前後で、募集者に返る応じた人数が変わらない。
- [x] 同時の操作：退会のあとに、古い利用者で進んでいたログインの完了・カレンダーの連携の callback・表示名の更新・ここ暇の追加をしても、行が作り直されない。callback は失敗になり、受け取った更新用トークンを revoke する。
- [x] カレンダー：退会より前に割り当てた確認が退会のあとに届いても、権利を取らず Google を呼ばない。確認の途中で退会したら記録を進めず何も取り消さない。カレンダーの空きは401で Google を呼ばない（T-48）。退会のあとの `invalid_grant` で `needs_reauth` にせず `CalendarReauthRequired` を書かない。キャンセルの後始末（`MeetupCancelled`）は、退会した参加者のカレンダーを触らず、ほかの参加者の分だけ消す。
- [x] アクセストークン：退会のあと、同じアクセストークンで表の書き込みの経路がどれも401。更新用トークンでの更新も401。`GET /me` は404。
- [x] ログインし直し：同じ Google の `sub` でログインすると、新しい利用者 ID になる。403 の本文の `reauthProvider` は、閲覧者のログインの方法（Apple なら `apple`）。
- [x] 相手の表示：公開プロフィールが `withdrawn: true`（列に名前が残っていても null）。友達の一覧・「みんな」から消え、誘いは404。退会した人の ID を `actor_id` に持つお知らせは残り、`actor` が `withdrawn: true` で返る。
- [x] 退会した人を扱わない処理：退会のあとに処理されたイベントから、退会した人あてのお知らせを作らない。定期の確認とカレンダーの書き込みが、退会した人の連携を扱わない。書いた内容を消したあとに `LinkAttached` が処理されても、参照を作らない。
- [x] ログ：`user_withdrew` に ID・メール・名前が出ない。
- [x] Web：退会の確認の画面（今の表示名）、403 で今と同じ方法のログインへ移り（方法が分からなければログインの画面）、戻ってくると確認の画面をもう一度出す、204 でプッシュの購読の解除・トークンの消去・ログインの画面と「今まで使ってくれてありがとう。またいつでも待ってるね。」（T-54）、401 でログインの画面、失敗の静かな文言。`withdrawn` の相手は「退会したユーザー」と出る（単体テストは誘いの一覧とお知らせ、予定は E2E。表示はどれも同じ関数 `nameOfProfile`・`honorificOf`）。

- [x] 募集者の退会と決まった募集（決定事項11）：募集者が退会すると、期限前の `decided` の募集も期限が退会の時刻になる（`status` は `decided` のまま）。同じ時間・内容・宛先で作った2つの募集（片方は決めたあと）で、予定の参加者でない宛先の人が受け取る `broadcastSchema` の本文が、`id`・`createdAt` を除いて同じ（`status: "closed"`、`expiresAt` が退会の時刻）。応じていない人どうしと、応じた人どうし（決める前に応じた人と、決めたあとに応じようとした人）の両方で比べる。応じる・やめるが、どちらも同じ409 `expired`（本文とコード）。募集者と予定の参加者には `decided` が返る。期限を過ぎていた募集（`open`・`decided`）の `expires_at` は変わらない。

### E2Eテスト（対象にする利用者の流れ）
- 決定事項11 は E2E を足さない。参加者でない宛先の人の見え方は単体テストで本文を比べて確かめ、利用者の流れ（募集の作成・応じる・期限切れの表示）は今の E2E のままで変わらないため。
- [x] A と B が友達で、成立した予定と、B から A への返事待ちの誘いがある → A が設定から退会（直前にテスト用ログインでログインし直す）→ A はログインの画面に「今まで使ってくれてありがとう。またいつでも待ってるね。」（T-54）。outbox を処理すると、B の成立した予定は「やっぱり難しい」になって参加者に「退会したユーザー」と出て、お知らせに「退会したユーザーは今回は難しいみたい」と出る。B の友達一覧から A が消える（`e2e/withdrawal.spec.ts`）。

## 実装PRで直すもの
- 要求定義書：F-17 に「ID だけ残す」「書いた内容も消す」「進行中は『やっぱり難しい』と同じ」「直前のログイン」。イベント表の `UserWithdrew` を、後始末のきっかけで、相手への知らせは既存のイベント（`MeetupCancelled`・`MeetupLeft`・`DirectInviteDeclined`）で行う、に直す。
- T-01：アカウントの画面（退会）、ログインし直しは新しい利用者、`GET /me` の404、`requireActiveSession` の使い方（139行目）、ログイン・セッションの条件。
- T-02：公開プロフィールの `withdrawn`。
- T-04（90行目）・T-05（86行目）：`SET NULL` の検討を採らなかったことと、退会による打ち切り、`counter_proposed` の `skipped`、募集の `decide` で退会した人を外すこと。
- T-06（49行目）：退会の後始末の順番（カレンダーを消す→revoke→行を消す）、定期の確認で退会した人を扱わないこと。
- T-07（129行目）：お知らせの `actor` と文言、退会した人あてのお知らせを作らないこと。
- T-08（91行目・234行目）：参照が CASCADE で消える前提を、書いた内容を消すときに参照を消す形に。`insertRef` の条件。
- T-10：`POST /me/withdrawal` は `Idempotency-Key` の対象外。
- T-11：「23 アカウント」の退会の欄。
- `invitation-domain` スキル：用語表に「退会したユーザー」、状態遷移に「退会による打ち切り」と `counter_proposed` → `skipped`（退会）、イベント表に `UserWithdrew`。
- 決定事項11：`withdrawalCloseStatements`（`apps/api/src/invitation/infra/repository.ts`）の募集の条件を `status IN ('open', 'decided')` に。T-05「状態」の表の下と「データ」の退会の行に、募集者が退会したときは期限前の `decided` の募集も期限が退会の時刻になることを足す。`invitation-domain` スキルの状態遷移と、イベント表の `UserWithdrew` の行の「open の募集」を「期限前の募集（open・decided）」に直す。T-16 決定事項9 の末尾に「→ 決定事項11で、期限前の `decided` の募集も打ち切る」を足す。

## スコープ外
- 退会の取り消し・猶予期間。
- D1 のバックアップ（Time Travel）と、外部サービス（Resend の送信の記録、Google）に残るデータ（#89）。
- 成立数の集計（NF-08。#46）。作るときに退会の扱いを決める。監査ログは T-63（docs/specs/T-63-audit-log.md。退会しても消さず、起きてから30日で消える）。
- 相手の Google カレンダーに残る、過去の予定のタイトル（相手のカレンダーの中身なので触らない。受け入れるリスク）。
- アカウント連携（#45）。

## 決定事項（仕様書PRのレビューで合意する）
1〜6は「決めたこと（利用者の回答）」のとおり。
7. 退会は2段に分ける。入口を止める段は要求の中の1つの batch、後始末の段は outbox の `UserWithdrew` を consumer で処理し、毎分の掃除で取りこぼしを拾う。相手への知らせは既存のイベントに任せる。（合意：仕様書PRのマージ）
8. 退会のあとのアクセストークンでの読み取りと書き込みは、認証の要る経路すべてに `requireActiveSession` を通して止める（読み取りの最長10分を受け入れるのはやめた。docs/specs/T-48-prelaunch-holes.md 決めたこと4）。（合意：仕様書PRのマージ。読み取りは T-48 の仕様書PR #245）
9. 返事待ちの `counter_proposed` は `skipped`、送った `pending` と募集者の `open` の募集は「退会による打ち切り」（期限を今にする）で終える。通知は受けた `pending` の「今回は難しい」だけ。（合意：仕様書PRのマージ）→ 実装PRのレビューで、`skipped` にするのは退会した人が送信者のものだけにした（受信者が退会したものは、代わりの時間の開始で期限切れになる）。→ 決定事項11で、期限前の `decided` の募集も打ち切る。
10. 履歴の相手だけに `withdrawn` を出すため、プロフィールのスキーマを `publicProfileSchema`（友達向け）と `historyProfileSchema`（履歴向け）に分ける。（実装PR）
11. 募集者の退会による打ち切りは、`open` だけでなく、期限前の `decided` の募集にも行う（`expires_at` を今にし、`status` は変えない）。予定の参加者でない宛先の人に、決まったかどうか（誰かが応じたかどうか）を伝えないため（pryusei/kokohima-app#112、T-05 決定事項6）。（合意：仕様書PR pryusei/kokohima-app#120 のマージ）
12. 後始末の段のカレンダーの失敗を、一時的なもの（復号の失敗・`ProviderUnavailable`。5xx・429・上限による403・タイムアウト）と、やり直しても変わらないもの（`invalid_grant`・404・410・上限によらない403・revoke の400）に分ける。一時的な失敗では投げて連携の行を残し、Queue の再試行と毎分の掃除に任せる（2〜5 は先に進める）。退会から72時間を過ぎたら諦めて行を消し、warn を出す。毎分の掃除は `withdrawal_retried_at` が NULL か15分より前の人を、その古い順に選ぶ。カレンダーの削除は `calendar_id` を持つ連携だけ、revoke はすべての連携に行う（T-59）（pryusei/kokohima-app#113）。（合意：仕様書PR pryusei/kokohima-app#122 のマージ）。退会からちょうど72時間までは投げ、それを過ぎたら諦める。

## 確認事項（合意前に解消する）
- 決定事項7〜9は仕様書PR pryusei/kokohima-app#105 のマージで合意済み。
- 決定事項11（pryusei/kokohima-app#112）・決定事項12（pryusei/kokohima-app#113）は、仕様書PR pryusei/kokohima-app#120・pryusei/kokohima-app#122 のマージで推奨のとおり合意済み（決まった募集も打ち切る。諦めるまでは72時間で、諦めたら行を消す）。
  - 決まった募集の期限を早めても、募集者と予定の参加者の見え方は変わらない（`viewerStatus` が期限にかかわらず `decided` を返す）。T-17 の掃除は募集の `ends_at` で決まるので、保持の期間も変わらない。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-21 | 初版 | pryusei/kokohima-app#37 |
| 2026-11-21 | 2段に分ける（入口を止める段・後始末の段）、直前のログイン、決まる前の募集の人数を変えない、`counter_proposed` は `skipped`、募集の予定の取り消しの場合、同時の操作で行を作り直さない条件、outbox の本人の行を消す、退会した人のカレンダーを消す、書き込みの経路の一覧、`POST /me/withdrawal` に、`GET /me` の404、直す文書の追加 | 仕様書PRのレビュー（セキュリティ・仕様）、利用者の回答 |
| 2026-11-22 | 実装済みに。履歴の相手のプロフィールを分ける（決定事項10）、`reauth_required` の code、`requireActiveSessionForWrites`、カレンダーの callback は保存の条件で止める、書き込みの条件に招待リンク・連携の state・公開設定・友達になるを足す、お知らせの文言と E2E の確かめ方 | 実装PR |
| 2026-11-22 | 受信者が退会した `counter_proposed` は `skipped` にしない。退会と同時に進んだカレンダーの連携の callback は、保存できなければ受け取った許可を revoke して失敗にする。受け入れるリスクに参加者の数のずれを足す | 実装PRのレビュー（pryusei/kokohima-app#107） |
| 2026-11-23 | 「残すもの」の誘い・募集・予定とお知らせも、終わってから・作ってから30日で消えることを書いた | T-17 実装PR（docs/specs/T-17-retention.md） |
| 2026-11-23 | アイコンの列を `avatar_id` にした（T-27）。画像は入口を止める段で `avatar_id` を NULL にし、T-27 の掃除が1時間後に R2 から消す。確認画面の「消えるもの」を「名前とアイコン」に | T-27 実装PR（docs/specs/T-27-avatar-upload.md） |
| 2026-11-23 | 入口を止める段で行きたい（`wishes`・`wish_exclusions`・`wish_posts`）を消す、wish の書き込みの経路を `requireActiveSession` の表に足す、確認画面の「消えるもの」に行きたい | T-22 実装PR（docs/specs/T-22-wishlist.md） |
| 2026-11-23 | 入口を止める段で消す outbox の型に `ContactMessageSubmitted` を足した | T-24 実装PR（docs/specs/T-24-contact.md） |
| 2026-11-23 | 入口を止める段で、行きたいのAI提案の回数の記録（`wish_suggestion_attempts`）のつながりを切る（`user_id` を NULL。行は消さない） | T-29 実装PR（docs/specs/T-29-wish-suggestion.md） |
| 2026-11-24 | 入口を止める段で、両方向のブロックの行と、本人が送った通報（`UserReported`）を消すことを足した | T-33 実装PR（docs/specs/T-33-block-report.md） |
| 2026-11-24 | ログインし直しの方法に `line` を足した | T-32 実装PR（docs/specs/T-32-line-login.md） |
| 2026-11-24 | 退会のあとのログインの画面の文を「今まで使ってくれてありがとう。またいつでも待ってるね。」に変えた | T-54（docs/specs/T-54-save-and-goodbye-copy.md） |
| 2026-11-28 | 募集者の退会による打ち切りを、期限前の `decided` の募集にも行う（決定事項11の提案）。区別させない応答・テスト計画・確認事項・実装PRで直すものを足した | バグの点検（pryusei/kokohima-app#112） |
| 2026-11-28 | 退会した人を扱わない処理のカレンダーに、確認の権利・記録を進める文・失効の検知・カレンダーの空きを足した。前に書いた予定の削除も退会した人の連携を扱わないと書いた（T-59 のあと） | pryusei/kokohima-app#114 |
| 2026-11-28 | 後始末のカレンダーの失敗を、一時的なもの（投げて行を残す）と、やり直しても変わらないもの（続ける）に分け、72時間で諦めること、1 の失敗でも 2〜5 を進めること、毎分の掃除の順番（`withdrawal_retried_at`）を足した（決定事項12の提案）。テスト計画・認可と秘匿・確認事項を直した。T-59 に合わせ、カレンダーの削除（とアクセストークンの取得）は `calendar_id` を持つ連携だけ、revoke はすべての連携に行うことを書いた。遅れて通った revoke が登録し直した人の連携を失効させるリスクを受け入れるリスクに足し、毎分の掃除は15分以内に呼び直した人を選ばないことにした | 一時的な失敗のあとも連携の行を消し、revoke できなくなる（pryusei/kokohima-app#113） |
| 2026-11-29 | 入口を止める段で監査ログを消さず、`account_withdrawn` の1行を足すことを書いた。スコープ外の監査ログを T-63 への参照にした | T-63 実装PR（docs/specs/T-63-audit-log.md「5.」） |
| 2026-11-29 | 退会のあとの読み取りも401にした（決定事項8・「退会のあとのアクセストークン」）。入口を止める段で `daily_counts` の本人の行を消し、AI 提案の記録の `subject_key` を残すことを足した | T-48 実装PR（docs/specs/T-48-prelaunch-holes.md） |
| 2026-11-29 | 入口を止める段で消すものに、作った輪と入っていた輪の行を足した | T-38 実装PR（docs/specs/T-38-ring-link.md） |
| 2026-11-29 | 入口を止める段で、本人が送った誘いのリンク（`link_invites`）を消すことを足した | T-37 実装PR（docs/specs/T-37-invite-from-invitation.md） |
| 2026-11-29 | 決定事項11・12を実装済みに。72時間ちょうどまでは投げることを書き、確認事項を解消した。T-05・T-13・T-17・T-64・`invitation-domain` スキル・プライバシー ポリシーを直した | 実装PR（pryusei/kokohima-app#112・pryusei/kokohima-app#113） |
| 2026-12-02 | 入口を止める段で消すものに、本人が入った組の輪の中の解除の記録（`ring_unfriended_pairs`）を足した | T-89 実装PR（docs/specs/T-89-ring-rejoin-session.md） |
| 2026-12-05 | 入口を止める段で消す outbox の型に、朝のまとめ（`MorningDigestDue`）を足した | T-105 実装PR（docs/specs/T-105-morning-digest.md） |
| 2026-12-05 | 入口を止める段で消す outbox の型に、会う前日・当日の知らせ（`MeetupReminderDue`）を足した | T-110 実装PR（docs/specs/T-110-meetup-reminder.md「振る舞い 5.」） |
